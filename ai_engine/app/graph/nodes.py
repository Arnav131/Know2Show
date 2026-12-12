"""LangGraph node implementations for the interview state machine."""

import inspect
import time
from collections.abc import Awaitable, Callable
from typing import Any

from langchain.mcp.adapter import MCPAdapterTarget
from langgraph.types import interrupt

from app.graph.mcp_client import MCPErrorCallback, invoke_mcp_tool
from app.graph.router import route
from app.graph.state import InterviewState
from app.scoring.rubric import build_interview_report, compute_weighted_score
from app.scoring.schemas import (
    CriterionScore,
    EvaluatedAnswer,
    JudgeResult,
    Question,
    TurnRecord,
)

JudgeCallable = Callable[..., Awaitable[JudgeResult | EvaluatedAnswer]]


async def stub_judge(
    question: Question,
    transcript: str,
    rubric: dict[str, float],
) -> JudgeResult:
    """Phase 2 deterministic stub judge returning a valid fixed JudgeResult."""
    _ = (question, transcript)
    scores = [
        CriterionScore(
            criterion=criterion,
            score=4,
            evidence="stub evidence",
        )
        for criterion in rubric
    ]
    return JudgeResult(
        scores=scores,
        missing_points=[],
        follow_up="Could you walk through an edge case?",
        confidence="medium",
    )


def _select_question(state: InterviewState) -> Question:
    """Pick the next unasked question for the active competency from role_pack."""
    comp = state.role_pack.competencies[state.current_competency_idx]
    asked = set(state.asked_question_ids)

    matching = [q for q in state.role_pack.questions if q.competency == comp.name]
    for question in matching:
        if question.id not in asked:
            return question
    if matching:
        return matching[0]

    return Question(
        id=f"q_{comp.name}_{state.current_competency_idx}",
        competency=comp.name,
        difficulty=state.role_pack.difficulty,
        text=f"Tell me about your experience with {comp.name.replace('_', ' ')}.",
        ideal_points=[f"Demonstrates solid understanding of {comp.name}"],
    )


def _plan_updates(state: InterviewState, question: Question) -> dict[str, Any]:
    started_at = state.started_at_epoch or time.time()
    return {
        "started_at_epoch": started_at,
        "current_question": question,
        "asked_question_ids": [*state.asked_question_ids, question.id],
        "follow_up_count": 0,
        "is_follow_up": False,
        "last_judge_result": None,
        "last_weighted_score": None,
        "next_action": None,
        "status": "in_progress",
    }


def plan_node(state: InterviewState) -> dict[str, Any]:
    """Select the next competency question synchronously from role_pack."""
    return _plan_updates(state, _select_question(state))


def make_plan_node(
    question_bank_target: MCPAdapterTarget | None = None,
    on_mcp_error: MCPErrorCallback | None = None,
) -> Callable[[InterviewState], Awaitable[dict[str, Any]]]:
    """Build an async plan node optionally backed by the question_bank MCP server."""

    async def _plan_node(state: InterviewState) -> dict[str, Any]:
        question: Question | None = None
        if question_bank_target is not None:
            comp = state.role_pack.competencies[state.current_competency_idx]
            try:
                payload = await invoke_mcp_tool(
                    question_bank_target,
                    "get_question",
                    {
                        "competency": comp.name,
                        "difficulty": state.role_pack.difficulty,
                        "exclude_ids": list(state.asked_question_ids),
                    },
                )
            except Exception as exc:
                if on_mcp_error is not None:
                    await on_mcp_error(
                        state.session_id,
                        f"Question bank MCP server unavailable: {exc}",
                    )
                raise

            raw_q = payload.get("question") if isinstance(payload, dict) else None
            if raw_q is not None:
                question = Question.model_validate(raw_q)

        return _plan_updates(state, question or _select_question(state))

    return _plan_node


def _ask_updates(
    state: InterviewState,
    resume_context: list[str] | None = None,
) -> dict[str, Any]:
    is_follow_up = state.next_action == "ask_followup"
    if is_follow_up:
        follow_up_count = state.follow_up_count + 1
        follow_up_text = (
            state.last_judge_result.follow_up
            if state.last_judge_result and state.last_judge_result.follow_up
            else "Could you clarify or share a concrete example?"
        )
        prompt_text = follow_up_text
    else:
        follow_up_count = state.follow_up_count
        prompt_text = state.current_question.text if state.current_question else ""

    updates: dict[str, Any] = {
        "pending_prompt": prompt_text,
        "follow_up_count": follow_up_count,
        "is_follow_up": is_follow_up,
        "status": "awaiting_answer",
    }
    if resume_context is not None:
        updates["resume_context"] = resume_context
    return updates


def ask_node(state: InterviewState) -> dict[str, Any]:
    """Prepare either the main question prompt or a follow-up prompt."""
    return _ask_updates(state)


def make_ask_node(
    resume_target: MCPAdapterTarget | None = None,
    on_mcp_error: MCPErrorCallback | None = None,
) -> Callable[[InterviewState], Awaitable[dict[str, Any]]]:
    """Build an async ask node optionally querying the resume MCP server via MCPAdapter."""

    async def _ask_node(state: InterviewState) -> dict[str, Any]:
        resume_context: list[str] | None = None
        if (
            resume_target is not None
            and state.next_action != "ask_followup"
            and state.current_question is not None
        ):
            try:
                payload = await invoke_mcp_tool(
                    resume_target,
                    "get_resume_context",
                    {
                        "session_id": state.session_id,
                        "query": state.current_question.text,
                        "limit": 3,
                    },
                )
            except Exception as exc:
                if on_mcp_error is not None:
                    await on_mcp_error(
                        state.session_id,
                        f"Resume MCP server unavailable: {exc}",
                    )
                raise

            if isinstance(payload, dict):
                resume_context = [str(s) for s in payload.get("snippets", [])]

        return _ask_updates(state, resume_context=resume_context)

    return _ask_node


def wait_node(state: InterviewState) -> dict[str, Any]:
    """Pause execution via LangGraph interrupt() until candidate answer arrives."""
    question = state.current_question
    prompt_payload = {
        "session_id": state.session_id,
        "question_id": question.id if question else "",
        "competency": question.competency if question else "",
        "text": state.pending_prompt,
        "is_follow_up": state.is_follow_up,
        "follow_up_count": state.follow_up_count,
    }
    response = interrupt(prompt_payload)

    if isinstance(response, dict):
        answer_text = str(response.get("text", ""))
        elapsed = (
            float(response["elapsed_seconds"])
            if "elapsed_seconds" in response
            else max(0.0, time.time() - state.started_at_epoch)
        )
    else:
        answer_text = str(response)
        elapsed = max(0.0, time.time() - state.started_at_epoch)

    return {
        "latest_answer": answer_text,
        "elapsed_seconds": elapsed,
        "status": "in_progress",
    }


def make_judge_node(
    judge_fn: JudgeCallable | None = None,
) -> Callable[[InterviewState], Awaitable[dict[str, Any]]]:
    """Build an async judge node wrapping the provided or stub judge callable (zero tools)."""
    active_judge = judge_fn or stub_judge

    async def judge_node(state: InterviewState) -> dict[str, Any]:
        question = state.current_question
        if question is None:
            raise ValueError("Cannot judge without an active question")

        asked_prompt = state.pending_prompt or question.text
        prior_follow_ups = [
            t.question_text
            for t in state.turns
            if t.question_id == question.id and t.question_text
        ]
        sig_params = inspect.signature(active_judge).parameters
        accepts_context = "asked_prompt" in sig_params or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in sig_params.values()
        )
        if accepts_context:
            raw_result = await active_judge(
                question,
                state.latest_answer,
                state.role_pack.rubric,
                asked_prompt=asked_prompt,
                prior_follow_ups=prior_follow_ups,
            )
        else:
            raw_result = await active_judge(
                question,
                state.latest_answer,
                state.role_pack.rubric,
            )
        if isinstance(raw_result, EvaluatedAnswer):
            weighted = raw_result.weighted_score
            dropped = raw_result.dropped_criteria
            judge_result = (
                JudgeResult(
                    scores=raw_result.verified_scores,
                    missing_points=raw_result.missing_points,
                    follow_up=raw_result.follow_up,
                    confidence=raw_result.confidence,
                )
                if raw_result.verified_scores
                else None
            )
        else:
            judge_result = raw_result
            dropped = []
            weighted = compute_weighted_score(judge_result.scores, state.role_pack.rubric)

        turn = TurnRecord(
            turn_index=len(state.turns),
            competency=question.competency,
            question_id=question.id,
            question_text=state.pending_prompt or question.text,
            transcript=state.latest_answer,
            judge_result=judge_result,
            dropped_criteria=dropped,
            weighted_score=weighted,
            is_follow_up=state.is_follow_up,
        )
        return {
            "last_judge_result": judge_result,
            "last_weighted_score": weighted,
            "turns": [*state.turns, turn],
        }

    return judge_node


def route_node(state: InterviewState) -> dict[str, Any]:
    """Evaluate pure Python routing rules and advance competency index when moving on."""
    decision = route(state)
    updates: dict[str, Any] = {"next_action": decision}
    if decision == "next_competency":
        updates["current_competency_idx"] = state.current_competency_idx + 1
        updates["follow_up_count"] = 0
    return updates


def route_edge(state: InterviewState) -> str:
    """Conditional edge selector reading next_action from state."""
    return state.next_action or "report"


def report_node(state: InterviewState) -> dict[str, Any]:
    """Generate the final interview report and mark the session completed."""
    report = build_interview_report(state)
    return {
        "status": "completed",
        "final_report": report,
    }
