"""Shared interview engine runtime orchestrating graph, SQLite, Qdrant, and webhooks."""

import asyncio
import base64
import io
import json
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
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.types import Command
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from qdrant_client import QdrantClient
from qdrant_client.http import models

from app.api.auth import create_session_token
from app.api.schemas import (
    AnalyzeDocumentRequest,
    CreateSessionRequest,
    CreateSessionResponse,
    GeneratePlanRequest,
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
from app.llm.providers import get_judge_llm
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


_KNOWN_TECH_KEYWORDS = (
    "Python", "JavaScript", "TypeScript", "React", "Next.js", "Node.js",
    "FastAPI", "Django", "Flask", "Express", "PostgreSQL", "MySQL",
    "MongoDB", "Redis", "Prisma", "Docker", "Kubernetes", "AWS", "GCP",
    "Azure", "GraphQL", "REST", "gRPC", "Git", "CI/CD", "Linux",
    "Tailwind CSS", "HTML", "CSS", "Java", "Go", "Rust", "C++", "C#",
    "LangChain", "LangGraph", "PyTorch", "TensorFlow", "Qdrant",
    "Microservices", "System Design", "SQL", "WebSockets", "Kafka",
)


def _extract_tech_keywords(text: str) -> list[str]:
    """Extract known technical skills from text using case-insensitive word-boundary checks."""
    found: list[str] = []
    lowered = text.lower()
    for tech in _KNOWN_TECH_KEYWORDS:
        t_low = tech.lower()
        if re.search(rf"(?<![a-z0-9]){re.escape(t_low)}(?![a-z0-9])", lowered):
            found.append(tech)
    return found


def _infer_seniority(text: str, years: int) -> str:
    lowered = text.lower()
    if any(k in lowered for k in ("principal", "staff", "director", "vp ", "executive")):
        return "EXECUTIVE" if "vp " in lowered or "director" in lowered else "LEAD"
    if "lead" in lowered or years >= 7:
        return "LEAD"
    if "senior" in lowered or years >= 4:
        return "SENIOR"
    if "junior" in lowered or "intern" in lowered or years <= 1:
        return "ENTRY"
    return "MID"


def _deterministic_resume_parse(document_text: str) -> dict[str, Any]:
    """Zero-cost local fallback resume parser using regex and keyword matching."""
    lines = [ln.strip() for ln in document_text.splitlines() if ln.strip()]
    candidate_name = lines[0][:80] if lines else "Candidate"
    headline = lines[1][:120] if len(lines) > 1 else "Software Engineer"
    years_match = re.search(r"(\d{1,2})\+?\s*(?:years|yrs)\b", document_text, re.IGNORECASE)
    total_years = min(40, int(years_match.group(1))) if years_match else 2
    seniority = _infer_seniority(document_text, total_years)
    technologies = _extract_tech_keywords(document_text)
    skills = [{"category": "Technical Stack", "items": technologies}] if technologies else []
    bio = " ".join(lines[:3])[:260] if lines else "Technical candidate profile."
    return {
        "candidateName": candidate_name,
        "headline": headline,
        "bio": bio,
        "totalYearsExp": total_years,
        "seniorityLevel": seniority,
        "skills": skills,
        "technologies": technologies,
        "experience": [],
        "projects": [],
        "education": [],
    }


def _deterministic_jd_parse(document_text: str) -> dict[str, Any]:
    """Zero-cost local fallback job description parser."""
    lines = [ln.strip() for ln in document_text.splitlines() if ln.strip()]
    role_title = lines[0][:100] if lines else "Software Engineer"
    years_match = re.search(r"(\d{1,2})\+?\s*(?:years|yrs)\b", document_text, re.IGNORECASE)
    min_years = min(30, int(years_match.group(1))) if years_match else 2
    seniority = _infer_seniority(document_text, min_years)
    technologies = _extract_tech_keywords(document_text)
    responsibilities = [
        ln.lstrip("-•* ").strip()
        for ln in lines[1:8]
        if len(ln.strip()) > 20
    ][:5]
    return {
        "roleTitle": role_title,
        "seniorityLevel": seniority,
        "companyType": "TECH_COMPANY",
        "requiredSkills": (
            [{"category": "Core Requirements", "items": technologies}] if technologies else []
        ),
        "requiredTechnologies": technologies,
        "responsibilities": responsibilities,
        "roleExpectations": {
            "domainKnowledge": technologies[:4],
            "softSkills": ["Communication", "Problem Solving"],
            "minimumExperienceYears": min_years,
        },
        "keyFocusAreas": technologies[:5] or ["System Design", "Core Engineering"],
    }


def _deterministic_interview_plan(payload: GeneratePlanRequest) -> dict[str, Any]:
    """Zero-cost local fallback interview blueprint generator."""
    role = payload.target_role or {}
    gap = payload.skill_gap or {}
    role_title = str(role.get("roleTitle") or "Software Engineer")
    difficulty = str(role.get("difficulty") or "MEDIUM").upper()
    if difficulty not in {"EASY", "MEDIUM", "HARD", "FAANG_LEVEL"}:
        difficulty = "MEDIUM"
    q_diff = "HARD" if difficulty in {"HARD", "FAANG_LEVEL"} else difficulty
    focus_topics = list(role.get("overrideFocusTopics") or role.get("focusTopics") or [])
    missing_skills = list(gap.get("missingCriticalSkills") or [])
    topics = (
        missing_skills
        + focus_topics
        + ["System Architecture", "API Design", "Testing & Reliability"]
    )[:6]

    questions = []
    categories = [
        "GAP_PROBING",
        "TECHNICAL",
        "SYSTEM_DESIGN",
        "TECHNICAL",
        "BEHAVIORAL",
        "GAP_PROBING",
    ]
    for idx in range(6):
        topic = topics[idx % len(topics)]
        cat = categories[idx]
        if cat == "BEHAVIORAL":
            q_text = (
                f"Tell me about a time you had to resolve a difficult "
                f"technical trade-off involving {topic}."
            )
        elif cat == "SYSTEM_DESIGN":
            q_text = (
                f"How would you design a scalable, fault-tolerant service "
                f"for {role_title} focusing on {topic}?"
            )
        else:
            q_text = (
                f"Walk through how you apply {topic} in production "
                f"and the key failure modes to watch for."
            )
        questions.append(
            {
                "id": f"q_{idx + 1}",
                "order": idx + 1,
                "category": cat,
                "difficulty": q_diff,
                "focusTopic": topic,
                "questionText": q_text,
                "contextRationale": f"Targets {topic} for {role_title}.",
                "hint": (
                    f"Cover concrete trade-offs, edge cases, and "
                    f"measurable outcomes for {topic}."
                ),
                "evaluationRubric": {
                    "expectedConcepts": [topic, "Trade-offs", "Failure handling"],
                    "redFlags": ["Vague generalizations", "No concrete example"],
                    "idealAnswerSummary": (
                        f"Clear architecture and real-world trade-offs for {topic}."
                    ),
                },
            }
        )
    return {
        "title": f"{role_title} Interview Blueprint",
        "difficulty": difficulty,
        "summary": (
            f"Calibrated 6-question round for {role_title} "
            f"covering core stack and skill gaps."
        ),
        "questions": questions,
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

    @staticmethod
    def _extract_document_text(payload: AnalyzeDocumentRequest) -> str:
        """Extract plain text from raw_text or base64-encoded PDF/text files."""
        if payload.raw_text and payload.raw_text.strip():
            return payload.raw_text.strip()
        if not payload.file_base64 or not payload.mime_type:
            raise ValueError("Either raw_text or file_base64 with mime_type must be provided.")
        mime = payload.mime_type.lower()
        if mime.startswith("image/"):
            raise ValueError(
                "Image uploads are not supported without multimodal OCR. "
                "Please paste the text or upload a PDF."
            )
        try:
            raw_bytes = base64.b64decode(payload.file_base64)
        except Exception as exc:
            raise ValueError("Invalid base64 file payload.") from exc
        if "pdf" in mime:
            try:
                reader = PdfReader(io.BytesIO(raw_bytes))
                text = "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
            except PdfReadError as exc:
                raise ValueError(f"Could not parse PDF file: {exc}") from exc
            if not text:
                raise ValueError("Could not extract readable text from the uploaded PDF.")
            return text
        decoded = raw_bytes.decode("utf-8", errors="replace").strip()
        if not decoded:
            raise ValueError("Uploaded file contains no readable text.")
        return decoded

    async def _invoke_json_llm(self, system_prompt: str, user_prompt: str) -> dict[str, Any]:
        """Invoke the judge/analysis LLM in JSON mode with max_tokens=850 and 1 retry."""
        llm = get_judge_llm(settings=self.settings).bind(
            response_format={"type": "json_object"},
            max_tokens=850,
        )
        last_err: Exception | None = None
        for attempt in range(2):
            prompt = (
                user_prompt
                if attempt == 0
                else (
                    f"{user_prompt}\n\nIMPORTANT: Your previous output had invalid JSON "
                    f"({last_err}). Return a single strictly valid, complete JSON object."
                )
            )
            response = await llm.ainvoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=prompt),
                ]
            )
            content = getattr(response, "content", "")
            if isinstance(content, list):
                content = "".join(
                    part.get("text", "") if isinstance(part, dict) else str(part)
                    for part in content
                )
            text = re.sub(r"<think>.*?</think>", "", str(content), flags=re.DOTALL).strip()
            if text.startswith("```"):
                text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
            start = text.find("{")
            end = text.rfind("}")
            if start != -1 and end != -1 and end > start:
                text = text[start : end + 1]
            try:
                parsed = json.loads(text)
                if not isinstance(parsed, dict):
                    raise ValueError("Model did not return a JSON object.")
                return parsed
            except (json.JSONDecodeError, ValueError) as exc:
                last_err = exc
        raise ValueError(f"Model returned invalid JSON: {last_err}")

    async def analyze_resume(self, payload: AnalyzeDocumentRequest) -> dict[str, Any]:
        """Parse a candidate resume into the Know2Show structured JSON schema."""
        document_text = self._extract_document_text(payload)
        system_prompt = (
            "You are an expert technical recruiter and resume parser. "
            "Extract candidate information into a single valid JSON object ONLY "
            "(no markdown, no prose) with keys: candidateName (string), "
            "headline (string), bio (string), totalYearsExp (integer >= 0), "
            "seniorityLevel (one of ENTRY, MID, SENIOR, LEAD, EXECUTIVE), "
            "skills (list of {category: string, items: list[string]}), "
            "technologies (list[string]), experience (list of {company, role, "
            "startDate, endDate, isCurrent, location, description, "
            "technologiesUsed, achievements}), projects (list of {title, "
            "description, role, technologiesUsed, highlights, githubUrl, liveUrl}), "
            "education (list of {institution, degree, fieldOfStudy, graduationYear})."
        )
        try:
            return await self._invoke_json_llm(
                system_prompt,
                f"Resume Text:\n\n{document_text[:6000]}",
            )
        except Exception as exc:
            logger.warning(
                "LLM resume parse failed (%s); using local fallback.",
                type(exc).__name__,
            )
            return _deterministic_resume_parse(document_text)

    async def analyze_jd(self, payload: AnalyzeDocumentRequest) -> dict[str, Any]:
        """Parse a job description into the Know2Show structured JSON schema."""
        document_text = self._extract_document_text(payload)
        system_prompt = (
            "You are an expert technical recruiter and hiring bar analyst. "
            "Extract job description details into a single valid JSON object ONLY "
            "(no markdown, no prose) with keys: roleTitle (string), "
            "seniorityLevel (one of ENTRY, MID, SENIOR, LEAD, EXECUTIVE), "
            "companyType (one of FAANG, STARTUP, ENTERPRISE, FINTECH, PRODUCT, "
            "SERVICE_BASED, TECH_COMPANY), "
            "requiredSkills (list of {category: string, items: list[string]}), "
            "requiredTechnologies (list[string]), responsibilities (list[string]), "
            "roleExpectations ({domainKnowledge: list[string], "
            "softSkills: list[string], minimumExperienceYears: int}), "
            "keyFocusAreas (list[string])."
        )
        try:
            return await self._invoke_json_llm(
                system_prompt,
                f"Job Description Text:\n\n{document_text[:6000]}",
            )
        except Exception as exc:
            logger.warning(
                "LLM JD parse failed (%s); using local fallback.",
                type(exc).__name__,
            )
            return _deterministic_jd_parse(document_text)

    async def generate_interview_plan(self, payload: GeneratePlanRequest) -> dict[str, Any]:
        """Generate a personalized 6-question interview blueprint JSON."""
        system_prompt = (
            "You are a Principal Engineer and Hiring Manager designing a "
            "personalized technical & behavioral interview plan. "
            "Keep each text field concise (1-2 sentences) so the JSON stays compact. "
            "Return a single valid JSON object ONLY (no markdown, no prose) with keys: "
            "title (string), difficulty (one of EASY, MEDIUM, HARD, FAANG_LEVEL), "
            "summary (string), questions (list of 6 objects, each with: "
            "id (string), order (int), "
            "category (one of TECHNICAL, GAP_PROBING, BEHAVIORAL, SYSTEM_DESIGN), "
            "difficulty (EASY|MEDIUM|HARD), focusTopic (string), questionText (string), "
            "contextRationale (string), hint (string), "
            "evaluationRubric ({expectedConcepts: list[string], "
            "redFlags: list[string], idealAnswerSummary: string}))."
        )
        context_json = json.dumps(payload.model_dump(), default=str)[:6000]
        try:
            return await self._invoke_json_llm(
                system_prompt,
                f"Candidate & Target Role Context:\n{context_json}",
            )
        except Exception as exc:
            logger.warning(
                "LLM plan generation failed (%s); using local fallback.",
                type(exc).__name__,
            )
            return _deterministic_interview_plan(payload)
