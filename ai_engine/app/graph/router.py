"""Pure Python interview routing logic (zero LLM involvement)."""

from typing import Literal

from app.graph.state import InterviewState

MAX_FOLLOW_UPS_PER_QUESTION = 2
ADVANCE_SCORE_THRESHOLD = 4.0

RouteDecision = Literal["ask_followup", "next_competency", "report"]


def route(state: InterviewState) -> RouteDecision:
    """Decide the next interview transition deterministically from state."""
    if state.elapsed_seconds >= state.role_pack.duration_seconds:
        return "report"

    total_competencies = len(state.role_pack.competencies)
    if state.current_competency_idx >= total_competencies:
        return "report"

    score = state.last_weighted_score if state.last_weighted_score is not None else 0.0
    is_last_competency = (state.current_competency_idx + 1) >= total_competencies

    if score >= ADVANCE_SCORE_THRESHOLD or state.follow_up_count >= MAX_FOLLOW_UPS_PER_QUESTION:
        return "report" if is_last_competency else "next_competency"

    return "ask_followup"
