"""Integration tests for LangGraph workflow, checkpoint resume, timeouts, and retries."""

import asyncio
from pathlib import Path

import pytest
from langgraph.errors import NodeTimeoutError
from langgraph.types import Command, RetryPolicy

from app.graph.state import InterviewState
from app.graph.workflow import compile_interview_graph, open_sqlite_checkpointer
from app.scoring.role_pack import load_role_pack
from app.scoring.schemas import CriterionScore, JudgeResult, Question

PYTHON_DEV_PACK = Path(__file__).resolve().parent.parent / "role_packs" / "python_dev.yaml"


async def _run_full_interview(graph, session_id: str, pack) -> dict:
    config = {"configurable": {"thread_id": session_id}}
    result = await graph.ainvoke(InterviewState(session_id=session_id, role_pack=pack), config)
    turn_idx = 0
    while result.get("__interrupt__"):
        turn_idx += 1
        result = await graph.ainvoke(
            Command(resume=f"Synthetic answer {turn_idx}"),
            config,
        )
    return result


async def test_ten_synthetic_interviews_complete(tmp_path: Path) -> None:
    """10 sequential interviews must complete cleanly using session_id as thread_id."""
    pack = load_role_pack(PYTHON_DEV_PACK)
    db_file = tmp_path / "interviews.db"

    async with open_sqlite_checkpointer(db_file) as checkpointer:
        graph = compile_interview_graph(checkpointer)
        for idx in range(10):
            sid = f"sess_batch_{idx}"
            final = await _run_full_interview(graph, sid, pack)
            assert final["status"] == "completed"
            report = final["final_report"]
            assert report is not None
            assert report.session_id == sid
            assert len(report.turns) == 5
            assert report.overall_score == pytest.approx(4.0)


async def test_crash_mid_interview_resumes_at_same_question(tmp_path: Path) -> None:
    """Closing DB mid-interview and reopening must resume on the exact interrupted question."""
    pack = load_role_pack(PYTHON_DEV_PACK)
    db_file = tmp_path / "crash_resume.db"
    sid = "sess_crash_1"
    config = {"configurable": {"thread_id": sid}}

    async with open_sqlite_checkpointer(db_file) as cp1:
        g1 = compile_interview_graph(cp1)
        res = await g1.ainvoke(InterviewState(session_id=sid, role_pack=pack), config)
        assert res["__interrupt__"][0].value["question_id"] == "py_fund_1"

        res = await g1.ainvoke(Command(resume="Synthetic answer 1"), config)
        assert res["__interrupt__"][0].value["question_id"] == "py_conc_1"

        res = await g1.ainvoke(Command(resume="Synthetic answer 2"), config)
        expected_next_q = res["__interrupt__"][0].value["question_id"]
        assert expected_next_q == "py_ds_1"

    # Simulate process restart with a brand new checkpointer and compiled graph
    async with open_sqlite_checkpointer(db_file) as cp2:
        g2 = compile_interview_graph(cp2)
        snap = await g2.aget_state(config)
        assert snap.next == ("wait",)
        resumed_payload = snap.tasks[0].interrupts[0].value
        assert resumed_payload["question_id"] == "py_ds_1"

        res = await g2.ainvoke(Command(resume="Synthetic answer 3"), config)
        while res.get("__interrupt__"):
            res = await g2.ainvoke(Command(resume="Synthetic remaining answer"), config)

        assert res["status"] == "completed"
        assert len(res["final_report"].turns) == 5


async def test_follow_up_cap_and_time_up_branches(tmp_path: Path) -> None:
    """Low scores trigger at most 2 follow-ups; elapsed time >= duration ends interview."""
    pack = load_role_pack(PYTHON_DEV_PACK)

    async def low_score_judge(
        question: Question, transcript: str, rubric: dict[str, float]
    ) -> JudgeResult:
        _ = (question, transcript)
        return JudgeResult(
            scores=[CriterionScore(criterion=c, score=2, evidence="partial") for c in rubric],
            missing_points=["missing detail"],
            follow_up="Can you give a concrete example?",
            confidence="low",
        )

    async with open_sqlite_checkpointer(tmp_path / "followups.db") as cp:
        graph = compile_interview_graph(cp, judge_fn=low_score_judge)
        config = {"configurable": {"thread_id": "sess_low"}}
        res = await graph.ainvoke(InterviewState(session_id="sess_low", role_pack=pack), config)

        # Answer 1st competency initial question + 2 follow-ups (total 3 turns on comp 0)
        for turn in range(3):
            payload = res["__interrupt__"][0].value
            assert payload["competency"] == "python_fundamentals"
            assert payload["follow_up_count"] == turn
            res = await graph.ainvoke(Command(resume=f"Low answer {turn}"), config)

        # Follow-up cap reached -> graph must move to competency 1 (concurrency)
        next_payload = res["__interrupt__"][0].value
        assert next_payload["competency"] == "concurrency"
        assert next_payload["follow_up_count"] == 0

        # Simulate elapsed time reaching role_pack.duration_seconds -> immediate report
        res = await graph.ainvoke(
            Command(resume={"text": "Time expired answer", "elapsed_seconds": 1800.0}),
            config,
        )
        assert not res.get("__interrupt__")
        assert res["status"] == "completed"
        assert len(res["final_report"].turns) == 4


async def test_judge_retry_policy_recovers_from_transient_error(tmp_path: Path) -> None:
    """Judge RetryPolicy must retry transient exceptions and complete the turn."""
    pack = load_role_pack(PYTHON_DEV_PACK)
    attempts = 0

    async def flaky_judge(
        question: Question, transcript: str, rubric: dict[str, float]
    ) -> JudgeResult:
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise ConnectionError("Transient rate-limit glitch")
        return JudgeResult(
            scores=[CriterionScore(criterion=c, score=5, evidence="clear") for c in rubric],
            missing_points=[],
            follow_up=None,
            confidence="high",
        )

    policy = RetryPolicy(initial_interval=0.01, max_attempts=3, jitter=False)
    async with open_sqlite_checkpointer(tmp_path / "retry.db") as cp:
        graph = compile_interview_graph(cp, judge_fn=flaky_judge, judge_retry_policy=policy)
        config = {"configurable": {"thread_id": "sess_retry"}}
        res = await graph.ainvoke(InterviewState(session_id="sess_retry", role_pack=pack), config)
        res = await graph.ainvoke(Command(resume="Good answer"), config)
        assert attempts == 3
        assert res["__interrupt__"][0].value["question_id"] == "py_conc_1"


async def test_judge_node_timeout_enforced(tmp_path: Path) -> None:
    """Judge node timeout must abort a stalled judge call."""
    pack = load_role_pack(PYTHON_DEV_PACK)

    async def slow_judge(
        question: Question, transcript: str, rubric: dict[str, float]
    ) -> JudgeResult:
        _ = (question, transcript, rubric)
        await asyncio.sleep(1.0)
        raise AssertionError("Should have timed out before returning")

    policy = RetryPolicy(max_attempts=1)
    async with open_sqlite_checkpointer(tmp_path / "timeout.db") as cp:
        graph = compile_interview_graph(
            cp,
            judge_fn=slow_judge,
            judge_timeout_seconds=0.05,
            judge_retry_policy=policy,
        )
        config = {"configurable": {"thread_id": "sess_timeout"}}
        await graph.ainvoke(InterviewState(session_id="sess_timeout", role_pack=pack), config)
        with pytest.raises(NodeTimeoutError):
            await graph.ainvoke(Command(resume="Any answer"), config)
