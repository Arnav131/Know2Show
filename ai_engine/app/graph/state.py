"""LangGraph interview state and WebSocket event envelope schemas."""

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.scoring.schemas import InterviewReport, JudgeResult, Question, RolePack, TurnRecord

InterviewStatus = Literal[
    "initialized",
    "in_progress",
    "awaiting_answer",
    "completed",
    "error",
]

WSEventType = Literal[
    "answer.end",
    "answer.text",
    "session.end",
    "session.ready",
    "question.text",
    "transcript.final",
    "state.changed",
    "error",
    "session.completed",
]


class InterviewState(BaseModel):
    """Persistent LangGraph state for a single interview session."""

    session_id: str
    role_pack: RolePack
    status: InterviewStatus = "initialized"
    current_competency_idx: int = Field(default=0, ge=0)
    follow_up_count: int = Field(default=0, ge=0)
    started_at_epoch: float = Field(default=0.0, ge=0.0)
    elapsed_seconds: float = Field(default=0.0, ge=0.0)
    current_question: Question | None = None
    resume_context: list[str] = Field(default_factory=list)
    pending_prompt: str = ""
    is_follow_up: bool = False
    asked_question_ids: list[str] = Field(default_factory=list)
    latest_answer: str = ""
    last_judge_result: JudgeResult | None = None
    last_weighted_score: float | None = Field(default=None, ge=0.0, le=5.0)
    turns: list[TurnRecord] = Field(default_factory=list)
    next_action: Literal["ask_followup", "next_competency", "report"] | None = None
    final_report: InterviewReport | None = None
    error_message: str | None = None

    @field_validator("session_id")
    @classmethod
    def validate_session_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("session_id must not be empty")
        return cleaned


class WSEventEnvelope(BaseModel):
    """Canonical envelope for all WebSocket JSON events."""

    type: WSEventType
    session_id: str
    seq: int = Field(ge=0)
    data: dict[str, Any] = Field(default_factory=dict)

    @field_validator("session_id")
    @classmethod
    def validate_session_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("session_id must not be empty")
        return cleaned
