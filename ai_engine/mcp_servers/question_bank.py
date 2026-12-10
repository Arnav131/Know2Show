"""FastMCP server exposing typed question bank retrieval tools."""

import argparse
from collections.abc import Callable

from fastmcp import FastMCP
from pydantic import BaseModel, Field
from qdrant_client import QdrantClient

from app.rag.retriever import get_question as rag_get_question
from app.rag.retriever import search_questions as rag_search_questions
from app.rag.store import Embedder, create_qdrant_client, get_default_embedder
from app.scoring.schemas import Difficulty, Question


class QuestionSearchResult(BaseModel):
    """Typed response returned by search_questions."""

    questions: list[Question] = Field(default_factory=list)


class QuestionLookupResult(BaseModel):
    """Typed response returned by get_question."""

    question: Question | None = None


def create_question_bank_server(
    *,
    client_factory: Callable[[], QdrantClient] | None = None,
    embedder_factory: Callable[[], Embedder] | None = None,
) -> FastMCP:
    """Create a FastMCP question_bank server backed by Qdrant."""
    mcp = FastMCP("question_bank")
    get_client = client_factory or create_qdrant_client
    get_embedder = embedder_factory or get_default_embedder

    @mcp.tool()
    def search_questions(
        competency: str,
        difficulty: Difficulty | None = None,
        query: str = "",
        limit: int = 3,
        exclude_ids: list[str] | None = None,
    ) -> QuestionSearchResult:
        """Search interview questions filtered by competency and optional difficulty."""
        client = get_client()
        embedder = get_embedder()
        matches = rag_search_questions(
            competency=competency,
            difficulty=difficulty,
            query=query,
            limit=limit,
            exclude_ids=set(exclude_ids or ()),
            client=client,
            embedder=embedder,
        )
        return QuestionSearchResult(questions=matches)

    @mcp.tool()
    def get_question(
        competency: str,
        difficulty: Difficulty | None = None,
        exclude_ids: list[str] | None = None,
    ) -> QuestionLookupResult:
        """Fetch a single question matching competency and optional difficulty."""
        client = get_client()
        embedder = get_embedder()
        match = rag_get_question(
            competency=competency,
            difficulty=difficulty,
            exclude_ids=set(exclude_ids or ()),
            client=client,
            embedder=embedder,
        )
        return QuestionLookupResult(question=match)

    return mcp


mcp = create_question_bank_server()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mcp_servers.question_bank")
    parser.add_argument("--transport", default="stdio", choices=["stdio", "streamable-http"])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args(argv)
    if args.transport == "streamable-http":
        mcp.run(transport="streamable-http", host=args.host, port=args.port)
    else:
        mcp.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
