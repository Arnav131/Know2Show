"""Sentence-streaming text-to-speech using Kokoro-82M with text-only fallback."""

import asyncio
import io
import logging
import re
from collections.abc import AsyncIterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import numpy as np
import soundfile as sf
from kokoro import KPipeline

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)

_TTS_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="tts-worker")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


@dataclass
class TTSChunk:
    """Single synthesized sentence audio payload ready for streaming."""

    sentence_index: int
    sentence_text: str
    wav_bytes: bytes
    sample_rate: int = 24000


def split_sentences(text: str) -> list[str]:
    """Split question text into trimmed sentences for low-latency streaming synthesis."""
    cleaned = " ".join(text.split())
    if not cleaned:
        return []
    parts = _SENTENCE_SPLIT_RE.split(cleaned)
    return [part.strip() for part in parts if part.strip()]


@lru_cache(maxsize=2)
def get_kokoro_pipeline(lang_code: str = "a") -> KPipeline:
    """Load and cache the Kokoro-82M pipeline once per language code."""
    return KPipeline(lang_code=lang_code)


def _encode_wav(audio: np.ndarray, sample_rate: int) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, audio, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def _synthesize_sentence_sync(
    pipeline: Any,
    sentence: str,
    voice: str,
    sample_rate: int,
) -> bytes:
    chunks: list[np.ndarray] = []
    for item in pipeline(sentence, voice=voice, speed=1.0):
        audio = item.audio if hasattr(item, "audio") else item[2]
        if audio is not None:
            arr = audio.detach().cpu().numpy() if hasattr(audio, "detach") else np.asarray(audio)
            chunks.append(arr.astype(np.float32, copy=False))
    if not chunks:
        raise RuntimeError("Kokoro produced no audio chunks")
    combined = np.concatenate(chunks) if len(chunks) > 1 else chunks[0]
    return _encode_wav(combined, sample_rate)


async def stream_tts_sentences(
    text: str,
    *,
    voice: str | None = None,
    settings: Settings | None = None,
    pipeline: Any | None = None,
) -> AsyncIterator[TTSChunk]:
    """Yield WAV audio chunks sentence-by-sentence; yields nothing if Kokoro fails."""
    sentences = split_sentences(text)
    if not sentences:
        return

    cfg = settings or get_settings()
    active_voice = voice or cfg.tts_voice
    sample_rate = cfg.tts_sample_rate

    try:
        active_pipeline = pipeline or get_kokoro_pipeline("a")
        loop = asyncio.get_running_loop()
        for idx, sentence in enumerate(sentences):
            wav_bytes = await loop.run_in_executor(
                _TTS_EXECUTOR,
                _synthesize_sentence_sync,
                active_pipeline,
                sentence,
                active_voice,
                sample_rate,
            )
            yield TTSChunk(
                sentence_index=idx,
                sentence_text=sentence,
                wav_bytes=wav_bytes,
                sample_rate=sample_rate,
            )
    except Exception as exc:
        logger.warning(
            "Kokoro TTS failed (%s); falling back to text-only question delivery",
            type(exc).__name__,
        )
        return
