"""Integration tests for binary WS voice flow, per-stage timing logs, and audio consent."""

import hashlib
import logging
from collections.abc import AsyncIterator, Sequence
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.main import create_app
from app.config import Settings
from app.rag.store import create_qdrant_client
from app.voice.stt import TranscriptResult, WordTimestamp
from app.voice.tts import TTSChunk, stream_tts_sentences
from app.voice.vad import SILERO_WINDOW_SAMPLES, SilenceDetector

PYTHON_DEV_PACK = Path(__file__).resolve().parent.parent / "role_packs" / "python_dev.yaml"


class _TestEmbedder:
    dimension = 16

    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for text in texts:
            vec = [0.0] * self.dimension
            for token in text.lower().split():
                bucket = hashlib.md5(token.encode("utf-8"), usedforsecurity=False).digest()[0] % 16
                vec[bucket] += 1.0
            norm = sum(v * v for v in vec) ** 0.5 or 1.0
            vectors.append([v / norm for v in vec])
        return vectors


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        sqlite_db_path=str(tmp_path / "voice_ws.db"),
        audio_storage_dir=str(tmp_path / "audio_store"),
        engine_api_key=SecretStr("voice-backend-key-1234567890123456"),
        session_token_secret=SecretStr("voice-ws-secret-key-1234567890123456"),
        webhook_secret=SecretStr("voice-wh-secret-key-1234567890123456"),
        vad_silence_seconds=0.1,
    )


def _energy_vad_factory(cfg: Settings) -> SilenceDetector:
    def prob(chunk: np.ndarray, _sr: int) -> float:
        return 0.9 if float(np.abs(chunk).max()) > 0.05 else 0.05

    return SilenceDetector(silence_seconds=cfg.vad_silence_seconds, speech_prob_fn=prob)


async def _fake_stt(audio_pcm: bytes, hints: Sequence[str] | None = None) -> TranscriptResult:
    _ = (audio_pcm, hints)
    return TranscriptResult(
        text="Secret candidate spoken sentence that must never be logged.",
        words=[WordTimestamp(word="Secret", start=0.0, end=0.3)],
        provider="faster-whisper",
    )


async def _fake_tts(text: str) -> AsyncIterator[TTSChunk]:
    def fake_pipeline(_sentence: str, *, voice: str | None = None, speed: float = 1.0):
        _ = (voice, speed)
        yield SimpleNamespace(audio=np.zeros(1200, dtype=np.float32))

    async for chunk in stream_tts_sentences(text, pipeline=fake_pipeline):
        yield chunk


def _pcm_chunk(frames: int, amplitude: int) -> bytes:
    return np.full(frames * SILERO_WINDOW_SAMPLES, amplitude, dtype=np.int16).tobytes()


def test_voice_ws_pipeline_streams_tts_logs_timing_and_respects_consent(
    tmp_path: Path,
    caplog,
) -> None:
    caplog.set_level(logging.INFO)
    settings = _make_settings(tmp_path)
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        stt_fn=_fake_stt,
        tts_fn=_fake_tts,
        vad_factory=_energy_vad_factory,
        openapi_output_path=tmp_path / "openapi.json",
    )

    headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}
    with TestClient(app) as client:
        # 1. Default consent_store_audio=False -> no audio file saved
        s1 = client.post(
            "/v1/sessions",
            headers=headers,
            json={
                "session_id": "sess_voice_noconsent",
                "role_pack_path": str(PYTHON_DEV_PACK),
                "consent_store_audio": False,
            },
        ).json()

        with client.websocket_connect(
            f"{s1['ws_url']}?token={s1['session_token']}"
        ) as ws:
            # Drain initial session.ready, state.changed, question.text
            for _ in range(3):
                ws.receive_json()

            # Send speech + 128 ms silence (> 0.1s VAD threshold)
            ws.send_bytes(_pcm_chunk(4, amplitude=10000))
            ws.send_bytes(_pcm_chunk(4, amplitude=0))

            ev_transcript = ws.receive_json()
            ev_state = ws.receive_json()
            ev_next_q = ws.receive_json()
            tts_audio = ws.receive_bytes()

            assert ev_transcript["type"] == "transcript.final"
            assert ev_state["type"] == "state.changed"
            assert ev_next_q["type"] == "question.text"
            assert tts_audio[:4] == b"RIFF"

        assert not (Path(settings.audio_storage_dir) / "sess_voice_noconsent").exists()

        # Verify timing logged and zero transcript leaked into logs
        timing_logs = [r.message for r in caplog.records if "voice_turn_timing" in r.message]
        assert len(timing_logs) == 1
        assert "stt_ms=" in timing_logs[0]
        assert "tts_first_ms=" in timing_logs[0]
        full_log_text = "\n".join(r.message for r in caplog.records)
        assert "Secret candidate spoken sentence" not in full_log_text

        # 2. consent_store_audio=True -> audio saved and then erased on DELETE
        s2 = client.post(
            "/v1/sessions",
            headers=headers,
            json={
                "session_id": "sess_voice_consent",
                "role_pack_path": str(PYTHON_DEV_PACK),
                "consent_store_audio": True,
            },
        ).json()

        with client.websocket_connect(
            f"{s2['ws_url']}?token={s2['session_token']}"
        ) as ws2:
            for _ in range(3):
                ws2.receive_json()
            # Trigger via explicit answer.end instead of trailing silence
            ws2.send_bytes(_pcm_chunk(4, amplitude=10000))
            ws2.send_json(
                {
                    "type": "answer.end",
                    "session_id": "sess_voice_consent",
                    "seq": 1,
                    "data": {},
                }
            )
            assert ws2.receive_json()["type"] == "transcript.final"
            assert ws2.receive_json()["type"] == "state.changed"
            assert ws2.receive_json()["type"] == "question.text"
            assert ws2.receive_bytes()[:4] == b"RIFF"

        saved_dir = Path(settings.audio_storage_dir) / "sess_voice_consent"
        assert saved_dir.is_dir()
        assert list(saved_dir.glob("*.wav"))

        del_resp = client.delete("/v1/sessions/sess_voice_consent", headers=headers)
        assert del_resp.status_code == 200
        assert not saved_dir.exists()
