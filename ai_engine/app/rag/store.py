"""Qdrant client helpers and local bge-small-en-v1.5 embedding provider."""

from collections.abc import Sequence
from functools import lru_cache
from typing import Protocol

from fastembed import TextEmbedding
from qdrant_client import QdrantClient
from qdrant_client.http import models

from app.config import get_settings

QUESTIONS_COLLECTION = "questions"
ROLE_KNOWLEDGE_COLLECTION = "role_knowledge"
RESUME_COLLECTION = "resume"
DEFAULT_EMBEDDING_DIM = 384


class Embedder(Protocol):
    """Protocol for text embedding providers."""

    dimension: int

    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        """Embed a sequence of strings into fixed-length float vectors."""


class FastEmbedder:
    """Lazy-cached local FastEmbed wrapper (default: BAAI/bge-small-en-v1.5)."""

    def __init__(self, model_name: str | None = None) -> None:
        self.model_name = model_name or get_settings().embedding_model
        self.dimension = DEFAULT_EMBEDDING_DIM
        self._model: TextEmbedding | None = None

    def _get_model(self) -> TextEmbedding:
        if self._model is None:
            self._model = TextEmbedding(model_name=self.model_name)
        return self._model

    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        vectors = list(self._get_model().embed(list(texts)))
        return [vec.tolist() if hasattr(vec, "tolist") else list(vec) for vec in vectors]


@lru_cache(maxsize=2)
def get_default_embedder(model_name: str | None = None) -> FastEmbedder:
    """Return a cached FastEmbedder instance so model weights load once."""
    return FastEmbedder(model_name=model_name)


def create_qdrant_client(
    location: str | None = None,
    api_key: str | None = None,
) -> QdrantClient:
    """Create a QdrantClient from ':memory:', a local path, or an HTTP(S)/Qdrant Cloud URL."""
    settings = get_settings()
    target = location or settings.qdrant_url
    if target == ":memory:":
        return QdrantClient(":memory:")
    if target.startswith("http://") or target.startswith("https://"):
        resolved_key = (
            api_key if api_key is not None else settings.qdrant_api_key.get_secret_value()
        ).strip()
        return QdrantClient(url=target, api_key=resolved_key or None)
    return QdrantClient(path=target)


def ensure_collections(
    client: QdrantClient,
    vector_size: int = DEFAULT_EMBEDDING_DIM,
) -> None:
    """Idempotently create the three Qdrant collections used by the engine."""
    existing = {col.name for col in client.get_collections().collections}
    for name in (QUESTIONS_COLLECTION, ROLE_KNOWLEDGE_COLLECTION, RESUME_COLLECTION):
        if name not in existing:
            client.create_collection(
                collection_name=name,
                vectors_config=models.VectorParams(
                    size=vector_size,
                    distance=models.Distance.COSINE,
                ),
            )
