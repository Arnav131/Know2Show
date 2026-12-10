"""End-to-end contract test running isolated client_demo against a live uvicorn server."""

import ast
import asyncio
import hashlib
import socket
from collections.abc import Sequence
from pathlib import Path

import pytest
import uvicorn
from pydantic import SecretStr

from app.api.main import create_app
from app.config import Settings
from app.rag.store import create_qdrant_client
from client_demo.run_demo import run_contract_interview

ROOT_DIR = Path(__file__).resolve().parent.parent
PYTHON_DEV_PACK = ROOT_DIR / "role_packs" / "python_dev.yaml"
CLIENT_DEMO_FILE = ROOT_DIR / "client_demo" / "run_demo.py"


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


def _free_tcp_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def test_client_demo_imports_nothing_from_app() -> None:
    """Verify client_demo/ has zero coupling to app/."""
    tree = ast.parse(CLIENT_DEMO_FILE.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert not alias.name.startswith("app")
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            assert not module.startswith("app")


async def test_client_demo_completes_interview_via_contract(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        sqlite_db_path=str(tmp_path / "demo.db"),
        engine_api_key=SecretStr("demo-api-key"),
        session_token_secret=SecretStr("demo-ws-secret"),
        webhook_secret=SecretStr("demo-wh-secret"),
    )
    openapi_path = tmp_path / "openapi.json"
    app = create_app(
        settings=settings,
        qdrant_client=create_qdrant_client(":memory:"),
        embedder=_TestEmbedder(),
        openapi_output_path=openapi_path,
    )

    port = _free_tcp_port()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    serve_task = asyncio.create_task(server.serve())

    try:
        while not server.started:
            await asyncio.sleep(0.02)

        outcome = await run_contract_interview(
            base_url=f"http://127.0.0.1:{port}",
            api_key="demo-api-key",
            openapi_path=openapi_path,
            role_pack_path=str(PYTHON_DEV_PACK),
            answers=[f"Contract test answer {i}" for i in range(1, 6)],
        )
        assert outcome["report"]["session_id"] == outcome["session_id"]
        assert outcome["report"]["overall_score"] == pytest.approx(4.0)
        assert len(outcome["report"]["turns"]) == 5
        assert outcome["events"][-1]["type"] == "session.completed"
    finally:
        server.should_exit = True
        await serve_task
