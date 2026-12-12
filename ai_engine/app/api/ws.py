"""WebSocket /v1/sessions/{id}/stream handling text, binary voice audio, and replay."""

import json
import logging
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status

from app.api.auth import SessionTokenError, verify_session_token
from app.api.service import EngineRuntime
from app.graph.state import WSEventEnvelope
from app.voice.stt import audio_to_wav_bytes

logger = logging.getLogger(__name__)

ws_router = APIRouter(prefix="/v1")


def _extract_ws_token(websocket: WebSocket, query_token: str | None) -> str | None:
    if query_token:
        return query_token
    auth_header = websocket.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return None


async def _send_envelope(websocket: WebSocket, envelope: WSEventEnvelope) -> None:
    await websocket.send_text(envelope.model_dump_json())


async def _emit_error(
    websocket: WebSocket,
    runtime: EngineRuntime,
    session_id: str,
    message: str,
) -> None:
    err_env = await runtime.store.record_ws_event(
        session_id,
        "error",
        {"message": message},
    )
    await _send_envelope(websocket, err_env)


def _persist_consented_audio(
    runtime: EngineRuntime,
    session_id: str,
    turn_index: int,
    audio_pcm: bytes,
) -> None:
    session_dir = Path(runtime.settings.audio_storage_dir) / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    wav_bytes = audio_to_wav_bytes(audio_pcm)
    (session_dir / f"turn_{turn_index}.wav").write_bytes(wav_bytes)


async def _handle_voice_turn(
    *,
    websocket: WebSocket,
    runtime: EngineRuntime,
    session_id: str,
    consent_store_audio: bool,
    audio_pcm: bytes,
    vad_elapsed_ms: float,
    end_reason: str,
) -> None:
    if not audio_pcm:
        await _emit_error(websocket, runtime, session_id, "No audio received for turn")
        return

    try:
        hints = await runtime.get_voice_hints(session_id)
        stt_t0 = time.perf_counter()
        transcript = await runtime.stt_fn(audio_pcm, hints)
        stt_ms = (time.perf_counter() - stt_t0) * 1000.0

        transcript_env = await runtime.store.record_ws_event(
            session_id,
            "transcript.final",
            {
                "text": transcript.text,
                "provider": transcript.provider,
                "words": [w.model_dump() for w in transcript.words],
            },
        )
        await _send_envelope(websocket, transcript_env)

        if not transcript.text.strip():
            await _emit_error(websocket, runtime, session_id, "No speech detected in audio")
            return

        if consent_store_audio:
            status_obj = await runtime.get_session_status(session_id)
            turn_idx = status_obj.turns_completed if status_obj else 0
            _persist_consented_audio(runtime, session_id, turn_idx, audio_pcm)

        graph_t0 = time.perf_counter()
        turn_resp, emitted = await runtime.submit_turn(session_id, transcript.text)
        graph_ms = (time.perf_counter() - graph_t0) * 1000.0
    except WebSocketDisconnect:
        raise
    except Exception as exc:
        logger.warning("Voice turn failed for session=%s: %s", session_id, type(exc).__name__)
        await _emit_error(
            websocket,
            runtime,
            session_id,
            f"Turn processing failed ({type(exc).__name__})",
        )
        return

    for out_env in emitted:
        await _send_envelope(websocket, out_env)

    tts_first_ms = 0.0
    tts_total_ms = 0.0
    if not turn_resp.completed and turn_resp.next_question:
        tts_t0 = time.perf_counter()
        first_chunk = True
        async for chunk in runtime.tts_fn(turn_resp.next_question["text"]):
            if first_chunk:
                tts_first_ms = (time.perf_counter() - tts_t0) * 1000.0
                first_chunk = False
            await websocket.send_bytes(chunk.wav_bytes)
        tts_total_ms = (time.perf_counter() - tts_t0) * 1000.0

    logger.info(
        "voice_turn_timing session=%s reason=%s vad_ms=%.1f stt_ms=%.1f "
        "graph_ms=%.1f tts_first_ms=%.1f tts_total_ms=%.1f",
        session_id,
        end_reason,
        vad_elapsed_ms,
        stt_ms,
        graph_ms,
        tts_first_ms,
        tts_total_ms,
    )


@ws_router.websocket("/sessions/{session_id}/stream")
async def session_stream(
    websocket: WebSocket,
    session_id: str,
    token: str | None = Query(default=None),
    last_seq: int | None = Query(default=None, ge=0),
) -> None:
    """Live interview WebSocket authenticated by short-lived candidate session token."""
    runtime: EngineRuntime = websocket.app.state.engine
    resolved_token = _extract_ws_token(websocket, token)

    try:
        verify_session_token(resolved_token, session_id, runtime.settings)
    except SessionTokenError:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    session = await runtime.store.get_session(session_id)
    if session is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    consent_store_audio = bool(session.get("consent_store_audio", 0))
    vad = runtime.vad_factory(runtime.settings)
    vad_turn_start: float | None = None

    since_seq = last_seq if last_seq is not None else 0
    missed = await runtime.store.get_ws_events_after(session_id, since_seq)
    for event in missed:
        await _send_envelope(websocket, event)

    text_buffer: list[str] = []
    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break

            audio_bytes = message.get("bytes")
            if audio_bytes is not None:
                if vad_turn_start is None:
                    vad_turn_start = time.perf_counter()
                vad_event = vad.process_pcm_chunk(audio_bytes)
                if vad_event.answer_ended:
                    vad_ms = (time.perf_counter() - vad_turn_start) * 1000.0
                    vad_turn_start = None
                    await _handle_voice_turn(
                        websocket=websocket,
                        runtime=runtime,
                        session_id=session_id,
                        consent_store_audio=consent_store_audio,
                        audio_pcm=vad_event.audio_pcm,
                        vad_elapsed_ms=vad_ms,
                        end_reason=vad_event.reason or "silence",
                    )
                continue

            raw_text = message.get("text")
            if raw_text is None:
                continue

            try:
                payload: dict[str, Any] = json.loads(raw_text)
                envelope = WSEventEnvelope.model_validate(payload)
            except Exception:
                await _emit_error(websocket, runtime, session_id, "Malformed WebSocket event")
                continue

            if envelope.session_id != session_id:
                await _emit_error(websocket, runtime, session_id, "Session ID mismatch")
                continue

            if envelope.type == "answer.text":
                answer_text = str(envelope.data.get("text", "")).strip()
                if not answer_text:
                    await _emit_error(websocket, runtime, session_id, "Empty answer text")
                    continue
                try:
                    _resp, emitted = await runtime.submit_turn(session_id, answer_text)
                except ValueError as exc:
                    await _emit_error(websocket, runtime, session_id, str(exc))
                    continue
                except Exception as exc:
                    logger.warning(
                        "Turn failed for session=%s: %s", session_id, type(exc).__name__
                    )
                    await _emit_error(
                        websocket,
                        runtime,
                        session_id,
                        f"Turn processing failed ({type(exc).__name__})",
                    )
                    continue
                for out_env in emitted:
                    await _send_envelope(websocket, out_env)

            elif envelope.type == "answer.end":
                if vad.has_audio:
                    vad_ms = (
                        (time.perf_counter() - vad_turn_start) * 1000.0
                        if vad_turn_start is not None
                        else 0.0
                    )
                    vad_turn_start = None
                    flushed = vad.flush("client_end")
                    await _handle_voice_turn(
                        websocket=websocket,
                        runtime=runtime,
                        session_id=session_id,
                        consent_store_audio=consent_store_audio,
                        audio_pcm=flushed.audio_pcm,
                        vad_elapsed_ms=vad_ms,
                        end_reason="client_end",
                    )
                else:
                    buffered = " ".join(text_buffer).strip()
                    text_buffer.clear()
                    if buffered:
                        try:
                            _resp, emitted = await runtime.submit_turn(session_id, buffered)
                            for out_env in emitted:
                                await _send_envelope(websocket, out_env)
                        except Exception as exc:
                            await _emit_error(
                                websocket,
                                runtime,
                                session_id,
                                f"Turn processing failed ({type(exc).__name__})",
                            )

            elif envelope.type == "session.end":
                emitted = await runtime.end_session_early(session_id)
                for out_env in emitted:
                    await _send_envelope(websocket, out_env)
                await websocket.close(code=status.WS_1000_NORMAL_CLOSURE)
                return

            else:
                await _emit_error(
                    websocket,
                    runtime,
                    session_id,
                    f"Unsupported inbound event type: {envelope.type}",
                )
    except WebSocketDisconnect:
        return
