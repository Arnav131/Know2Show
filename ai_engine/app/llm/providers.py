"""LLM provider factory using OpenAI-compatible Groq primary and Ollama fallback."""

from typing import Literal

import httpx
from langchain_core.runnables import RunnableWithFallbacks
from langchain_openai import ChatOpenAI
from pydantic import SecretStr

from app.config import Settings, get_settings

LLMRole = Literal["interviewer", "judge"]


def _build_openai_compatible_client(
    *,
    model: str,
    base_url: str,
    api_key: SecretStr,
    timeout: float,
    temperature: float,
    max_retries: int,
    http_client: httpx.Client | None = None,
    http_async_client: httpx.AsyncClient | None = None,
) -> ChatOpenAI:
    """Construct a ChatOpenAI client configured for an OpenAI-compatible endpoint."""
    return ChatOpenAI(
        model=model,
        base_url=base_url,
        api_key=api_key,
        timeout=timeout,
        temperature=temperature,
        max_retries=max_retries,
        http_client=http_client,
        http_async_client=http_async_client,
    )


def get_llm(
    role: LLMRole = "interviewer",
    settings: Settings | None = None,
    *,
    http_client: httpx.Client | None = None,
    http_async_client: httpx.AsyncClient | None = None,
) -> RunnableWithFallbacks:
    """Return Groq ChatOpenAI model with local Ollama ChatOpenAI as fallback."""
    cfg = settings or get_settings()

    if role == "judge":
        primary_model = cfg.judge_model
        fallback_model = cfg.ollama_judge_model
        temperature = 0.0
    else:
        primary_model = cfg.interviewer_model
        fallback_model = cfg.ollama_interviewer_model
        temperature = cfg.llm_temperature

    groq_llm = _build_openai_compatible_client(
        model=primary_model,
        base_url=cfg.groq_base_url,
        api_key=cfg.groq_api_key,
        timeout=cfg.llm_timeout_seconds,
        temperature=temperature,
        max_retries=cfg.groq_max_retries,
        http_client=http_client,
        http_async_client=http_async_client,
    )

    ollama_llm = _build_openai_compatible_client(
        model=fallback_model,
        base_url=cfg.ollama_base_url,
        api_key=cfg.ollama_api_key,
        timeout=cfg.llm_timeout_seconds,
        temperature=temperature,
        max_retries=cfg.ollama_max_retries,
        http_client=http_client,
        http_async_client=http_async_client,
    )

    return groq_llm.with_fallbacks([ollama_llm])


def get_interviewer_llm(
    settings: Settings | None = None,
    *,
    http_client: httpx.Client | None = None,
    http_async_client: httpx.AsyncClient | None = None,
) -> RunnableWithFallbacks:
    """Return the interviewer LLM runnable with Ollama fallback."""
    return get_llm(
        role="interviewer",
        settings=settings,
        http_client=http_client,
        http_async_client=http_async_client,
    )


def get_judge_llm(
    settings: Settings | None = None,
    *,
    http_client: httpx.Client | None = None,
    http_async_client: httpx.AsyncClient | None = None,
) -> RunnableWithFallbacks:
    """Return the deterministic-temperature judge LLM runnable with Ollama fallback."""
    return get_llm(
        role="judge",
        settings=settings,
        http_client=http_client,
        http_async_client=http_async_client,
    )


def get_groq_stt_config(settings: Settings | None = None) -> tuple[str, str, str]:
    """Return (transcriptions_url, api_key, model_name) for Groq STT fallback."""
    cfg = settings or get_settings()
    url = cfg.groq_base_url.rstrip("/") + "/audio/transcriptions"
    api_key = cfg.groq_api_key.get_secret_value()
    return url, api_key, cfg.groq_stt_model
