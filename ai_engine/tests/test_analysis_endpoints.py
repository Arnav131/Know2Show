"""Tests for /v1/analyze/resume, /v1/analyze/jd, and /v1/interview-plan/generate."""

import base64
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.main import create_app
from app.config import Settings
from app.rag.store import create_qdrant_client


class _NoopEmbedder:
    dimension = 16

    def embed_texts(self, texts):
        return [[0.0] * self.dimension for _ in texts]


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        sqlite_db_path=str(tmp_path / "analysis_test.db"),
        engine_api_key=SecretStr("backend-secret-key"),
        session_token_secret=SecretStr("ws-jwt-secret-key"),
        webhook_secret=SecretStr("webhook-hmac-secret"),
    )


def test_analysis_and_plan_endpoints(tmp_path: Path, monkeypatch) -> None:
    app = create_app(
        settings=_make_settings(tmp_path),
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_NoopEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )

    async def _fake_json_llm(self, system_prompt: str, user_prompt: str) -> dict:
        if "resume" in system_prompt.lower():
            return {
                "candidateName": "Alex Rivera",
                "headline": "Senior Backend Engineer",
                "bio": "Built distributed Python services.",
                "totalYearsExp": 6,
                "seniorityLevel": "SENIOR",
                "skills": [{"category": "Backend", "items": ["Python", "FastAPI"]}],
                "technologies": ["Python", "FastAPI", "PostgreSQL"],
                "experience": [],
                "projects": [],
                "education": [],
            }
        if "job description" in system_prompt.lower():
            return {
                "roleTitle": "Staff Python Engineer",
                "seniorityLevel": "SENIOR",
                "companyType": "PRODUCT",
                "requiredSkills": [
                    {"category": "Core", "items": ["Python", "Distributed Systems"]}
                ],
                "requiredTechnologies": ["Python", "PostgreSQL"],
                "responsibilities": ["Design scalable APIs"],
                "roleExpectations": {
                    "domainKnowledge": ["Microservices"],
                    "softSkills": ["Mentoring"],
                    "minimumExperienceYears": 5,
                },
                "keyFocusAreas": ["System Design"],
            }
        return {
            "title": "Staff Python Blueprint",
            "difficulty": "HARD",
            "summary": "Focused on Python and distributed systems.",
            "questions": [
                {
                    "id": "q_1",
                    "order": 1,
                    "category": "TECHNICAL",
                    "difficulty": "HARD",
                    "focusTopic": "FastAPI",
                    "questionText": "How do you prevent event-loop blocking in FastAPI?",
                    "contextRationale": "Matches resume stack.",
                    "hint": "Discuss async vs threadpool offloading.",
                    "evaluationRubric": {
                        "expectedConcepts": ["async/await", "run_in_threadpool"],
                        "redFlags": ["blocking sleep in async def"],
                        "idealAnswerSummary": "Keep async handlers non-blocking.",
                    },
                }
            ],
        }

    monkeypatch.setattr("app.api.service.EngineRuntime._invoke_json_llm", _fake_json_llm)

    headers = {"X-API-Key": "backend-secret-key"}
    with TestClient(app) as client:
        # Unauthenticated rejected
        assert client.post("/v1/analyze/resume", json={"raw_text": "hello"}).status_code == 401

        # Resume text analysis
        res = client.post(
            "/v1/analyze/resume",
            headers=headers,
            json={"raw_text": "Alex Rivera - Senior Backend Engineer with 6 years Python."},
        )
        assert res.status_code == 200
        assert res.json()["candidateName"] == "Alex Rivera"

        # JD image upload rejected cleanly with 422
        img_res = client.post(
            "/v1/analyze/jd",
            headers=headers,
            json={
                "file_base64": base64.b64encode(b"fake-png").decode("ascii"),
                "mime_type": "image/png",
            },
        )
        assert img_res.status_code == 422
        assert "Image uploads" in img_res.json()["detail"]

        # JD text analysis
        jd_res = client.post(
            "/v1/analyze/jd",
            headers=headers,
            json={"raw_text": "Looking for a Staff Python Engineer with PostgreSQL."},
        )
        assert jd_res.status_code == 200
        assert jd_res.json()["roleTitle"] == "Staff Python Engineer"

        # Interview plan generation
        plan_res = client.post(
            "/v1/interview-plan/generate",
            headers=headers,
            json={
                "candidate_profile": {"seniorityLevel": "SENIOR"},
                "target_role": {"roleTitle": "Staff Python Engineer", "difficulty": "HARD"},
            },
        )
        assert plan_res.status_code == 200
        assert plan_res.json()["questions"][0]["id"] == "q_1"


def test_deterministic_fallbacks_when_llm_rate_limited(tmp_path: Path, monkeypatch) -> None:
    app = create_app(
        settings=_make_settings(tmp_path),
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_NoopEmbedder(),
        openapi_output_path=tmp_path / "openapi.json",
    )

    async def _failing_llm(self, system_prompt: str, user_prompt: str) -> dict:
        raise RuntimeError("429 RateLimitError")

    monkeypatch.setattr("app.api.service.EngineRuntime._invoke_json_llm", _failing_llm)

    headers = {"X-API-Key": "backend-secret-key"}
    with TestClient(app) as client:
        res = client.post(
            "/v1/analyze/resume",
            headers=headers,
            json={
                "raw_text": (
                    "Jane Doe\nSenior Backend Engineer\n"
                    "6 years Python, FastAPI, PostgreSQL, Docker."
                )
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["candidateName"] == "Jane Doe"
        assert "Python" in body["technologies"]
        assert body["totalYearsExp"] == 6

        jd_res = client.post(
            "/v1/analyze/jd",
            headers=headers,
            json={
                "raw_text": (
                    "Staff Platform Engineer\n"
                    "Must know TypeScript, React, Redis, Kubernetes."
                )
            },
        )
        assert jd_res.status_code == 200
        assert "Kubernetes" in jd_res.json()["requiredTechnologies"]

        plan_res = client.post(
            "/v1/interview-plan/generate",
            headers=headers,
            json={
                "candidate_profile": {"seniorityLevel": "SENIOR"},
                "target_role": {
                    "roleTitle": "Staff Platform Engineer",
                    "difficulty": "HARD",
                    "focusTopics": ["Kubernetes"],
                },
            },
        )
        assert plan_res.status_code == 200
        assert len(plan_res.json()["questions"]) == 6
