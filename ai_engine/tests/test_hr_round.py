"""Tests proving hr_round.yaml completes a full behavioral round with zero code changes."""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.main import create_app
from app.config import Settings
from app.rag.store import create_qdrant_client
from app.scoring.role_pack import load_role_pack

HR_ROUND_PACK = Path(__file__).resolve().parent.parent / "role_packs" / "hr_round.yaml"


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


def test_hr_round_pack_runs_complete_interview_without_code_changes(tmp_path: Path) -> None:
    pack = load_role_pack(HR_ROUND_PACK)
    assert set(pack.rubric.keys()) == {"situation", "action", "result"}
    assert len(pack.questions) == 4

    settings = Settings(
        _env_file=None,
        sqlite_db_path=str(tmp_path / "hr_round.db"),
        engine_api_key=SecretStr("hr-test-backend-api-key-1234567890"),
        session_token_secret=SecretStr("hr-test-session-token-secret-12345"),
        webhook_secret=SecretStr("hr-test-webhook-hmac-secret-123456"),
    )
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )

    headers = {"X-API-Key": settings.engine_api_key.get_secret_value()}
    with TestClient(app) as client:
        created = client.post(
            "/v1/sessions",
            headers=headers,
            json={"session_id": "sess_hr_1", "role_pack_path": str(HR_ROUND_PACK)},
        )
        assert created.status_code == 201
        token = created.json()["session_token"]

        star_answers = [
            "Situation: stakeholder asked why migration took time. "
            "Action: drew cost diagram. Result: saved 2 weeks.",
            "Situation: staging DB failed. Action: added pooling and alerts. "
            "Result: cut errors by 90%.",
            "Situation: ORM vs SQL debate. Action: benchmarked both. "
            "Result: team aligned cleanly.",
            "Situation: scope changed late. Action: reprioritized core tasks. "
            "Result: shipped on time.",
        ]

        with client.websocket_connect(
            f"/v1/sessions/sess_hr_1/stream?token={token}"
        ) as ws:
            # Drain initial session.ready, state.changed, first question.text
            for _ in range(3):
                ws.receive_json()

            for idx, answer in enumerate(star_answers, start=1):
                ws.send_json(
                    {
                        "type": "answer.text",
                        "session_id": "sess_hr_1",
                        "seq": idx,
                        "data": {"text": answer},
                    }
                )
                ev_state = ws.receive_json()
                ev_next = ws.receive_json()
                assert ev_state["type"] == "state.changed"
                if idx < len(star_answers):
                    assert ev_next["type"] == "question.text"
                else:
                    assert ev_next["type"] == "session.completed"

        rep_resp = client.get("/v1/sessions/sess_hr_1/report", headers=headers)
        assert rep_resp.status_code == 200
        report = rep_resp.json()
        assert report["role_name"] == "hr_behavioral_round"
        assert report["overall_score"] == pytest.approx(4.0)
        assert len(report["turns"]) == 4
