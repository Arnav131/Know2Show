"""RAG ingestion for question CSVs, role knowledge docs, and session-scoped resumes."""

import csv
import json
import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from qdrant_client import QdrantClient
from qdrant_client.http import models

from app.rag.store import (
    QUESTIONS_COLLECTION,
    RESUME_COLLECTION,
    ROLE_KNOWLEDGE_COLLECTION,
    Embedder,
    ensure_collections,
    get_default_embedder,
)
from app.scoring.schemas import Question

_POINT_NAMESPACE = uuid.UUID("6f6f0520-0f7f-4a70-8d3a-4c8d1e7f9001")


def _parse_ideal_points(raw: str) -> list[str]:
    cleaned = raw.strip()
    if not cleaned:
        return []
    if cleaned.startswith("["):
        parsed = json.loads(cleaned)
        return [str(item).strip() for item in parsed if str(item).strip()]
    return [part.strip() for part in cleaned.split("|") if part.strip()]


def _parse_rubric(raw: str | None) -> dict[str, str]:
    if not raw or not raw.strip():
        return {}
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Question rubric CSV column must be a JSON object")
    return {str(k): str(v) for k, v in parsed.items()}


def _chunk_text(text: str, chunk_size: int = 500, overlap: int = 80) -> list[str]:
    cleaned = " ".join(text.split())
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    step = max(1, chunk_size - overlap)
    for start in range(0, len(cleaned), step):
        piece = cleaned[start : start + chunk_size].strip()
        if piece:
            chunks.append(piece)
        if start + chunk_size >= len(cleaned):
            break
    return chunks


def ingest_questions_csv(
    csv_path: str | Path,
    client: QdrantClient,
    embedder: Embedder | None = None,
) -> int:
    """Validate and upsert questions from a CSV file into the 'questions' collection."""
    file_path = Path(csv_path)
    if not file_path.is_file():
        raise FileNotFoundError(f"Questions CSV not found: {file_path}")

    active_embedder = embedder or get_default_embedder()
    ensure_collections(client, vector_size=active_embedder.dimension)

    questions: list[Question] = []
    with file_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            questions.append(
                Question(
                    id=row["id"],
                    competency=row["competency"],
                    difficulty=row["difficulty"],
                    text=row["text"],
                    ideal_points=_parse_ideal_points(row.get("ideal_points", "")),
                    rubric=_parse_rubric(row.get("rubric")),
                )
            )

    if not questions:
        return 0

    texts = [f"{q.competency} ({q.difficulty}): {q.text}" for q in questions]
    vectors = active_embedder.embed_texts(texts)

    points = [
        models.PointStruct(
            id=str(uuid.uuid5(_POINT_NAMESPACE, f"question:{q.id}")),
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
    client.upsert(collection_name=QUESTIONS_COLLECTION, points=points, wait=True)
    return len(points)


def ingest_role_knowledge(
    documents: Sequence[str | dict[str, Any]],
    client: QdrantClient,
    embedder: Embedder | None = None,
    *,
    role: str = "",
) -> int:
    """Embed and upsert role knowledge snippets into the 'role_knowledge' collection."""
    if not documents:
        return 0

    active_embedder = embedder or get_default_embedder()
    ensure_collections(client, vector_size=active_embedder.dimension)

    records: list[dict[str, str]] = []
    for idx, doc in enumerate(documents):
        if isinstance(doc, str):
            doc_role = role
            source = f"doc_{idx}"
            raw_text = doc
        else:
            doc_role = str(doc.get("role", role))
            source = str(doc.get("source", f"doc_{idx}"))
            raw_text = str(doc.get("text", ""))
        for chunk_idx, chunk in enumerate(_chunk_text(raw_text)):
            records.append(
                {
                    "role": doc_role,
                    "source": source,
                    "chunk_id": f"{source}:{chunk_idx}",
                    "text": chunk,
                }
            )

    if not records:
        return 0

    vectors = active_embedder.embed_texts([r["text"] for r in records])
    points = [
        models.PointStruct(
            id=str(uuid.uuid5(_POINT_NAMESPACE, f"role:{r['role']}:{r['chunk_id']}")),
            vector=vec,
            payload=r,
        )
        for r, vec in zip(records, vectors, strict=True)
    ]
    client.upsert(collection_name=ROLE_KNOWLEDGE_COLLECTION, points=points, wait=True)
    return len(points)


def ingest_resume(
    session_id: str,
    resume_text: str,
    client: QdrantClient,
    embedder: Embedder | None = None,
) -> int:
    """Chunk and upsert candidate resume text tagged with a mandatory session_id."""
    cleaned_session = session_id.strip()
    if not cleaned_session:
        raise ValueError("session_id must not be empty when ingesting a resume")

    chunks = _chunk_text(resume_text)
    if not chunks:
        return 0

    active_embedder = embedder or get_default_embedder()
    ensure_collections(client, vector_size=active_embedder.dimension)

    vectors = active_embedder.embed_texts(chunks)
    points = [
        models.PointStruct(
            id=str(uuid.uuid5(_POINT_NAMESPACE, f"resume:{cleaned_session}:{idx}")),
            vector=vec,
            payload={
                "session_id": cleaned_session,
                "chunk_index": idx,
                "text": chunk,
            },
        )
        for idx, (chunk, vec) in enumerate(zip(chunks, vectors, strict=True))
    ]
    client.upsert(collection_name=RESUME_COLLECTION, points=points, wait=True)
    return len(points)


def delete_session_vectors(session_id: str, client: QdrantClient) -> None:
    """Delete all resume vectors belonging to the given session_id."""
    cleaned_session = session_id.strip()
    if not cleaned_session:
        raise ValueError("session_id must not be empty")

    existing = {col.name for col in client.get_collections().collections}
    if RESUME_COLLECTION not in existing:
        return

    client.delete(
        collection_name=RESUME_COLLECTION,
        points_selector=models.FilterSelector(
            filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="session_id",
                        match=models.MatchValue(value=cleaned_session),
                    )
                ]
            )
        ),
        wait=True,
    )
