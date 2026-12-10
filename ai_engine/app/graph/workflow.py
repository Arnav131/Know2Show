"""LangGraph interview workflow assembly and SQLite checkpointer helpers."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import aiosqlite
from langchain.mcp.adapter import MCPAdapterTarget
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import RetryPolicy

from app.graph.mcp_client import MCPErrorCallback
from app.graph.nodes import (
    JudgeCallable,
    make_ask_node,
    make_judge_node,
    make_plan_node,
    report_node,
    route_edge,
    route_node,
    wait_node,
)
from app.graph.state import InterviewState

ALLOWED_CHECKPOINT_MODULES: tuple[tuple[str, str], ...] = (
    ("app.scoring.schemas", "RolePack"),
    ("app.scoring.schemas", "CompetencySpec"),
    ("app.scoring.schemas", "Question"),
    ("app.scoring.schemas", "CriterionScore"),
    ("app.scoring.schemas", "JudgeResult"),
    ("app.scoring.schemas", "TurnRecord"),
    ("app.scoring.schemas", "InterviewReport"),
    ("app.graph.state", "InterviewState"),
)


@asynccontextmanager
async def open_sqlite_checkpointer(
    db_path: str | Path,
) -> AsyncIterator[AsyncSqliteSaver]:
    """Open an AsyncSqliteSaver with explicit msgpack allowlist for project schemas."""
    conn_str = str(db_path)
    if conn_str != ":memory:":
        Path(conn_str).parent.mkdir(parents=True, exist_ok=True)

    serde = JsonPlusSerializer(allowed_msgpack_modules=ALLOWED_CHECKPOINT_MODULES)
    async with aiosqlite.connect(conn_str) as conn:
        saver = AsyncSqliteSaver(conn, serde=serde)
        await saver.setup()
        yield saver


def build_interview_graph(
    *,
    judge_fn: JudgeCallable | None = None,
    judge_timeout_seconds: float = 30.0,
    judge_retry_policy: RetryPolicy | None = None,
    question_bank_target: MCPAdapterTarget | None = None,
    resume_target: MCPAdapterTarget | None = None,
    mcp_retry_policy: RetryPolicy | None = None,
    on_mcp_error: MCPErrorCallback | None = None,
) -> StateGraph:
    """Construct the uncompiled interview StateGraph."""
    judge_retry = judge_retry_policy or RetryPolicy(max_attempts=3)
    tool_retry = mcp_retry_policy or RetryPolicy(max_attempts=3)

    builder = StateGraph(InterviewState)
    builder.add_node(
        "plan",
        make_plan_node(question_bank_target=question_bank_target, on_mcp_error=on_mcp_error),
        retry_policy=tool_retry,
    )
    builder.add_node(
        "ask",
        make_ask_node(resume_target=resume_target, on_mcp_error=on_mcp_error),
        retry_policy=tool_retry,
    )
    builder.add_node("wait", wait_node)
    builder.add_node(
        "judge",
        make_judge_node(judge_fn),
        retry_policy=judge_retry,
        timeout=judge_timeout_seconds,
    )
    builder.add_node("route", route_node)
    builder.add_node("report", report_node)

    builder.add_edge(START, "plan")
    builder.add_edge("plan", "ask")
    builder.add_edge("ask", "wait")
    builder.add_edge("wait", "judge")
    builder.add_edge("judge", "route")
    builder.add_conditional_edges(
        "route",
        route_edge,
        {
            "ask_followup": "ask",
            "next_competency": "plan",
            "report": "report",
        },
    )
    builder.add_edge("report", END)
    return builder


def compile_interview_graph(
    checkpointer: BaseCheckpointSaver | None = None,
    *,
    judge_fn: JudgeCallable | None = None,
    judge_timeout_seconds: float = 30.0,
    judge_retry_policy: RetryPolicy | None = None,
    question_bank_target: MCPAdapterTarget | None = None,
    resume_target: MCPAdapterTarget | None = None,
    mcp_retry_policy: RetryPolicy | None = None,
    on_mcp_error: MCPErrorCallback | None = None,
) -> Any:
    """Compile the interview workflow with an optional SQLite checkpointer."""
    graph = build_interview_graph(
        judge_fn=judge_fn,
        judge_timeout_seconds=judge_timeout_seconds,
        judge_retry_policy=judge_retry_policy,
        question_bank_target=question_bank_target,
        resume_target=resume_target,
        mcp_retry_policy=mcp_retry_policy,
        on_mcp_error=on_mcp_error,
    )
    return graph.compile(checkpointer=checkpointer)
