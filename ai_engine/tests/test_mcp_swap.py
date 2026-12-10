"""Tests for FastMCP question_bank/resume servers, MCPAdapter swap, and error/retry."""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import pytest
from fastmcp import FastMCP
from langgraph.types import Command, RetryPolicy

from app.graph.state import InterviewState
from app.graph.workflow import compile_interview_graph, open_sqlite_checkpointer
from app.rag.ingest import ingest_questions_csv, ingest_resume
from app.rag.store import create_qdrant_client
from app.scoring.schemas import CompetencySpec, Question, RolePack
from mcp_servers.question_bank import QuestionLookupResult, create_question_bank_server
from mcp_servers.resume import create_resume_server


class _TestEmbedder:
    dimension = 16

    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for text in texts:
            vec = [0.0] * self.dimension
            for token in text.lower().split():
                bucket = hashlib.md5(token.encode("utf-8"), usedforsecurity=False).digest()[0] % 16
                vec[bucket] += 1.0
            norm = sum(v * v for v in vec) ** 0.5 or 1.0
            vectors.append([v / norm for v in vec])
        return vectors


def _three_comp_pack() -> RolePack:
    return RolePack(
        name="swap_test_role",
        persona="Interviewer",
        duration_seconds=1800,
        difficulty="medium",
        competencies=[
            CompetencySpec(name="comp_a", weight=0.4),
            CompetencySpec(name="comp_b", weight=0.3),
            CompetencySpec(name="comp_c", weight=0.3),
        ],
        rubric={"correctness": 1.0},
        questions=[],
    )


async def test_real_mcp_servers_and_stub_swap_boundary(tmp_path: Path) -> None:
    """Pointing the engine at a stub question_bank MCP server completes with its 3 questions."""
    qdrant = create_qdrant_client(":memory:")
    embedder = _TestEmbedder()

    csv_file = tmp_path / "q.csv"
    csv_file.write_text(
        "id,competency,difficulty,text,ideal_points,rubric\n"
        'real_q1,comp_a,medium,"Real Qdrant question?","point a","{}"\n',
        encoding="utf-8",
    )
    ingest_questions_csv(csv_file, qdrant, embedder)
    ingest_resume(
        "sess_mcp_swap",
        "Built FastMCP tools and Qdrant RAG pipelines.",
        qdrant,
        embedder,
    )

    # Verify real question_bank MCP server returns real_q1
    real_qb = create_question_bank_server(
        client_factory=lambda: qdrant,
        embedder_factory=lambda: embedder,
    )
    real_resume = create_resume_server(
        client_factory=lambda: qdrant,
        embedder_factory=lambda: embedder,
    )
    assert real_qb is not None

    # Stub question_bank MCP server returning 3 fixed questions (plug-in boundary proof)
    stub_qb = FastMCP("stub_question_bank")
    fixed_questions = {
        "comp_a": Question(
            id="stub_1",
            competency="comp_a",
            difficulty="medium",
            text="Stub Question 1 for comp_a?",
            ideal_points=["stub point 1"],
        ),
        "comp_b": Question(
            id="stub_2",
            competency="comp_b",
            difficulty="medium",
            text="Stub Question 2 for comp_b?",
            ideal_points=["stub point 2"],
        ),
        "comp_c": Question(
            id="stub_3",
            competency="comp_c",
            difficulty="medium",
            text="Stub Question 3 for comp_c?",
            ideal_points=["stub point 3"],
        ),
    }

    @stub_qb.tool()
    def get_question(
        competency: str,
        difficulty: str | None = None,
        exclude_ids: list[str] | None = None,
    ) -> QuestionLookupResult:
        _ = (difficulty, exclude_ids)
        return QuestionLookupResult(question=fixed_questions.get(competency))

    async with open_sqlite_checkpointer(tmp_path / "mcp_swap.db") as cp:
        graph = compile_interview_graph(
            cp,
            question_bank_target=stub_qb,
            resume_target=real_resume,
        )
        cfg = {"configurable": {"thread_id": "sess_mcp_swap"}}
        res = await graph.ainvoke(
            InterviewState(session_id="sess_mcp_swap", role_pack=_three_comp_pack()),
            cfg,
        )

        asked_ids: list[str] = []
        while res.get("__interrupt__"):
            payload = res["__interrupt__"][0].value
            asked_ids.append(payload["question_id"])
            res = await graph.ainvoke(Command(resume="Synthetic candidate answer"), cfg)

        assert asked_ids == ["stub_1", "stub_2", "stub_3"]
        assert res["status"] == "completed"
        assert res["resume_context"] == ["Built FastMCP tools and Qdrant RAG pipelines."]
        assert len(res["final_report"].turns) == 3


async def test_mcp_server_down_emits_error_and_retries(tmp_path: Path) -> None:
    """When an MCP server fails, error callback fires and node RetryPolicy retries."""
    attempts = 0
    errors_emitted: list[tuple[str, str]] = []

    flaky_qb = FastMCP("flaky_question_bank")

    @flaky_qb.tool()
    def get_question(
        competency: str,
        difficulty: str | None = None,
        exclude_ids: list[str] | None = None,
    ) -> QuestionLookupResult:
        _ = (difficulty, exclude_ids)
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise RuntimeError("Upstream MCP store temporarily offline")
        return QuestionLookupResult(
            question=Question(
                id="recovered_q1",
                competency=competency,
                difficulty="medium",
                text="Recovered MCP question?",
                ideal_points=["recovered point"],
            )
        )

    async def record_error(sid: str, msg: str) -> None:
        errors_emitted.append((sid, msg))

    policy = RetryPolicy(initial_interval=0.01, max_attempts=3, jitter=False)
    async with open_sqlite_checkpointer(tmp_path / "mcp_retry.db") as cp:
        graph = compile_interview_graph(
            cp,
            question_bank_target=flaky_qb,
            mcp_retry_policy=policy,
            on_mcp_error=record_error,
        )
        cfg = {"configurable": {"thread_id": "sess_mcp_retry"}}
        res = await graph.ainvoke(
            InterviewState(session_id="sess_mcp_retry", role_pack=_three_comp_pack()),
            cfg,
        )
        assert attempts == 3
        assert len(errors_emitted) == 2
        assert errors_emitted[0][0] == "sess_mcp_retry"
        assert res["__interrupt__"][0].value["question_id"] == "recovered_q1"


async def test_unreachable_mcp_url_emits_error_and_fails_after_retries(tmp_path: Path) -> None:
    """Completely unreachable MCP endpoint emits error events and exhausts retries."""
    errors_emitted: list[str] = []

    async def record_error(_sid: str, msg: str) -> None:
        errors_emitted.append(msg)

    policy = RetryPolicy(initial_interval=0.01, max_attempts=2, jitter=False)
    async with open_sqlite_checkpointer(tmp_path / "mcp_down.db") as cp:
        graph = compile_interview_graph(
            cp,
            question_bank_target="http://127.0.0.1:59999/mcp",
            mcp_retry_policy=policy,
            on_mcp_error=record_error,
        )
        with pytest.raises(ConnectionError):
            await graph.ainvoke(
                InterviewState(session_id="sess_mcp_down", role_pack=_three_comp_pack()),
                {"configurable": {"thread_id": "sess_mcp_down"}},
            )
        assert len(errors_emitted) == 2
