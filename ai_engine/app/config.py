"""Application configuration loaded from environment variables and .env."""

from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

_PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Typed runtime settings for the AI Interview Engine."""

    model_config = SettingsConfigDict(
        env_file=(_PROJECT_ROOT / ".env", _PROJECT_ROOT / ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    # Primary LLM provider (Groq OpenAI-compatible API)
    groq_api_key: SecretStr = Field(default=SecretStr(""))
    groq_base_url: str = Field(default="https://api.groq.com/openai/v1")
    interviewer_model: str = Field(default="qwen/qwen3.8-27b")
    judge_model: str = Field(default="openai/gpt-oss-120b")
    groq_max_retries: int = Field(default=0, ge=0, le=5)

    # Local fallback LLM provider (Ollama OpenAI-compatible API)
    ollama_api_key: SecretStr = Field(default=SecretStr("ollama"))
    ollama_base_url: str = Field(default="http://localhost:11434/v1")
    ollama_interviewer_model: str = Field(default="qwen3.5:4b")
    ollama_judge_model: str = Field(default="qwen3.5:9b")
    ollama_max_retries: int = Field(default=1, ge=0, le=5)

    # Shared LLM call settings
    llm_timeout_seconds: float = Field(default=30.0, gt=0)
    llm_temperature: float = Field(default=0.2, ge=0.0, le=2.0)

    # Storage and vector database
    sqlite_db_path: str = Field(default="data/interview_engine.db")
    qdrant_url: str = Field(default="http://localhost:6333")
    qdrant_api_key: SecretStr = Field(default=SecretStr(""))
    embedding_model: str = Field(default="BAAI/bge-small-en-v1.5")

    # CORS origins for browser clients (comma-separated URLs or "*")
    cors_origins: str = Field(default="*")

    # Optional MCP server targets (Phase 6)
    question_bank_mcp_url: str | None = Field(default=None)
    resume_mcp_url: str | None = Field(default=None)

    # API authentication and webhook signing
    engine_api_key: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("ENGINE_API_KEY", "AI_ENGINE_API_KEY"),
    )
    session_token_secret: SecretStr = Field(default=SecretStr(""))
    session_token_ttl_seconds: int = Field(default=7200, gt=0)
    webhook_secret: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("WEBHOOK_SECRET", "AI_ENGINE_WEBHOOK_SECRET"),
    )

    # Voice pipeline (Phase 5)
    stt_model_size: str = Field(default="small.en")
    stt_device: str = Field(default="cpu")
    stt_compute_type: str = Field(default="int8")
    groq_stt_model: str = Field(default="whisper-large-v3-turbo")
    vad_silence_seconds: float = Field(default=2.0, gt=0)
    tts_voice: str = Field(default="af_heart")
    tts_sample_rate: int = Field(default=24000, gt=0)
    audio_storage_dir: str = Field(default="audio_recordings")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()
