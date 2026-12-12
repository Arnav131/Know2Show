"""FastAPI application factory, lifespan wiring, and OpenAPI schema export."""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import aiosqlite
import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from langchain.mcp.adapter import MCPAdapterTarget
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from qdrant_client import QdrantClient

from app.api.routes import router as v1_router
from app.api.service import EngineRuntime, STTFn, TTSFn, VADFactory
from app.api.storage import SessionStore
from app.api.ws import ws_router
from app.config import Settings, get_settings
from app.graph.nodes import JudgeCallable
from app.graph.workflow import ALLOWED_CHECKPOINT_MODULES
from app.llm.providers import get_judge_llm
from app.rag.store import Embedder, create_qdrant_client, get_default_embedder
from app.scoring.judge import make_llm_judge


def export_openapi_schema(app: FastAPI, output_path: Path) -> None:
    """Write the FastAPI OpenAPI contract to disk on startup."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(app.openapi(), indent=2), encoding="utf-8")


def create_app(
    *,
    settings: Settings | None = None,
    judge_fn: JudgeCallable | None = None,
    qdrant_client: QdrantClient | None = None,
    embedder: Embedder | None = None,
    webhook_http_client: httpx.AsyncClient | None = None,
    stt_fn: STTFn | None = None,
    tts_fn: TTSFn | None = None,
    vad_factory: VADFactory | None = None,
    question_bank_target: MCPAdapterTarget | None = None,
    resume_target: MCPAdapterTarget | None = None,
    use_live_judge: bool = False,
    openapi_output_path: str | Path = "openapi.json",
) -> FastAPI:
    """Create and configure the AI Interview Engine FastAPI application."""
    cfg = settings or get_settings()
    openapi_path = Path(openapi_output_path)

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI) -> AsyncIterator[None]:
        db_path = cfg.sqlite_db_path
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)

        conn = await aiosqlite.connect(db_path)
        conn.row_factory = aiosqlite.Row
        store = SessionStore(conn)
        await store.setup()

        serde = JsonPlusSerializer(allowed_msgpack_modules=ALLOWED_CHECKPOINT_MODULES)
        checkpointer = AsyncSqliteSaver(conn, serde=serde)
        await checkpointer.setup()

        qdrant = qdrant_client or create_qdrant_client(
            cfg.qdrant_url,
            api_key=cfg.qdrant_api_key.get_secret_value(),
        )
        active_embedder = embedder or get_default_embedder(cfg.embedding_model)

        active_judge = judge_fn
        if active_judge is None and use_live_judge:
            active_judge = make_llm_judge(get_judge_llm(cfg))

        fastapi_app.state.engine = EngineRuntime(
            settings=cfg,
            store=store,
            checkpointer=checkpointer,
            qdrant=qdrant,
            embedder=active_embedder,
            judge_fn=active_judge,
            webhook_http_client=webhook_http_client,
            stt_fn=stt_fn,
            tts_fn=tts_fn,
            vad_factory=vad_factory,
            question_bank_target=question_bank_target,
            resume_target=resume_target,
        )
        export_openapi_schema(fastapi_app, openapi_path)
        try:
            yield
        finally:
            await conn.close()

    fastapi_app = FastAPI(
        title="AI Interview Engine",
        version="0.1.0",
        description="Standalone REST and WebSocket interview engine.",
        lifespan=lifespan,
    )
    allowed_origins = [
        origin.strip() for origin in cfg.cors_origins.split(",") if origin.strip()
    ] or ["*"]
    fastapi_app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials="*" not in allowed_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    fastapi_app.include_router(v1_router)
    fastapi_app.include_router(ws_router)

    @fastapi_app.get("/health", tags=["health"])
    async def healthcheck() -> dict[str, str]:
        """Unauthenticated liveness probe for container health checks."""
        return {"status": "ok"}

    return fastapi_app


app = create_app(use_live_judge=True)
