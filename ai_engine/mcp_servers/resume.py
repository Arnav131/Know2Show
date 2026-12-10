"""FastMCP server exposing session-isolated resume retrieval."""

import argparse
from collections.abc import Callable

from fastmcp import FastMCP
from pydantic import BaseModel, Field
from qdrant_client import QdrantClient

from app.rag.retriever import get_resume_context as rag_get_resume_context
from app.rag.store import Embedder, create_qdrant_client, get_default_embedder


class ResumeContextResult(BaseModel):
    """Typed response returned by get_resume_context."""

    session_id: str
    snippets: list[str] = Field(default_factory=list)


def create_resume_server(
    *,
    client_factory: Callable[[], QdrantClient] | None = None,
    embedder_factory: Callable[[], Embedder] | None = None,
) -> FastMCP:
    """Create a FastMCP resume server enforcing session_id payload filters."""
    mcp = FastMCP("resume")
    get_client = client_factory or create_qdrant_client
    get_embedder = embedder_factory or get_default_embedder

    @mcp.tool()
    def get_resume_context(
        session_id: str,
        query: str,
        limit: int = 3,
    ) -> ResumeContextResult:
        """Retrieve candidate resume snippets scoped strictly to session_id."""
        client = get_client()
        embedder = get_embedder()
        snippets = rag_get_resume_context(
            session_id=session_id,
            query=query,
            client=client,
            embedder=embedder,
            limit=limit,
        )
        return ResumeContextResult(session_id=session_id, snippets=snippets)

    return mcp


mcp = create_resume_server()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mcp_servers.resume")
    parser.add_argument("--transport", default="stdio", choices=["stdio", "streamable-http"])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8002)
    args = parser.parse_args(argv)
    if args.transport == "streamable-http":
        mcp.run(transport="streamable-http", host=args.host, port=args.port)
    else:
        mcp.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
