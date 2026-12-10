"""Tests for Groq primary LLM with Ollama fallback on HTTP 429."""

import json

import httpx
import pytest
from pydantic import SecretStr

from app.config import Settings
from app.llm.providers import get_interviewer_llm, get_judge_llm


def _openai_chat_response(content: str, model: str) -> httpx.Response:
    """Build a minimal OpenAI-compatible chat completion HTTP 200 payload."""
    body = {
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "created": 1700000000,
        "model": model,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
    }
    return httpx.Response(200, json=body)


def _test_settings() -> Settings:
    return Settings(
        _env_file=None,
        groq_api_key=SecretStr("test-groq-key"),
        groq_base_url="https://groq.test/v1",
        interviewer_model="groq-interviewer-model",
        judge_model="groq-judge-model",
        groq_max_retries=0,
        ollama_api_key=SecretStr("ollama"),
        ollama_base_url="http://ollama.test/v1",
        ollama_interviewer_model="ollama-interviewer-model",
        ollama_judge_model="ollama-judge-model",
        ollama_max_retries=0,
    )


def test_groq_primary_succeeds_without_hitting_ollama() -> None:
    """When Groq returns 200, Ollama fallback must not be called."""
    seen_requests: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        seen_requests.append((request.url.host or "", payload["model"]))
        assert request.headers.get("authorization") == "Bearer test-groq-key"
        return _openai_chat_response("Ask a Python question.", payload["model"])

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        llm = get_interviewer_llm(_test_settings(), http_client=client)
        result = llm.invoke("Start the interview.")

    assert result.content == "Ask a Python question."
    assert seen_requests == [("groq.test", "groq-interviewer-model")]


@pytest.mark.parametrize("role", ["interviewer", "judge"])
def test_groq_429_triggers_ollama_fallback(role: str) -> None:
    """When Groq returns HTTP 429, ChatOpenAI must fall back to local Ollama."""
    seen_requests: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        host = request.url.host or ""
        seen_requests.append((host, payload["model"]))
        if host == "groq.test":
            return httpx.Response(
                429,
                json={"error": {"message": "Rate limit exceeded", "type": "rate_limit_error"}},
            )
        return _openai_chat_response(f"fallback-ok:{role}", payload["model"])

    settings = _test_settings()
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        llm = (
            get_judge_llm(settings, http_client=client)
            if role == "judge"
            else get_interviewer_llm(settings, http_client=client)
        )
        result = llm.invoke("Evaluate synthetic candidate response.")

    expected_groq = (
        "groq-judge-model" if role == "judge" else "groq-interviewer-model"
    )
    expected_ollama = (
        "ollama-judge-model" if role == "judge" else "ollama-interviewer-model"
    )
    assert result.content == f"fallback-ok:{role}"
    assert seen_requests == [
        ("groq.test", expected_groq),
        ("ollama.test", expected_ollama),
    ]
