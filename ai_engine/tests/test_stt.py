"""Tests for faster-whisper STT thread-pool execution, word timestamps, and Groq fallback."""

import asyncio
import time
from types import SimpleNamespace

import httpx
import numpy as np
import pytest
from pydantic import SecretStr

from app.config import Settings
from app.voice.stt import audio_to_wav_bytes, transcribe


class _FakeSlowWhisperModel:
    """Blocks inside transcribe() to prove STT runs off the asyncio event loop."""

    def __init__(self) -> None:
        self.seen_initial_prompt: str | None = None

    def transcribe(
        self,
        audio: np.ndarray,
        *,
        language: str,
        initial_prompt: str | None,
        word_timestamps: bool,
    ):
        _ = (audio, language)
        assert word_timestamps is True
        self.seen_initial_prompt = initial_prompt
        time.sleep(0.08)
        seg = SimpleNamespace(
            text="LangGraph uses SQLite checkpoints.",
            words=[
                SimpleNamespace(word="LangGraph", start=0.0, end=0.5, probability=0.98),
                SimpleNamespace(word="uses", start=0.5, end=0.7, probability=0.95),
            ],
        )
        return [seg], SimpleNamespace(language="en")


class _FailingWhisperModel:
    def transcribe(self, *args, **kwargs):
        _ = (args, kwargs)
        raise RuntimeError("Local whisper model unavailable")


async def test_stt_runs_in_thread_pool_with_hints_and_timestamps() -> None:
    fake_model = _FakeSlowWhisperModel()
    ticks = 0

    async def ticker() -> None:
        nonlocal ticks
        for _ in range(5):
            await asyncio.sleep(0.01)
            ticks += 1

    pcm_bytes = np.zeros(1600, dtype=np.int16).tobytes()
    wav_bytes = audio_to_wav_bytes(pcm_bytes)

    ticker_task = asyncio.create_task(ticker())
    result = await transcribe(
        wav_bytes,
        hints=["LangGraph", "SQLite"],
        local_model=fake_model,
    )
    await ticker_task

    assert ticks >= 2  # Event loop stayed unblocked while fake model slept
    assert result.provider == "faster-whisper"
    assert result.text == "LangGraph uses SQLite checkpoints."
    assert fake_model.seen_initial_prompt == "Role terms: LangGraph, SQLite"
    assert len(result.words) == 2
    assert result.words[0].word == "LangGraph"


async def test_stt_falls_back_to_groq_whisper_when_local_fails() -> None:
    seen_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/audio/transcriptions")
        assert request.headers.get("authorization") == "Bearer test-groq-key"
        body = request.content.decode("latin1")
        assert "whisper-large-v3-turbo" in body
        seen_models.append("whisper-large-v3-turbo")
        return httpx.Response(
            200,
            json={
                "text": "Mutex prevents race conditions.",
                "words": [{"word": "Mutex", "start": 0.0, "end": 0.4}],
            },
        )

    settings = Settings(
        _env_file=None,
        groq_api_key=SecretStr("test-groq-key"),
        groq_base_url="https://groq.test/v1",
    )
    pcm_bytes = np.zeros(1600, dtype=np.int16).tobytes()

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await transcribe(
            pcm_bytes,
            hints=["mutex"],
            settings=settings,
            local_model=_FailingWhisperModel(),
            groq_http_client=client,
        )

    assert seen_models == ["whisper-large-v3-turbo"]
    assert result.provider == "groq-whisper"
    assert result.text == "Mutex prevents race conditions."
    assert result.words[0].word == "Mutex"


async def test_stt_raises_if_both_local_and_groq_key_missing() -> None:
    settings = Settings(_env_file=None, groq_api_key=SecretStr(""))
    with pytest.raises(RuntimeError):
        await transcribe(
            np.zeros(800, dtype=np.int16).tobytes(),
            settings=settings,
            local_model=_FailingWhisperModel(),
        )
