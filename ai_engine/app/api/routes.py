"""Versioned /v1 REST endpoints protected by backend X-API-Key auth."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.auth import require_backend_api_key
from app.api.schemas import (
    AnalyzeDocumentRequest,
    CreateSessionRequest,
    CreateSessionResponse,
    DeleteSessionResponse,
    GeneratePlanRequest,
    KnowledgeIngestRequest,
    KnowledgeIngestResponse,
    SessionStatusResponse,
    SessionTokenResponse,
    SubmitTurnRequest,
    SubmitTurnResponse,
)
from app.api.service import EngineRuntime
from app.scoring.schemas import InterviewReport

router = APIRouter(
    prefix="/v1",
    dependencies=[Depends(require_backend_api_key)],
)


def get_runtime(request: Request) -> EngineRuntime:
    """Resolve active EngineRuntime from FastAPI app state."""
    return request.app.state.engine


RuntimeDep = Annotated[EngineRuntime, Depends(get_runtime)]


@router.post("/knowledge", response_model=KnowledgeIngestResponse)
async def ingest_knowledge(
    payload: KnowledgeIngestRequest,
    runtime: RuntimeDep,
) -> KnowledgeIngestResponse:
    """Load questions and role knowledge documents into Qdrant."""
    q_count, doc_count = await runtime.ingest_knowledge(
        questions=payload.questions,
        role_documents=[d.model_dump() for d in payload.role_documents],
    )
    return KnowledgeIngestResponse(
        questions_ingested=q_count,
        role_documents_ingested=doc_count,
    )


@router.post(
    "/sessions",
    response_model=CreateSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_session(
    payload: CreateSessionRequest,
    runtime: RuntimeDep,
) -> CreateSessionResponse:
    """Create a session, ingest optional resume, and mint a candidate WS token."""
    try:
        return await runtime.create_session(payload)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/sessions/{session_id}", response_model=SessionStatusResponse)
async def get_session(
    session_id: str,
    runtime: RuntimeDep,
) -> SessionStatusResponse:
    """Read current interview session status and progress."""
    status_obj = await runtime.get_session_status(session_id)
    if status_obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return status_obj


@router.get("/sessions/{session_id}/report", response_model=InterviewReport)
async def get_session_report(
    session_id: str,
    runtime: RuntimeDep,
) -> InterviewReport:
    """Retrieve final scored report (backend API key only, never reachable via candidate token)."""
    session = await runtime.store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    report = await runtime.get_report(session_id)
    if report is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Interview report is not ready yet",
        )
    return report


@router.post("/sessions/{session_id}/turns", response_model=SubmitTurnResponse)
async def submit_turn(
    session_id: str,
    payload: SubmitTurnRequest,
    runtime: RuntimeDep,
) -> SubmitTurnResponse:
    """Submit a typed candidate answer for text-only backend integration."""
    try:
        response, _events = await runtime.submit_turn(session_id, payload.text)
        return response
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/token", response_model=SessionTokenResponse)
async def mint_session_token(
    session_id: str,
    runtime: RuntimeDep,
) -> SessionTokenResponse:
    """Mint a fresh short-lived candidate WS token for an existing session."""
    token_obj = await runtime.mint_session_token(session_id)
    if token_obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return token_obj


@router.delete("/sessions/{session_id}", response_model=DeleteSessionResponse)
async def delete_session(
    session_id: str,
    runtime: RuntimeDep,
) -> DeleteSessionResponse:
    """Erase all checkpoints, transcripts, event logs, and Qdrant vectors for a session."""
    deleted = await runtime.delete_session(session_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return DeleteSessionResponse(session_id=session_id, deleted=True)


@router.post("/analyze/resume")
async def analyze_resume(
    payload: AnalyzeDocumentRequest,
    runtime: RuntimeDep,
) -> dict[str, Any]:
    """Parse candidate resume text or PDF into structured profile JSON."""
    try:
        return await runtime.analyze_resume(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"AI model error during resume analysis ({type(exc).__name__}): {exc}",
        ) from exc


@router.post("/analyze/jd")
async def analyze_jd(
    payload: AnalyzeDocumentRequest,
    runtime: RuntimeDep,
) -> dict[str, Any]:
    """Parse job description text or PDF into structured JD JSON."""
    try:
        return await runtime.analyze_jd(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"AI model error during JD analysis ({type(exc).__name__}): {exc}",
        ) from exc


@router.post("/interview-plan/generate")
async def generate_interview_plan(
    payload: GeneratePlanRequest,
    runtime: RuntimeDep,
) -> dict[str, Any]:
    """Generate a personalized interview blueprint from candidate + role context."""
    try:
        return await runtime.generate_interview_plan(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"AI model error during plan generation ({type(exc).__name__}): {exc}",
        ) from exc
