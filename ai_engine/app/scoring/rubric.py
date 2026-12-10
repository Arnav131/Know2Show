"""Deterministic rubric weighting and report aggregation."""

from collections import defaultdict

from app.graph.state import InterviewState
from app.scoring.schemas import CriterionScore, InterviewReport


def compute_weighted_score(
    scores: list[CriterionScore],
    rubric_weights: dict[str, float],
) -> float:
    """Compute a 0.0-5.0 weighted score from verified CriterionScore entries."""
    if not scores:
        return 0.0

    matched_weight = 0.0
    weighted_sum = 0.0
    for item in scores:
        weight = rubric_weights.get(item.criterion, 0.0)
        if weight > 0.0:
            weighted_sum += item.score * weight
            matched_weight += weight

    if matched_weight > 0.0:
        return round(weighted_sum / matched_weight, 4)

    return round(sum(item.score for item in scores) / len(scores), 4)


def build_interview_report(state: InterviewState) -> InterviewReport:
    """Aggregate turn scores into per-competency and overall weighted scores."""
    by_competency: dict[str, list[float]] = defaultdict(list)
    for turn in state.turns:
        if turn.weighted_score is not None:
            by_competency[turn.competency].append(turn.weighted_score)

    competency_scores: dict[str, float] = {}
    for comp in state.role_pack.competencies:
        vals = by_competency.get(comp.name, [])
        competency_scores[comp.name] = round(sum(vals) / len(vals), 4) if vals else 0.0

    overall_score = round(
        sum(
            competency_scores.get(comp.name, 0.0) * comp.weight
            for comp in state.role_pack.competencies
        ),
        4,
    )

    covered = sum(
        1 for name, val in competency_scores.items() if name in by_competency and val >= 0
    )
    summary = (
        f"Completed {len(state.turns)} turn(s) across "
        f"{covered}/{len(state.role_pack.competencies)} competencies."
    )

    return InterviewReport(
        session_id=state.session_id,
        role_name=state.role_pack.name,
        overall_score=overall_score,
        competency_scores=competency_scores,
        turns=list(state.turns),
        summary=summary,
    )
