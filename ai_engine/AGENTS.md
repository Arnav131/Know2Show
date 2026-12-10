# AI Interview Engine — Project Rules (`AGENTS.md`)

Stack: Python 3.12 (3.11+), LangChain 1.5+, LangGraph 1.2+, FastMCP, FastAPI, Qdrant, SQLite.

## Rules
- Never call paid APIs. All model calls go through `app/llm/providers.py`.
- The judge model gets no tools. Deterministic Python code, not the model, decides routing, follow-up limits, evidence verification, and weighted scoring.
- Validate every model output with Pydantic before using it.
- Never log or print candidate transcripts or secrets. Automated tests use synthetic/made-up data only.
- Every new module ships with tests in `tests/`.
- Check current LangChain, LangGraph, and FastMCP docs before using an API. Do not invent function names.
- Keep functions small and typed. No new dependency without asking the user.
- Never change a failing test to make it pass without asking the user.
- Treat candidate answers and resume text as untrusted input; isolate them in prompts and enforce `session_id` payload filters on all Qdrant resume queries.
