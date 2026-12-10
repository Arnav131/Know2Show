"""Retrieval functions for questions, role knowledge, and session-isolated resumes."""

from qdrant_client import QdrantClient
from qdrant_client.http import models

from app.rag.store import (
    QUESTIONS_COLLECTION,
    RESUME_COLLECTION,
    ROLE_KNOWLEDGE_COLLECTION,
    Embedder,
    get_default_embedder,
)
from app.scoring.schemas import Difficulty, Question


def _payload_to_question(payload: dict) -> Question:
    return Question(
        id=payload["question_id"],
        competency=payload["competency"],
        difficulty=payload["difficulty"],
        text=payload["text"],
        ideal_points=list(payload["ideal_points"]),
        rubric=dict(payload.get("rubric") or {}),
    )


def search_questions(
    competency: str,
    difficulty: Difficulty | None = None,
    *,
    query: str = "",
    limit: int = 3,
    exclude_ids: set[str] | None = None,
    client: QdrantClient,
    embedder: Embedder | None = None,
) -> list[Question]:
    """Search the 'questions' collection filtered by competency and optional difficulty."""
    active_embedder = embedder or get_default_embedder()
    search_text = query.strip() or f"{competency} {difficulty or ''}".strip()
    vector = active_embedder.embed_texts([search_text])[0]

    conditions = [
        models.FieldCondition(key="competency", match=models.MatchValue(value=competency))
    ]
    if difficulty is not None:
        conditions.append(
            models.FieldCondition(key="difficulty", match=models.MatchValue(value=difficulty))
        )

    response = client.query_points(
        collection_name=QUESTIONS_COLLECTION,
        query=vector,
        query_filter=models.Filter(must=conditions),
        limit=max(limit, limit + len(exclude_ids or ())),
        with_payload=True,
    )

    excluded = exclude_ids or set()
    results: list[Question] = []
    for point in response.points:
        payload = point.payload or {}
        if payload.get("question_id") in excluded:
            continue
        results.append(_payload_to_question(payload))
        if len(results) >= limit:
            break
    return results


def get_question(
    competency: str,
    difficulty: Difficulty | None = None,
    *,
    client: QdrantClient,
    embedder: Embedder | None = None,
    exclude_ids: set[str] | None = None,
) -> Question | None:
    """Return a single matching Question for the given competency and difficulty."""
    matches = search_questions(
        competency=competency,
        difficulty=difficulty,
        limit=1,
        exclude_ids=exclude_ids,
        client=client,
        embedder=embedder,
    )
    return matches[0] if matches else None


def get_role_context(
    query: str,
    *,
    client: QdrantClient,
    embedder: Embedder | None = None,
    role: str | None = None,
    limit: int = 3,
) -> list[str]:
    """Retrieve relevant role knowledge snippets for follow-up question generation."""
    cleaned_query = query.strip()
    if not cleaned_query:
        return []

    active_embedder = embedder or get_default_embedder()
    vector = active_embedder.embed_texts([cleaned_query])[0]

    query_filter = None
    if role:
        query_filter = models.Filter(
            must=[models.FieldCondition(key="role", match=models.MatchValue(value=role))]
        )

    response = client.query_points(
        collection_name=ROLE_KNOWLEDGE_COLLECTION,
        query=vector,
        query_filter=query_filter,
        limit=limit,
        with_payload=True,
    )
    return [
        str(point.payload["text"])
        for point in response.points
        if point.payload and point.payload.get("text")
    ]


def get_resume_context(
    session_id: str,
    query: str,
    *,
    client: QdrantClient,
    embedder: Embedder | None = None,
    limit: int = 3,
) -> list[str]:
    """Retrieve resume snippets strictly scoped to a single session_id."""
    cleaned_session = session_id.strip()
    if not cleaned_session:
        raise ValueError("session_id is required for resume retrieval")

    cleaned_query = query.strip()
    if not cleaned_query:
        return []

    active_embedder = embedder or get_default_embedder()
    vector = active_embedder.embed_texts([cleaned_query])[0]

    response = client.query_points(
        collection_name=RESUME_COLLECTION,
        query=vector,
        query_filter=models.Filter(
            must=[
                models.FieldCondition(
                    key="session_id",
                    match=models.MatchValue(value=cleaned_session),
                )
            ]
        ),
        limit=limit,
        with_payload=True,
    )
    return [
        str(point.payload["text"])
        for point in response.points
        if point.payload and point.payload.get("text")
    ]
