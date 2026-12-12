"""Tests for application configuration loading and secret masking."""

from pydantic import SecretStr

from app.config import Settings


def test_settings_reads_env_overrides(monkeypatch) -> None:
    """Settings must pick up model names, URLs, and keys from environment."""
    monkeypatch.setenv("GROQ_API_KEY", "test-groq-key")
    monkeypatch.setenv("GROQ_BASE_URL", "https://mock-groq.local/v1")
    monkeypatch.setenv("INTERVIEWER_MODEL", "custom/interviewer")
    monkeypatch.setenv("JUDGE_MODEL", "custom/judge")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1")
    monkeypatch.setenv("OLLAMA_JUDGE_MODEL", "local/judge")

    settings = Settings(_env_file=None)

    assert settings.groq_api_key.get_secret_value() == "test-groq-key"
    assert settings.groq_base_url == "https://mock-groq.local/v1"
    assert settings.interviewer_model == "custom/interviewer"
    assert settings.judge_model == "custom/judge"
    assert settings.ollama_base_url == "http://127.0.0.1:11434/v1"
    assert settings.ollama_judge_model == "local/judge"


def test_settings_masks_secrets_in_repr() -> None:
    """Secrets stored as SecretStr must not leak into string representations."""
    settings = Settings(
        _env_file=None,
        groq_api_key=SecretStr("super-secret-groq"),
        engine_api_key=SecretStr("super-secret-api"),
        qdrant_api_key=SecretStr("super-secret-qdrant"),
    )
    rendered = repr(settings)
    assert "super-secret-groq" not in rendered
    assert "super-secret-api" not in rendered
    assert "super-secret-qdrant" not in rendered
