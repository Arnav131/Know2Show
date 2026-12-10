"""Shared interview engine runtime orchestrating graph, SQLite, Qdrant, and webhooks."""

import asyncio
import logging
import re
import shutil
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator, Callable, Sequence
from pathlib import Path
from typing import Any

import httpx
from langchain.mcp.adapter import MCPAdapterTarget
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.types import Command
from qdrant_client import QdrantClient
from qdrant_client.http import models

from app.api.auth import create_session_token
from app.api.schemas import (
    CreateSessionRequest,
    CreateSessionResponse,
    SessionStatusResponse,
    SessionTokenResponse,
    SubmitTurnResponse,
)
from app.api.storage import SessionStore
from app.api.webhook import send_completion_webhook
from app.config import Settings
from app.graph.nodes import JudgeCallable
from app.graph.state import InterviewState, WSEventEnvelope
from app.graph.workflow import compile_interview_graph
from app.rag.ingest import delete_session_vectors, ingest_resume, ingest_role_knowledge
from app.rag.store import QUESTIONS_COLLECTION, Embedder, ensure_collections
from app.scoring.role_pack import load_role_pack
from app.scoring.rubric import build_interview_report
from app.scoring.schemas import InterviewReport, Question
from app.voice.stt import transcribe
from app.voice.tts import TTSChunk, stream_tts_sentences
from app.voice.vad import SilenceDetector

logger = logging.getLogger(__name__)

STTFn = Callable[[bytes, Sequence[str] | None], Any]
TTSFn = Callable[[str], AsyncIterator[TTSChunk]]
VADFactory = Callable[[Settings], SilenceDetector]

_QUESTION_NAMESPACE = uuid.UUID("7f7f0520-0f7f-4a70-8d3a-4c8d1e7f9002")
_SAFE_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _extract_interrupt_payload(state_result: dict[str, Any]) -> dict[str, Any] | None:
    interrupts = state_result.get("__interrupt__")
    if not interrupts:
        return None
    first = interrupts[0]
    return first.value if hasattr(first, "value") else first


def _extract_snapshot_interrupt(snapshot: Any) -> dict[str, Any] | None:
    for task in getattr(snapshot, "tasks", ()) or ():
        interrupts = getattr(task, "interrupts", ()) or ()
        if interrupts:
            first = interrupts[0]
            return first.value if hasattr(first, "value") else first
    return None


def _public_question_data(payload: dict[str, Any]) -> dict[str, Any]:
    """Strip any internal fields and return safe client-facing question metadata."""
    return {
        "question_id": payload.get("question_id", ""),
        "competency": payload.get("competency", ""),
        "text": payload.get("text", ""),
        "is_follow_up": bool(payload.get("is_follow_up", False)),
        "follow_up_count": int(payload.get("follow_up_count", 0)),
    }


class EngineRuntime:
    """In-process engine dependencies and session lifecycle coordinator."""

    def __init__(
        self,
        *,
        settings: Settings,
        store: SessionStore,
        checkpointer: AsyncSqliteSaver,
        qdrant: QdrantClient,
        embedder: Embedder,
        judge_fn: JudgeCallable | None = None,
        webhook_http_client: httpx.AsyncClient | None = None,
        stt_fn: STTFn | None = None,
        tts_fn: TTSFn | None = None,
        vad_factory: VADFactory | None = None,
        question_bank_target: MCPAdapterTarget | None = None,
        resume_target: MCPAdapterTarget | None = None,
    ) -> None:
        self.settings = settings
        self.store = store
        self.checkpointer = checkpointer
        self.qdrant = qdrant
        self.embedder = embedder
        self.question_bank_target = question_bank_target or settings.question_bank_mcp_url
        self.resume_target = resume_target or settings.resume_mcp_url
        self.graph = compile_interview_graph(
            checkpointer,
            judge_fn=judge_fn,
            question_bank_target=self.question_bank_target,
            resume_target=self.resume_target,
            on_mcp_error=self._record_mcp_error,
        )
        self.webhook_http_client = webhook_http_client
        self.stt_fn: STTFn = stt_fn or (
            lambda audio, hints=None: transcribe(audio, hints, settings=self.settings)
        )
        self.tts_fn: TTSFn = tts_fn or (
            lambda text: stream_tts_sentences(text, settings=self.settings)
        )
        self.vad_factory: VADFactory = vad_factory or (
            lambda cfg: SilenceDetector(silence_seconds=cfg.vad_silence_seconds)
        )
        self._session_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)

    async def ingest_knowledge(
        self,
        *,
        questions: list[Question],
        role_documents: list[dict[str, str]],
    ) -> tuple[int, int]:
        """Ingest questions and role knowledge documents into Qdrant."""
        q_count = 0
        if questions:
            ensure_collections(self.qdrant, vector_size=self.embedder.dimension)
            texts = [f"{q.competency} ({q.difficulty}): {q.text}" for q in questions]
            vectors = self.embedder.embed_texts(texts)
            points = [
                models.PointStruct(
                    id=str(uuid.uuid5(_QUESTION_NAMESPACE, f"question:{q.id}")),
                    vector=vec,
                    payload={
                        "question_id": q.id,
                        "competency": q.competency,
                        "difficulty": q.difficulty,
                        "text": q.text,
                        "ideal_points": q.ideal_points,
                        "rubric": q.rubric,
                    },
                )
                for q, vec in zip(questions, vectors, strict=True)
            ]
            self.qdrant.upsert(collection_name=QUESTIONS_COLLECTION, points=points, wait=True)
            q_count = len(points)

        doc_count = ingest_role_knowledge(role_documents, self.qdrant, self.embedder)
        return q_count, doc_count

    async def create_session(self, req: CreateSessionRequest) -> CreateSessionResponse:
        """Initialize a session, ingest optional resume, and pause at first question."""
        session_id = (req.session_id or f"sess_{uuid.uuid4().hex[:12]}").strip()
        if not _SAFE_SESSION_ID_RE.fullmatch(session_id):
            raise ValueError(
                "session_id must be 1-64 characters of letters, digits, '-' or '_'"
            )

        existing = await self.store.get_session(session_id)
        if existing is not None:
            raise ValueError(f"Session '{session_id}' already exists")

        if req.role_pack is not None:
            pack = req.role_pack
        elif req.role_pack_path:
            role_path = Path(req.role_pack_path)
            if ".." in role_path.parts or role_path.suffix.lower() not in {".yaml", ".yml"}:
                raise ValueError("Invalid role_pack_path")
            pack = load_role_pack(role_path)
        else:
            raise ValueError("Either role_pack or role_pack_path must be provided")

        if req.duration_seconds is not None:
            pack = pack.model_copy(update={"duration_seconds": req.duration_seconds})

        if req.resume_text and req.resume_text.strip():
            ingest_resume(session_id, req.resume_text, self.qdrant, self.embedder)

        token, expires_in = create_session_token(session_id, self.settings)

        config = {"configurable": {"thread_id": session_id}}
        initial_state = InterviewState(session_id=session_id, role_pack=pack)
        result = await self.graph.ainvoke(initial_state, config)
        first_interrupt = _extract_interrupt_payload(result)
        first_q = _public_question_data(first_interrupt) if first_interrupt else None

        await self.store.create_session(
            session_id=session_id,
            role_name=pack.name,
            status="awaiting_answer" if first_q else "completed",
            webhook_url=req.webhook_url,
            consent_store_audio=req.consent_store_audio,
        )

        await self.store.record_ws_event(
            session_id,
            "session.ready",
            {"role_name": pack.name, "duration_seconds": pack.duration_seconds},
        )
        if first_q is not None:
            await self.store.record_ws_event(
                session_id,
                "state.changed",
                {"status": "awaiting_answer"},
            )
            await self.store.record_ws_event(session_id, "question.text", first_q)

        return CreateSessionResponse(
            session_id=session_id,
            ws_url=f"/v1/sessions/{session_id}/stream",
            session_token=token,
            expires_in=expires_in,
            status="awaiting_answer" if first_q else "completed",
            first_question=first_q,
        )

    async def get_session_status(self, session_id: str) -> SessionStatusResponse | None:
        """Read current status and progress without exposing evaluation scores."""
        row = await self.store.get_session(session_id)
        if row is None:
            return None

        config = {"configurable": {"thread_id": session_id}}
        snapshot = await self.graph.aget_state(config)
        values = snapshot.values or {}
        pending = _extract_snapshot_interrupt(snapshot)
        return SessionStatusResponse(
            session_id=session_id,
            role_name=row["role_name"],
            status=row["status"],
            current_competency_idx=int(values.get("current_competency_idx", 0)),
            turns_completed=len(values.get("turns", [])),
            pending_question=_public_question_data(pending) if pending else None,
        )

    async def get_report(self, session_id: str) -> InterviewReport | None:
        """Return final InterviewReport if session exists and is completed."""
        return await self.store.get_report(session_id)

    async def mint_session_token(self, session_id: str) -> SessionTokenResponse | None:
        """Mint a fresh short-lived WS token for an existing active session."""
        row = await self.store.get_session(session_id)
        if row is None:
            return None
        token, expires_in = create_session_token(session_id, self.settings)
        return SessionTokenResponse(
            session_id=session_id,
            ws_url=f"/v1/sessions/{session_id}/stream",
            session_token=token,
            expires_in=expires_in,
        )

    async def submit_turn(
        self,
        session_id: str,
        answer_text: str,
    ) -> tuple[SubmitTurnResponse, list[WSEventEnvelope]]:
        """Resume an interrupted session with a candidate answer and return new WS events."""
        async with self._session_locks[session_id]:
            row = await self.store.get_session(session_id)
            if row is None:
                raise KeyError(f"Session '{session_id}' not found")
            if row["status"] == "completed":
                raise ValueError(f"Session '{session_id}' is already completed")

            config = {"configurable": {"thread_id": session_id}}
            snap_before = await self.graph.aget_state(config)
            pending_before = _extract_snapshot_interrupt(snap_before) or {}
            turns_before = len(snap_before.values.get("turns", [])) if snap_before.values else 0

            result = await self.graph.ainvoke(Command(resume=answer_text), config)
            await self.store.append_transcript_turn(
                session_id=session_id,
                turn_index=turns_before,
                competency=str(pending_before.get("competency", "")),
                question_id=str(pending_before.get("question_id", "")),
                transcript_text=answer_text,
            )

            emitted: list[WSEventEnvelope] = []
            next_interrupt = _extract_interrupt_payload(result)
            if next_interrupt is not None:
                next_q = _public_question_data(next_interrupt)
                await self.store.update_session_status(session_id, "awaiting_answer")
                emitted.append(
                    await self.store.record_ws_event(
                        session_id,
                        "state.changed",
                        {"status": "awaiting_answer"},
                    )
                )
                emitted.append(
                    await self.store.record_ws_event(session_id, "question.text", next_q)
                )
                return (
                    SubmitTurnResponse(
                        session_id=session_id,
                        status="awaiting_answer",
                        next_question=next_q,
                        completed=False,
                    ),
                    emitted,
                )

            report: InterviewReport | None = result.get("final_report")
            if report is not None:
                await self.store.save_report(session_id, report)
                await self._dispatch_webhook_if_configured(row.get("webhook_url"), report)

            emitted.append(
                await self.store.record_ws_event(
                    session_id,
                    "state.changed",
                    {"status": "completed"},
                )
            )
            emitted.append(
                await self.store.record_ws_event(
                    session_id,
                    "session.completed",
                    {"session_id": session_id, "status": "completed"},
                )
            )
            return (
                SubmitTurnResponse(
                    session_id=session_id,
                    status="completed",
                    next_question=None,
                    completed=True,
                ),
                emitted,
            )

    async def end_session_early(self, session_id: str) -> list[WSEventEnvelope]:
        """Finalize an active interview on client session.end without scoring pending turn."""
        async with self._session_locks[session_id]:
            row = await self.store.get_session(session_id)
            if row is None:
                raise KeyError(f"Session '{session_id}' not found")
            if row["status"] == "completed":
                return []

            config = {"configurable": {"thread_id": session_id}}
            snap = await self.graph.aget_state(config)
            values = snap.values or {}
            state_obj = InterviewState.model_validate(values)
            report = build_interview_report(state_obj)
            await self.store.save_report(session_id, report)
            await self._dispatch_webhook_if_configured(row.get("webhook_url"), report)

            return [
                await self.store.record_ws_event(
                    session_id, "state.changed", {"status": "completed"}
                ),
                await self.store.record_ws_event(
                    session_id,
                    "session.completed",
                    {"session_id": session_id, "status": "completed"},
                ),
            ]

    async def get_voice_hints(self, session_id: str) -> list[str]:
        """Return competency names and role name as STT vocabulary hints."""
        config = {"configurable": {"thread_id": session_id}}
        snapshot = await self.graph.aget_state(config)
        values = snapshot.values or {}
        role_pack = values.get("role_pack")
        if role_pack is None:
            return []
        hints = [role_pack.name.replace("_", " ")]
        hints.extend(comp.name.replace("_", " ") for comp in role_pack.competencies)
        return hints

    async def delete_session(self, session_id: str) -> bool:
        """Erase checkpoints, metadata, transcripts, events, vectors, and consented audio."""
        row = await self.store.get_session(session_id)
        if row is None:
            return False

        await self.checkpointer.adelete_thread(session_id)
        await self.store.delete_session_data(session_id)
        delete_session_vectors(session_id, self.qdrant)
        audio_dir = Path(self.settings.audio_storage_dir) / session_id
        shutil.rmtree(audio_dir, ignore_errors=True)
        self._session_locks.pop(session_id, None)
        return True

    async def _record_mcp_error(self, session_id: str, message: str) -> None:
        """Persist an error WS event if an MCP tool server fails during a session."""
        existing = await self.store.get_session(session_id)
        if existing is not None:
            await self.store.record_ws_event(session_id, "error", {"message": message})

    async def _dispatch_webhook_if_configured(
        self,
        webhook_url: str | None,
        report: InterviewReport,
    ) -> None:
        if not webhook_url:
            return
        secret = self.settings.webhook_secret.get_secret_value()
        try:
            await send_completion_webhook(
                webhook_url=webhook_url,
                report=report,
                secret=secret,
                http_client=self.webhook_http_client,
            )
        except Exception as exc:
            logger.warning(
                "Webhook delivery failed for session %s: %s",
                report.session_id,
                type(exc).__name__,
            )
