# AI Interview Engine

Standalone Python interview service built with **LangGraph**, **LangChain**, **FastAPI**, **Qdrant**, **SQLite**, **FastMCP**, and a local CPU-friendly voice pipeline (**Silero VAD**, **faster-whisper**, **Kokoro-82M**).

## Architecture Overview
- **Zero paid APIs:** LLM requests go through `app/llm/providers.py` using Groq as primary (`openai/gpt-oss-120b` judge, `qwen/qwen3.8-27b` interviewer) with local Ollama fallback (`qwen3.5:9b`, `qwen3.5:4b`).
- **Code controls the interview:** LangGraph (`plan -> ask -> wait(interrupt) -> judge -> route -> report`) persists state in SQLite (`thread_id = session_id`) and executes deterministic Python routing in `app/graph/router.py`.
- **Evidence-checked judge:** The judge model receives **no tools**, treats `<candidate_transcript_untrusted>` strictly as data, and Python code verifies every `evidence` quote exists in the transcript before computing weighted scores.
- **Pluggable RAG via MCP:** `mcp_servers/question_bank.py` and `mcp_servers/resume.py` wrap Qdrant retrieval (`BAAI/bge-small-en-v1.5`) behind FastMCP, connected at fixed steps via `langchain.mcp.MCPAdapter`.
- **Role packs:** Swap technical (`role_packs/python_dev.yaml`) or behavioral STAR (`role_packs/hr_round.yaml`) rounds via YAML with no code changes.

## Quickstart (Local Python 3.12 `.venv`)

1. Copy `.env.example` to `.env` and fill in `GROQ_API_KEY` and 32+ char secrets (`ENGINE_API_KEY`, `SESSION_TOKEN_SECRET`, `WEBHOOK_SECRET`):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install dependencies into `.venv` via `uv`:
   ```powershell
   uv venv --python 3.12 .venv
   uv sync --all-extras
   ```
3. Run a terminal interview (or resume an interrupted one):
   ```powershell
   .\.venv\Scripts\python.exe -m app.cli run --role role_packs\python_dev.yaml
   .\.venv\Scripts\python.exe -m app.cli run --resume <session_id>
   ```
4. Start Qdrant + API + MCP servers with Docker Compose:
   ```powershell
   docker compose up --build -d
   ```
   Or run the API locally on port `8000`:
   ```powershell
   .\.venv\Scripts\uvicorn.exe app.api.main:app --host 127.0.0.1 --port 8000
   ```
5. Run the isolated contract client demo (`client_demo/` imports nothing from `app/`):
   ```powershell
   .\.venv\Scripts\python.exe -m client_demo.run_demo --url http://127.0.0.1:8000 --api-key <ENGINE_API_KEY>
   ```

## `/v1` API Contract

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | None | Container liveness check |
| `POST /v1/knowledge` | `X-API-Key` | Ingest questions & role documents into Qdrant |
| `POST /v1/sessions` | `X-API-Key` | Start session, ingest resume, mint WS token |
| `GET /v1/sessions/{id}` | `X-API-Key` | Read session status and progress |
| `GET /v1/sessions/{id}/report` | `X-API-Key` | Fetch final scored `InterviewReport` (never accessible to candidate tokens) |
| `POST /v1/sessions/{id}/turns` | `X-API-Key` | Submit text answer (REST-only backends) |
| `DELETE /v1/sessions/{id}` | `X-API-Key` | Erase checkpoints, transcripts, WS events, Qdrant resume vectors, and audio |
| `WS /v1/sessions/{id}/stream` | Candidate JWT (`Authorization: Bearer` or `?token=`) | Live text/voice interview stream with `last_seq` replay (scores never emitted) |

## Evaluation & Verification

Run lint, security audits, and the full automated test suite:
```powershell
.\.venv\Scripts\ruff.exe check app mcp_servers evals client_demo tests
.\.venv\Scripts\bandit.exe -r app mcp_servers client_demo evals
.\.venv\Scripts\pip-audit.exe
.\.venv\Scripts\pytest.exe -v
```

Run the human-scored judge calibration benchmark (place synthetic `.json`/`.jsonl` files in `evals/`):
```powershell
.\.venv\Scripts\python.exe -m evals.run_eval --min-accuracy 0.80
```
