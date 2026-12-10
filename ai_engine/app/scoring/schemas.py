"""Pydantic schemas for role packs, questions, judge outputs, and reports."""

from typing import Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator

Difficulty = Literal["easy", "medium", "hard"]
Confidence = Literal["low", "medium", "high"]


def _require_non_blank(value: str, field_name: str) -> str:
    """Validate that a string field is non-empty after stripping whitespace."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be empty")
    return cleaned


class CompetencySpec(BaseModel):
    """Definition and weight of a single interview competency."""

    name: str
    weight: float = Field(gt=0.0, le=1.0)
    description: str = ""

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _require_non_blank(value, "competency name")


class Question(BaseModel):
    """Interview question with ideal answer points and rubric hints."""

    id: str
    competency: str
    difficulty: Difficulty
    text: str
    ideal_points: list[str] = Field(min_length=1)
    rubric: dict[str, str] = Field(default_factory=dict)

    @field_validator("id", "competency", "text")
    @classmethod
    def validate_non_blank_strings(cls, value: str, info: ValidationInfo) -> str:
        return _require_non_blank(value, info.field_name or "field")

    @field_validator("ideal_points")
    @classmethod
    def validate_ideal_points(cls, points: list[str]) -> list[str]:
        cleaned = [p.strip() for p in points if p.strip()]
        if len(cleaned) != len(points):
            raise ValueError("ideal_points must not contain blank items")
        return cleaned


class RolePack(BaseModel):
    """Role configuration loaded from YAML driving interview structure and scoring."""

    name: str
    persona: str
    duration_seconds: int = Field(gt=0)
    difficulty: Difficulty = "medium"
    competencies: list[CompetencySpec] = Field(min_length=1)
    rubric: dict[str, float] = Field(min_length=1)
    questions: list[Question] = Field(default_factory=list)

    @field_validator("name", "persona")
    @classmethod
    def validate_non_blank(cls, value: str, info: ValidationInfo) -> str:
        return _require_non_blank(value, info.field_name or "field")

    @field_validator("rubric")
    @classmethod
    def validate_rubric(cls, rubric: dict[str, float]) -> dict[str, float]:
        for criterion, weight in rubric.items():
            if not criterion.strip():
                raise ValueError("rubric criterion name must not be blank")
            if weight <= 0.0:
                raise ValueError(f"rubric weight for '{criterion}' must be positive")
        total = sum(rubric.values())
        if abs(total - 1.0) > 0.01:
            raise ValueError(f"rubric weights must sum to 1.0 (got {total:.4f})")
        return rubric

    @model_validator(mode="after")
    def validate_competency_weights(self) -> "RolePack":
        total = sum(c.weight for c in self.competencies)
        if abs(total - 1.0) > 0.01:
            raise ValueError(f"competency weights must sum to 1.0 (got {total:.4f})")
        return self


class CriterionScore(BaseModel):
    """Score for a single rubric criterion grounded in a candidate transcript quote."""

    criterion: str
    score: int = Field(ge=1, le=5)
    evidence: str

    @field_validator("criterion", "evidence")
    @classmethod
    def validate_non_blank(cls, value: str, info: ValidationInfo) -> str:
        return _require_non_blank(value, info.field_name or "field")


class JudgeResult(BaseModel):
    """Structured JSON output returned by the judge LLM."""

    scores: list[CriterionScore] = Field(min_length=1)
    missing_points: list[str] = Field(default_factory=list)
    follow_up: str | None = None
    confidence: Confidence


class EvaluatedAnswer(BaseModel):
    """Post-verification judge outcome with grounded scores and Python-computed total."""

    verified_scores: list[CriterionScore] = Field(default_factory=list)
    dropped_criteria: list[str] = Field(default_factory=list)
    weighted_score: float = Field(ge=0.0, le=5.0)
    missing_points: list[str] = Field(default_factory=list)
    follow_up: str | None = None
    confidence: Confidence


class TurnRecord(BaseModel):
    """Persisted record of one interview question/answer turn and computed score."""

    turn_index: int = Field(ge=0)
    competency: str
    question_id: str
    question_text: str
    transcript: str
    judge_result: JudgeResult | None = None
    dropped_criteria: list[str] = Field(default_factory=list)
    weighted_score: float | None = Field(default=None, ge=0.0, le=5.0)
    is_follow_up: bool = False


class InterviewReport(BaseModel):
    """Final interview evaluation report returned via REST and webhook."""

    session_id: str
    role_name: str
    overall_score: float = Field(ge=0.0, le=5.0)
    competency_scores: dict[str, float] = Field(default_factory=dict)
    turns: list[TurnRecord] = Field(default_factory=list)
    summary: str = ""
