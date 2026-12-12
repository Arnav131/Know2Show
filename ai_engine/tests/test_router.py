"""Table-driven tests covering every branch of pure Python route(state)."""

import pytest

from app.graph.router import RouteDecision, route
from app.graph.state import InterviewState
from app.scoring.schemas import CompetencySpec, RolePack


def _make_pack(duration_seconds: int = 1800, num_competencies: int = 3) -> RolePack:
    weight = round(1.0 / num_competencies, 4)
    competencies = [
        CompetencySpec(
            name=f"comp_{i}",
            weight=weight if i < num_competencies - 1 else round(1.0 - weight * i, 4),
        )
        for i in range(num_competencies)
    ]
    return RolePack(
        name="test_role",
        persona="Interviewer",
        duration_seconds=duration_seconds,
        competencies=competencies,
        rubric={"correctness": 1.0},
    )


@pytest.mark.parametrize(
    ("elapsed", "duration", "comp_idx", "follow_ups", "score", "expected"),
    [
        # Time-up branches (even on first competency with low score)
        (1800.0, 1800, 0, 0, 2.0, "report"),
        (1950.0, 1800, 1, 1, 4.5, "report"),
        # Follow-up branches when score < 4.0 and follow_up_count < 2
        (60.0, 1800, 0, 0, 2.5, "ask_followup"),
        (120.0, 1800, 0, 1, 3.9, "ask_followup"),
        (120.0, 1800, 0, 0, None, "ask_followup"),
        # Advance to next competency on score >= 4.0
        (60.0, 1800, 0, 0, 4.0, "next_competency"),
        (60.0, 1800, 1, 1, 5.0, "next_competency"),
        # Advance to next competency when follow-up cap (2) is reached despite low score
        (180.0, 1800, 0, 2, 2.0, "next_competency"),
        (180.0, 1800, 1, 2, 3.5, "next_competency"),
        # Finish when last competency passes (score >= 4.0) or hits follow-up cap
        (300.0, 1800, 2, 0, 4.0, "report"),
        (300.0, 1800, 2, 2, 1.5, "report"),
        # Safety guard if index already beyond competencies
        (100.0, 1800, 3, 0, 2.0, "report"),
    ],
)
def test_route_table_driven(
    elapsed: float,
    duration: int,
    comp_idx: int,
    follow_ups: int,
    score: float | None,
    expected: RouteDecision,
) -> None:
    pack = _make_pack(duration_seconds=duration, num_competencies=3)
    state = InterviewState(
        session_id="sess_router_test",
        role_pack=pack,
        current_competency_idx=comp_idx,
        follow_up_count=follow_ups,
        elapsed_seconds=elapsed,
        last_weighted_score=score,
    )
    assert route(state) == expected


@pytest.mark.parametrize(
    ("comp_idx", "skip_text", "expected"),
    [
        (0, "[Candidate opted to skip this question]", "next_competency"),
        (1, "skip", "next_competency"),
        (2, "[Candidate opted to skip this question]", "report"),
    ],
)
def test_route_advances_immediately_on_candidate_skip(
    comp_idx: int,
    skip_text: str,
    expected: RouteDecision,
) -> None:
    pack = _make_pack(duration_seconds=1800, num_competencies=3)
    state = InterviewState(
        session_id="sess_router_skip",
        role_pack=pack,
        current_competency_idx=comp_idx,
        follow_up_count=0,
        elapsed_seconds=60.0,
        last_weighted_score=1.0,
        latest_answer=skip_text,
    )
    assert route(state) == expected
