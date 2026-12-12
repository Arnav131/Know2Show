"""Tests for WS /v1/sessions/{id}/stream auth, seq ordering, reconnect replay, and privacy."""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from starlette.websockets import WebSocketDisconnect

from app.api.auth import create_session_token
from app.api.main import create_app
from app.config import Settings
from app.rag.store import create_qdrant_client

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
        sqlite_db_path=str(tmp_path / "ws_test.db"),
        engine_api_key=SecretStr("backend-secret-key"),
        session_token_secret=SecretStr("ws-jwt-secret-key"),
        webhook_secret=SecretStr("webhook-hmac-secret"),
        session_token_ttl_seconds=600,
    )


def test_ws_rejects_expired_and_wrong_session_tokens(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )
    with TestClient(app) as client:
        resp = client.post(
            "/v1/sessions",
            headers={"X-API-Key": "backend-secret-key"},
            json={"session_id": "sess_ws_1", "role_pack_path": str(PYTHON_DEV_PACK)},
        )
        assert resp.status_code == 201

        wrong_session_tok, _ = create_session_token("other_session", settings)
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(
                f"/v1/sessions/sess_ws_1/stream?token={wrong_session_tok}"
            ):
                pass

        expired_tok, _ = create_session_token("sess_ws_1", settings, ttl_seconds=-5)
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(f"/v1/sessions/sess_ws_1/stream?token={expired_tok}"):
                pass


def test_ws_replay_on_reconnect_and_never_sends_scores(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )
    with TestClient(app) as client:
        resp = client.post(
            "/v1/sessions",
            headers={"X-API-Key": "backend-secret-key"},
            json={"session_id": "sess_ws_replay", "role_pack_path": str(PYTHON_DEV_PACK)},
        )
        token = resp.json()["session_token"]

        # First connection receives seq 1 (session.ready), seq 2 (state.changed), seq 3 (question)
        with client.websocket_connect(f"/v1/sessions/sess_ws_replay/stream?token={token}") as ws:
            ev1 = ws.receive_json()
            ev2 = ws.receive_json()
            ev3 = ws.receive_json()
            assert [ev1["seq"], ev2["seq"], ev3["seq"]] == [1, 2, 3]
            assert [ev1["type"], ev2["type"], ev3["type"]] == [
                "session.ready",
                "state.changed",
                "question.text",
            ]

            # Send 1st answer, then immediately disconnect before reading remaining turns
            ws.send_json(
                {
                    "type": "answer.text",
                    "session_id": "sess_ws_replay",
                    "seq": 1,
                    "data": {"text": "First synthetic answer"},
                }
            )
            ev4 = ws.receive_json()
            ev5 = ws.receive_json()
            assert [ev4["seq"], ev5["seq"]] == [4, 5]
            assert ev5["type"] == "question.text"

        # Reconnect with last_seq=2 -> must resend seq 3, 4, 5 only!
        with client.websocket_connect(
            f"/v1/sessions/sess_ws_replay/stream?token={token}&last_seq=2"
        ) as ws2:
            replayed = [ws2.receive_json() for _ in range(3)]
            assert [e["seq"] for e in replayed] == [3, 4, 5]

            # Finish remaining 4 questions
            for idx in range(4):
                ws2.send_json(
                    {
                        "type": "answer.text",
                        "session_id": "sess_ws_replay",
                        "seq": idx + 2,
                        "data": {"text": f"Remaining synthetic answer {idx + 2}"},
                    }
                )
                out1 = ws2.receive_json()
                out2 = ws2.receive_json()
                for ev in (out1, out2):
                    assert "scores" not in ev["data"]
                    assert "overall_score" not in ev["data"]
                    assert "weighted_score" not in ev["data"]

            assert out2["type"] == "session.completed"


async def test_handle_voice_turn_reraises_disconnect_without_error_event(tmp_path: Path) -> None:
    from types import SimpleNamespace

    from app.api.storage import SessionStore
    from app.api.ws import _handle_voice_turn
    from app.voice.stt import TranscriptResult

    store = await SessionStore.open(tmp_path / "ws_disc.db")
    await store.create_session(session_id="sess_disc", role_name="test")

    class _DisconnectedWS:
        async def send_text(self, _text: str) -> None:
            raise WebSocketDisconnect()

    async def _fake_get_hints(_session_id: str) -> list[str]:
        return []

    async def _fake_stt(_pcm: bytes, _hints: list[str]) -> TranscriptResult:
        return TranscriptResult(text="sample transcript", provider="faster-whisper", words=[])

    async def _fail_submit(_session_id: str, _text: str):
        raise AssertionError("submit_turn should not run after disconnect")

    runtime = SimpleNamespace(
        store=store,
        settings=SimpleNamespace(audio_storage_dir=str(tmp_path / "audio")),
        get_voice_hints=_fake_get_hints,
        stt_fn=_fake_stt,
        submit_turn=_fail_submit,
    )

    try:
        with pytest.raises(WebSocketDisconnect):
            await _handle_voice_turn(
                websocket=_DisconnectedWS(),
                runtime=runtime,
                session_id="sess_disc",
                consent_store_audio=False,
                audio_pcm=b"\x01\x00" * 100,
                vad_elapsed_ms=10.0,
                end_reason="silence",
            )

        events = await store.get_ws_events_after("sess_disc", 0)
        assert [e.type for e in events] == ["transcript.final"]
    finally:
        await store.close()
