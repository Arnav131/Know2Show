"""REST request and response Pydantic models for the /v1 API."""

from typing import Any

from pydantic import BaseModel, Field

from app.scoring.schemas import Question, RolePack


class KnowledgeDocumentIn(BaseModel):
    """Role knowledge document payload for POST /v1/knowledge."""

    role: str = ""
    source: str = "api"
    text: str = Field(min_length=1)


class KnowledgeIngestRequest(BaseModel):
    """Payload to ingest questions and/or role documents into Qdrant."""

    questions: list[Question] = Field(default_factory=list)
    role_documents: list[KnowledgeDocumentIn] = Field(default_factory=list)


class KnowledgeIngestResponse(BaseModel):
    """Counts of ingested vectors by collection."""

    questions_ingested: int = Field(ge=0)
    role_documents_ingested: int = Field(ge=0)


class CreateSessionRequest(BaseModel):
    """Payload to create and initialize an interview session."""

    session_id: str | None = None
    role_pack_path: str | None = "role_packs/python_dev.yaml"
    role_pack: RolePack | None = None
    resume_text: str | None = None
    duration_seconds: int | None = Field(default=None, gt=0)
    webhook_url: str | None = None
    consent_store_audio: bool = False


class CreateSessionResponse(BaseModel):
    """Session bootstrap metadata returned to the backend."""

    session_id: str
    ws_url: str
    session_token: str
    expires_in: int
    status: str
    first_question: dict[str, Any] | None = None


class SessionTokenResponse(BaseModel):
    """Short-lived candidate WebSocket token minted for an existing session."""

    session_id: str
    ws_url: str
    session_token: str
    expires_in: int


class SessionStatusResponse(BaseModel):
    """Progress summary returned by GET /v1/sessions/{id}."""

    session_id: str
    role_name: str
    status: str
    current_competency_idx: int
    turns_completed: int
    pending_question: dict[str, Any] | None = None


class SubmitTurnRequest(BaseModel):
    """Text answer submission for text-only REST backends."""

    text: str = Field(min_length=1)


class SubmitTurnResponse(BaseModel):
    """Turn progression result without exposing evaluation scores."""

    session_id: str
    status: str
    next_question: dict[str, Any] | None = None
    completed: bool


class DeleteSessionResponse(BaseModel):
    """Deletion confirmation for DELETE /v1/sessions/{id}."""

    session_id: str
    deleted: bool


class AnalyzeDocumentRequest(BaseModel):
    """Payload to analyze a resume or job description from text or base64 PDF/text."""

    raw_text: str | None = None
    file_base64: str | None = None
    mime_type: str | None = None


class GeneratePlanRequest(BaseModel):
    """Payload to generate a personalized interview plan from onboarding context."""

    candidate_profile: dict[str, Any] = Field(default_factory=dict)
    target_role: dict[str, Any] = Field(default_factory=dict)
    resume_analysis: dict[str, Any] | None = None
    jd_analysis: dict[str, Any] | None = None
    skill_gap: dict[str, Any] | None = None
