"""Validation tests (1 valid + 2 invalid cases each) for scoring and graph schemas."""

import pytest
import yaml
from pydantic import ValidationError

from app.graph.state import InterviewState, WSEventEnvelope
from app.scoring.schemas import CriterionScore, JudgeResult, Question, RolePack


def _valid_question_dict() -> dict:
    return {
        "id": "q_py_1",
        "competency": "python_fundamentals",
        "difficulty": "medium",
        "text": "Explain the difference between a list and a tuple in Python.",
        "ideal_points": [
            "lists are mutable and tuples are immutable",
            "tuples of hashable items can serve as dictionary keys",
        ],
        "rubric": {"correctness": "Accurate mutability and hashing distinction"},
    }


def _valid_role_pack_dict() -> dict:
    return {
        "name": "python_developer",
        "persona": "Senior Python backend engineer conducting a structured technical screen.",
        "duration_seconds": 1800,
        "difficulty": "medium",
        "competencies": [
            {"name": "python_fundamentals", "weight": 0.6, "description": "Core Python"},
            {"name": "concurrency", "weight": 0.4, "description": "Asyncio and threads"},
        ],
        "rubric": {"correctness": 0.6, "depth": 0.4},
        "questions": [_valid_question_dict()],
    }


# --- RolePack (loaded from YAML) ---

def test_role_pack_valid_from_yaml() -> None:
    raw_yaml = yaml.safe_dump(_valid_role_pack_dict())
    loaded = yaml.safe_load(raw_yaml)
    pack = RolePack.model_validate(loaded)
    assert pack.name == "python_developer"
    assert len(pack.competencies) == 2


@pytest.mark.parametrize(
    "mutator",
    [
        lambda d: d.update({"duration_seconds": 0}),
        lambda d: d.update(
            {
                "competencies": [
                    {"name": "python_fundamentals", "weight": 0.5},
                    {"name": "concurrency", "weight": 0.2},
                ]
            }
        ),
    ],
)
def test_role_pack_invalid_examples(mutator) -> None:
    payload = _valid_role_pack_dict()
    mutator(payload)
    with pytest.raises(ValidationError):
        RolePack.model_validate(payload)


# --- Question ---

def test_question_valid() -> None:
    q = Question.model_validate(_valid_question_dict())
    assert q.id == "q_py_1"


@pytest.mark.parametrize(
    "mutator",
    [
        lambda d: d.update({"difficulty": "expert"}),
        lambda d: d.update({"ideal_points": []}),
    ],
)
def test_question_invalid_examples(mutator) -> None:
    payload = _valid_question_dict()
    mutator(payload)
    with pytest.raises(ValidationError):
        Question.model_validate(payload)


# --- CriterionScore ---

def test_criterion_score_valid() -> None:
    cs = CriterionScore(
        criterion="correctness",
        score=4,
        evidence="a list is mutable and a tuple is not",
    )
    assert cs.score == 4


@pytest.mark.parametrize(
    "payload",
    [
        {"criterion": "correctness", "score": 6, "evidence": "some quote"},
        {"criterion": "correctness", "score": 3, "evidence": "   "},
    ],
)
def test_criterion_score_invalid_examples(payload: dict) -> None:
    with pytest.raises(ValidationError):
        CriterionScore.model_validate(payload)


# --- JudgeResult ---

def test_judge_result_valid() -> None:
    jr = JudgeResult(
        scores=[
            CriterionScore(
                criterion="correctness",
                score=3,
                evidence="a list is mutable and a tuple is not",
            )
        ],
        missing_points=["tuples can be dictionary keys when items are hashable"],
        follow_up="When could you not use a tuple as a key?",
        confidence="medium",
    )
    assert jr.confidence == "medium"


@pytest.mark.parametrize(
    "payload",
    [
        {"scores": [], "missing_points": [], "follow_up": None, "confidence": "high"},
        {
            "scores": [{"criterion": "correctness", "score": 4, "evidence": "quoted text"}],
            "missing_points": [],
            "follow_up": None,
            "confidence": "certain",
        },
    ],
)
def test_judge_result_invalid_examples(payload: dict) -> None:
    with pytest.raises(ValidationError):
        JudgeResult.model_validate(payload)


# --- InterviewState ---

def test_interview_state_valid() -> None:
    pack = RolePack.model_validate(_valid_role_pack_dict())
    state = InterviewState(session_id="sess_001", role_pack=pack)
    assert state.status == "initialized"
    assert state.current_competency_idx == 0


@pytest.mark.parametrize(
    "kwargs",
    [
        {"session_id": "   "},
        {"session_id": "sess_002", "follow_up_count": -1},
    ],
)
def test_interview_state_invalid_examples(kwargs: dict) -> None:
    pack = RolePack.model_validate(_valid_role_pack_dict())
    with pytest.raises(ValidationError):
        InterviewState(role_pack=pack, **kwargs)


# --- WSEventEnvelope ---

def test_ws_event_envelope_valid() -> None:
    env = WSEventEnvelope(
        type="question.text",
        session_id="s_123",
        seq=7,
        data={"text": "What does a checkpointer do?", "competency": "langgraph"},
    )
    assert env.seq == 7


@pytest.mark.parametrize(
    "payload",
    [
        {"type": "score.leak", "session_id": "s_123", "seq": 1, "data": {}},
        {"type": "question.text", "session_id": "s_123", "seq": -1, "data": {}},
    ],
)
def test_ws_event_envelope_invalid_examples(payload: dict) -> None:
    with pytest.raises(ValidationError):
        WSEventEnvelope.model_validate(payload)
