"""Tests for RAG ingestion, Qdrant collection filtering, and session vector deletion."""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import pytest

from app.rag.ingest import (
    delete_session_vectors,
    ingest_questions_csv,
    ingest_resume,
    ingest_role_knowledge,
)
from app.rag.retriever import (
    get_question,
    get_resume_context,
    get_role_context,
    search_questions,
)
from app.rag.store import RESUME_COLLECTION, create_qdrant_client


class DeterministicTestEmbedder:
    """Fast deterministic 16-d embedder using keyword-bucket hashing for unit tests."""

    dimension = 16

    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for text in texts:
            vec = [0.0] * self.dimension
            for token in text.lower().split():
                digest = hashlib.md5(token.encode("utf-8"), usedforsecurity=False).digest()
                bucket = digest[0] % self.dimension
                vec[bucket] += 1.0
            norm = sum(v * v for v in vec) ** 0.5 or 1.0
            vectors.append([v / norm for v in vec])
        return vectors


def _write_sample_csv(path: Path) -> None:
    content = (
        "id,competency,difficulty,text,ideal_points,rubric\n"
        'q1,python_fundamentals,easy,"What is a Python list vs tuple?",'
        '"lists are mutable|tuples are immutable","{""correctness"": ""mutability""}"\n'
        'q2,python_fundamentals,hard,"How does Python MRO work with multiple inheritance?",'
        '"C3 linearization|super() chain","{}"\n'
        'q3,concurrency,medium,"When should you use asyncio vs multiprocessing?",'
        '"asyncio for I/O|multiprocessing for CPU","{}"\n'
    )
    path.write_text(content, encoding="utf-8")


def test_ingest_and_retrieve_questions_and_role_knowledge(tmp_path: Path) -> None:
    csv_file = tmp_path / "questions.csv"
    _write_sample_csv(csv_file)

    client = create_qdrant_client(":memory:")
    embedder = DeterministicTestEmbedder()

    count_q = ingest_questions_csv(csv_file, client, embedder)
    assert count_q == 3

    easy_q = get_question("python_fundamentals", "easy", client=client, embedder=embedder)
    assert easy_q is not None
    assert easy_q.id == "q1"

    hard_q = get_question("python_fundamentals", "hard", client=client, embedder=embedder)
    assert hard_q is not None
    assert hard_q.id == "q2"

    remaining = search_questions(
        "python_fundamentals",
        exclude_ids={"q1"},
        client=client,
        embedder=embedder,
    )
    assert [q.id for q in remaining] == ["q2"]

    count_role = ingest_role_knowledge(
        [
            {
                "role": "python_developer",
                "source": "jd",
                "text": "Asyncio FastAPI services with Pydantic validation.",
            },
            {
                "role": "hr_round",
                "source": "guide",
                "text": "Evaluate STAR behavioral examples.",
            },
        ],
        client,
        embedder,
    )
    assert count_role == 2

    role_ctx = get_role_context(
        "FastAPI asyncio",
        client=client,
        embedder=embedder,
        role="python_developer",
    )
    assert len(role_ctx) == 1
    assert "FastAPI" in role_ctx[0]


def test_resume_session_isolation_and_deletion() -> None:
    client = create_qdrant_client(":memory:")
    embedder = DeterministicTestEmbedder()

    ingest_resume(
        "sess_alpha",
        "Built distributed asyncio data pipelines in Python and Qdrant.",
        client,
        embedder,
    )
    ingest_resume(
        "sess_beta",
        "Designed embedded C firmware for robotics controllers.",
        client,
        embedder,
    )

    alpha_hits = get_resume_context(
        "sess_alpha", "robotics firmware", client=client, embedder=embedder
    )
    assert len(alpha_hits) == 1
    assert "Python" in alpha_hits[0]
    assert "firmware" not in alpha_hits[0]

    with pytest.raises(ValueError):
        get_resume_context("   ", "Python", client=client, embedder=embedder)

    delete_session_vectors("sess_alpha", client)

    after_delete_alpha = get_resume_context(
        "sess_alpha", "Python", client=client, embedder=embedder
    )
    assert after_delete_alpha == []

    # Beta's vectors must remain untouched
    beta_hits = get_resume_context("sess_beta", "firmware", client=client, embedder=embedder)
    assert len(beta_hits) == 1
    assert client.count(collection_name=RESUME_COLLECTION, exact=True).count == 1


def test_create_qdrant_client_forwards_api_key_for_cloud_url(monkeypatch) -> None:
    captured: dict[str, object] = {}

    class _FakeClient:
        def __init__(self, **kwargs):
            captured.update(kwargs)

    monkeypatch.setattr("app.rag.store.QdrantClient", _FakeClient)
    create_qdrant_client("https://example.qdrant.io:6333", api_key="qdrant-secret")
    assert captured == {"url": "https://example.qdrant.io:6333", "api_key": "qdrant-secret"}
