"""Failure-mode resilience tests (Groq 429 fallback, dual outage, WS drop, server restart)."""

import hashlib
import json
from collections.abc import Sequence
from pathlib import Path

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.main import create_app
from app.config import Settings
from app.llm.providers import get_judge_llm
from app.rag.store import create_qdrant_client
from app.scoring.judge import make_llm_judge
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


def _make_settings(tmp_path: Path, db_name: str = "fail.db") -> Settings:
    return Settings(
        _env_file=None,
        groq_api_key=SecretStr("test-groq-api-key-12345678901234567890"),
        groq_base_url="https://groq.test/v1",
        judge_model="groq-judge",
        groq_max_retries=0,
        ollama_api_key=SecretStr("ollama"),
        ollama_base_url="http://ollama.test/v1",
        ollama_judge_model="ollama-judge",
        ollama_max_retries=0,
        sqlite_db_path=str(tmp_path / db_name),
        audio_storage_dir=str(tmp_path / "audio"),
        engine_api_key=SecretStr("fail-test-backend-api-key-1234567890"),
        session_token_secret=SecretStr("fail-test-session-token-secret-12345"),
        webhook_secret=SecretStr("fail-test-webhook-secret-1234567890"),
        vad_silence_seconds=0.5,
    )


def _openai_json_resp(judge_payload: dict, model: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "id": "chatcmpl-fail-test",
            "object": "chat.completion",
            "created": 1700000000,
            "model": model,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": json.dumps(judge_payload)},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
        },
    )


async def test_groq_429_triggers_ollama_fallback_in_interview_judge(tmp_path: Path) -> None:
    """Rate-limited Groq judge transparently falls back to Ollama and scores the interview."""
    settings = _make_settings(tmp_path, "fallback.db")
    seen_hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        seen_hosts.append(host)
        if host == "groq.test":
            return httpx.Response(429, json={"error": {"message": "rate limited"}})
        payload = {
            "scores": [
                {
                    "criterion": "correctness",
                    "score": 4,
                    "evidence": "Synthetic grounded candidate answer",
                }
            ],
            "missing_points": [],
            "follow_up": None,
            "confidence": "high",
        }
        return _openai_json_resp(payload, "ollama-judge")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as async_http:
        llm = get_judge_llm(settings, http_async_client=async_http)
        app = create_app(
            settings=settings,
            judge_fn=make_llm_judge(llm),
            qdrant_client=create_qdrant_client(":memory:"),
            embedder=_TestEmbedder(),
            openapi_output_path=tmp_path / "openapi.json",
        )
        headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}
        with TestClient(app) as client:
            sid = "sess_fail_fallback"
            created = client.post(
                "/v1/sessions",
                headers=headers,
                json={"session_id": sid, "role_pack_path": str(PYTHON_DEV_PACK)},
            )
            assert created.status_code == 201
            for _ in range(5):
                resp = client.post(
                    f"/v1/sessions/{sid}/turns",
                    headers=headers,
                    json={"text": "Synthetic grounded candidate answer on Python."},
                )
                assert resp.status_code == 200
            report = client.get(f"/v1/sessions/{sid}/report", headers=headers).json()
            assert report["overall_score"] == pytest.approx(4.0)

    assert "groq.test" in seen_hosts
    assert "ollama.test" in seen_hosts


async def test_both_groq_and_ollama_unavailable_emits_ws_error_event(tmp_path: Path) -> None:
    """When both Groq and Ollama fail, WebSocket emits a structured error event."""
    settings = _make_settings(tmp_path, "both_down.db")

    def down_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": {"message": "service unavailable"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(down_handler)) as async_http:
        llm = get_judge_llm(settings, http_async_client=async_http)
        app = create_app(
            settings=settings,
            judge_fn=make_llm_judge(llm),
            qdrant_client=create_qdrant_client(":memory:"),
            embedder=_TestEmbedder(),
            openapi_output_path=tmp_path / "openapi.json",
        )
        headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}
        with TestClient(app) as client:
            created = client.post(
                "/v1/sessions",
                headers=headers,
                json={"session_id": "sess_both_down", "role_pack_path": str(PYTHON_DEV_PACK)},
            ).json()

            with client.websocket_connect(
                f"{created['ws_url']}?token={created['session_token']}"
            ) as ws:
                for _ in range(3):
                    ws.receive_json()
                ws.send_json(
                    {
                        "type": "answer.text",
                        "session_id": "sess_both_down",
                        "seq": 1,
                        "data": {"text": "Answer when both providers are down"},
                    }
                )
                err_ev = ws.receive_json()
                assert err_ev["type"] == "error"
                assert "Turn processing failed" in err_ev["data"]["message"]


def test_ws_dropped_mid_answer_recovers_cleanly_on_reconnect(tmp_path: Path) -> None:
    """Dropping WS mid-audio before VAD finishes does not advance turns; reconnect resumes."""
    settings = _make_settings(tmp_path, "drop_mid_answer.db")

    def vad_factory(cfg: Settings) -> SilenceDetector:
        return SilenceDetector(
            silence_seconds=cfg.vad_silence_seconds,
            speech_prob_fn=lambda chunk, _sr: 0.9 if float(np.abs(chunk).max()) > 0.05 else 0.05,
        )

    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        vad_factory=vad_factory,
        openapi_output_path=tmp_path / "openapi.json",
    )
    headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}
    with TestClient(app) as client:
        created = client.post(
            "/v1/sessions",
            headers=headers,
            json={"session_id": "sess_drop_mid", "role_pack_path": str(PYTHON_DEV_PACK)},
        ).json()
        token = created["session_token"]

        # Connect, read seq 1..3, send partial audio (no trailing silence), drop socket!
        with client.websocket_connect(f"{created['ws_url']}?token={token}") as ws:
            events = [ws.receive_json() for _ in range(3)]
            last_seq = events[-1]["seq"]
            partial_audio = np.full(3 * SILERO_WINDOW_SAMPLES, 9000, dtype=np.int16).tobytes()
            ws.send_bytes(partial_audio)

        status_mid = client.get("/v1/sessions/sess_drop_mid", headers=headers).json()
        assert status_mid["turns_completed"] == 0
        assert status_mid["pending_question"]["question_id"] == "py_fund_1"

        # Reconnect with last_seq -> zero missed events, complete turn 1 via text
        with client.websocket_connect(
            f"{created['ws_url']}?token={token}&last_seq={last_seq}"
        ) as ws2:
            ws2.send_json(
                {
                    "type": "answer.text",
                    "session_id": "sess_drop_mid",
                    "seq": 1,
                    "data": {"text": "Recovered full answer after dropped socket."},
                }
            )
            assert ws2.receive_json()["type"] == "state.changed"
            q2 = ws2.receive_json()
            assert q2["type"] == "question.text"
            assert q2["data"]["question_id"] == "py_conc_1"


def test_process_restart_mid_interview_resumes_from_sqlite(tmp_path: Path) -> None:
    """Closing the FastAPI app mid-interview and booting a fresh instance resumes seamlessly."""
    settings = _make_settings(tmp_path, "restart_shared.db")
    qdrant = create_qdrant_client(":memory:")
    embedder = _TestEmbedder()
    headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}

    # Process 1: create session and answer 2 questions via WS
    app1 = create_app(
        settings=settings,
        qdrant_client=qdrant,
        embedder=embedder,
        openapi_output_path=tmp_path / "openapi1.json",
    )
    with TestClient(app1) as client1:
        created = client1.post(
            "/v1/sessions",
            headers=headers,
            json={"session_id": "sess_restart", "role_pack_path": str(PYTHON_DEV_PACK)},
        ).json()
        token = created["session_token"]

        with client1.websocket_connect(f"{created['ws_url']}?token={token}") as ws:
            for _ in range(3):
                ws.receive_json()
            for idx in range(1, 3):
                ws.send_json(
                    {
                        "type": "answer.text",
                        "session_id": "sess_restart",
                        "seq": idx,
                        "data": {"text": f"Pre-restart answer {idx}"},
                    }
                )
                ws.receive_json()
                last_ev = ws.receive_json()
            last_seq = last_ev["seq"]
            assert last_ev["data"]["question_id"] == "py_ds_1"

    # Process 2: fresh app instance reading the same SQLite DB
    app2 = create_app(
        settings=settings,
        qdrant_client=qdrant,
        embedder=embedder,
        openapi_output_path=tmp_path / "openapi2.json",
    )
    with TestClient(app2) as client2:
        status_after = client2.get("/v1/sessions/sess_restart", headers=headers).json()
        assert status_after["turns_completed"] == 2
        assert status_after["pending_question"]["question_id"] == "py_ds_1"

        with client2.websocket_connect(
            f"{created['ws_url']}?token={token}&last_seq={last_seq}"
        ) as ws2:
            for idx in range(3, 6):
                ws2.send_json(
                    {
                        "type": "answer.text",
                        "session_id": "sess_restart",
                        "seq": idx,
                        "data": {"text": f"Post-restart answer {idx}"},
                    }
                )
                ws2.receive_json()
                final_ev = ws2.receive_json()
            assert final_ev["type"] == "session.completed"

        report = client2.get("/v1/sessions/sess_restart/report", headers=headers).json()
        assert len(report["turns"]) == 5
        assert report["overall_score"] == pytest.approx(4.0)
