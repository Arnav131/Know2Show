"""Tests for /v1 REST endpoints, auth isolation, webhook signing, and session deletion."""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from starlette.websockets import WebSocketDisconnect

from app.api.auth import create_session_token
from app.api.main import create_app
from app.api.webhook import verify_webhook_signature
from app.config import Settings
from app.rag.retriever import get_resume_context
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
        sqlite_db_path=str(tmp_path / "api_test.db"),
        engine_api_key=SecretStr("backend-secret-key"),
        session_token_secret=SecretStr("ws-jwt-secret-key"),
        webhook_secret=SecretStr("webhook-hmac-secret"),
        session_token_ttl_seconds=600,
    )


def test_openapi_exported_and_auth_enforced_on_all_routes(tmp_path: Path) -> None:
    openapi_file = tmp_path / "openapi.json"
    app = create_app(
        settings=_make_settings(tmp_path),
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=openapi_file,
    )
    with TestClient(app) as client:
        assert openapi_file.is_file()
        assert "/v1/sessions" in openapi_file.read_text(encoding="utf-8")

        routes = [
            ("POST", "/v1/knowledge", {"questions": [], "role_documents": []}),
            ("POST", "/v1/sessions", {"role_pack_path": str(PYTHON_DEV_PACK)}),
            ("GET", "/v1/sessions/sess_1", None),
            ("GET", "/v1/sessions/sess_1/report", None),
            ("POST", "/v1/sessions/sess_1/turns", {"text": "hello"}),
            ("DELETE", "/v1/sessions/sess_1", None),
        ]
        for method, path, body in routes:
            # Missing key
            resp_missing = client.request(method, path, json=body)
            assert resp_missing.status_code == 401
            # Wrong key
            resp_wrong = client.request(
                method, path, json=body, headers={"X-API-Key": "wrong-key"}
            )
            assert resp_wrong.status_code == 401


def test_candidate_token_cannot_access_report_route(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )
    with TestClient(app) as client:
        created = client.post(
            "/v1/sessions",
            headers={"X-API-Key": "backend-secret-key"},
            json={"role_pack_path": str(PYTHON_DEV_PACK)},
        )
        assert created.status_code == 201
        data = created.json()
        sid = data["session_id"]
        cand_token = data["session_token"]

        # Attempt using candidate token as X-API-Key or Bearer on /report or /token -> 401
        r1 = client.get(f"/v1/sessions/{sid}/report", headers={"X-API-Key": cand_token})
        r2 = client.get(
            f"/v1/sessions/{sid}/report",
            headers={"Authorization": f"Bearer {cand_token}"},
        )
        r3 = client.post(f"/v1/sessions/{sid}/token", headers={"X-API-Key": cand_token})
        assert r1.status_code == 401
        assert r2.status_code == 401
        assert r3.status_code == 401

        # Backend API key can refresh a valid short-lived WS token
        refreshed = client.post(
            f"/v1/sessions/{sid}/token",
            headers={"X-API-Key": "backend-secret-key"},
        )
        assert refreshed.status_code == 200
        assert refreshed.json()["session_id"] == sid
        assert refreshed.json()["session_token"]


async def test_full_rest_interview_webhook_and_complete_deletion(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    qdrant = create_qdrant_client(":memory:")
    embedder = _TestEmbedder()
    captured_webhooks: list[tuple[bytes, dict[str, str]]] = []

    def webhook_handler(request: httpx.Request) -> httpx.Response:
        captured_webhooks.append((request.content, dict(request.headers)))
        return httpx.Response(200, json={"ok": True})

    async with httpx.AsyncClient(transport=httpx.MockTransport(webhook_handler)) as wh_client:
        app = create_app(
            settings=settings,
            qdrant_client=qdrant,
            embedder=embedder,
            webhook_http_client=wh_client,
            openapi_output_path=tmp_path / "openapi.json",
        )
        with TestClient(app) as client:
            headers = {"X-API-Key": "backend-secret-key"}

            # Ingest knowledge
            k_resp = client.post(
                "/v1/knowledge",
                headers=headers,
                json={
                    "role_documents": [
                        {"role": "python_developer", "source": "jd", "text": "FastAPI async"}
                    ]
                },
            )
            assert k_resp.status_code == 200
            assert k_resp.json()["role_documents_ingested"] == 1

            # Create session with resume + webhook
            s_resp = client.post(
                "/v1/sessions",
                headers=headers,
                json={
                    "session_id": "sess_rest_1",
                    "role_pack_path": str(PYTHON_DEV_PACK),
                    "resume_text": "Built Python microservices and Qdrant vector pipelines.",
                    "webhook_url": "https://backend.test/hooks/interview",
                },
            )
            assert s_resp.status_code == 201
            assert get_resume_context("sess_rest_1", "Python", client=qdrant, embedder=embedder)

            # Submit all 5 turns via REST
            for idx in range(5):
                t_resp = client.post(
                    "/v1/sessions/sess_rest_1/turns",
                    headers=headers,
                    json={"text": f"Synthetic answer number {idx + 1}"},
                )
                assert t_resp.status_code == 200
                if idx < 4:
                    assert t_resp.json()["completed"] is False
                else:
                    assert t_resp.json()["completed"] is True

            # Report accessible with backend API key
            rep_resp = client.get("/v1/sessions/sess_rest_1/report", headers=headers)
            assert rep_resp.status_code == 200
            assert rep_resp.json()["overall_score"] == pytest.approx(4.0)

            # Webhook fired with valid HMAC signature
            assert len(captured_webhooks) == 1
            raw_body, wh_headers = captured_webhooks[0]
            sig = wh_headers["x-interview-signature"]
            assert verify_webhook_signature(raw_body, sig, "webhook-hmac-secret")

            # DELETE must wipe checkpoints, transcripts, events, and Qdrant vectors
            del_resp = client.delete("/v1/sessions/sess_rest_1", headers=headers)
            assert del_resp.status_code == 200
            assert del_resp.json()["deleted"] is True

            assert client.get("/v1/sessions/sess_rest_1", headers=headers).status_code == 404
            remaining_vectors = get_resume_context(
                "sess_rest_1", "Python", client=qdrant, embedder=embedder
            )
            assert remaining_vectors == []

            # Verify transcripts & ws_events rows are gone from SQLite
            store = app.state.engine.store
            assert await store.get_ws_events_after("sess_rest_1", 0) == []
            cur = await store._conn.execute(
                "SELECT COUNT(*) FROM transcripts WHERE session_id = ?",
                ("sess_rest_1",),
            )
            row = await cur.fetchone()
            assert row[0] == 0

            # Verify LangGraph checkpoint erased
            snap = await app.state.engine.graph.aget_state(
                {"configurable": {"thread_id": "sess_rest_1"}}
            )
            assert not snap.values


def test_expired_session_token_rejected(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    expired_token, _ = create_session_token("sess_exp", settings, ttl_seconds=-10)
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )
    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(
                f"/v1/sessions/sess_exp/stream?token={expired_token}"
            ):
                pass
