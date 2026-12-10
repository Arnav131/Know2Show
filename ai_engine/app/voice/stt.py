"""Speech-to-text using local faster-whisper in a thread pool with Groq fallback."""

import asyncio
import io
import logging
import wave
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Any, Literal

import httpx
import numpy as np
from faster_whisper import WhisperModel
from pydantic import BaseModel, Field

from app.config import Settings, get_settings
from app.llm.providers import get_groq_stt_config

logger = logging.getLogger(__name__)

_STT_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="stt-worker")


class WordTimestamp(BaseModel):
    """Word-level timing metadata returned by STT."""

    word: str
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    probability: float = Field(default=1.0, ge=0.0, le=1.0)


class TranscriptResult(BaseModel):
    """Completed transcription with word timestamps and provider metadata."""

    text: str
    words: list[WordTimestamp] = Field(default_factory=list)
    provider: Literal["faster-whisper", "groq-whisper"]


def audio_to_float32(audio: bytes | np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """Convert WAV bytes, raw PCM16 bytes, or ndarray into normalized float32 mono audio."""
    if isinstance(audio, np.ndarray):
        arr = audio.astype(np.float32, copy=False)
        if audio.dtype == np.int16:
            return arr / 32768.0
        return arr

    if audio[:4] == b"RIFF":
        with wave.open(io.BytesIO(audio), "rb") as wf:
            pcm = wf.readframes(wf.getnframes())
            channels = wf.getnchannels()
            samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
            if channels > 1:
                samples = samples.reshape(-1, channels).mean(axis=1)
            return samples

    _ = sample_rate
    return np.frombuffer(audio, dtype=np.int16).astype(np.float32) / 32768.0


def audio_to_wav_bytes(audio: bytes | np.ndarray, sample_rate: int = 16000) -> bytes:
    """Encode raw PCM16 bytes, float32 ndarray, or WAV bytes as a 16 kHz mono WAV buffer."""
    if isinstance(audio, (bytes, bytearray)) and bytes(audio[:4]) == b"RIFF":
        return bytes(audio)

    if isinstance(audio, (bytes, bytearray)):
        pcm_bytes = bytes(audio)
    else:
        arr = audio
        if arr.dtype != np.int16:
            arr = (np.clip(arr, -1.0, 1.0) * 32767.0).astype(np.int16)
        pcm_bytes = arr.tobytes()

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


@lru_cache(maxsize=2)
def get_whisper_model(model_size: str, device: str, compute_type: str) -> WhisperModel:
    """Load and cache faster-whisper model weights once per configuration."""
    return WhisperModel(model_size, device=device, compute_type=compute_type)


def _format_hints_prompt(hints: Sequence[str] | None) -> str | None:
    if not hints:
        return None
    cleaned = [h.strip() for h in hints if h and h.strip()]
    if not cleaned:
        return None
    return "Role terms: " + ", ".join(cleaned)


def _run_local_transcribe(
    model: Any,
    audio_array: np.ndarray,
    initial_prompt: str | None,
) -> TranscriptResult:
    segments, _info = model.transcribe(
        audio_array,
        language="en",
        initial_prompt=initial_prompt,
        word_timestamps=True,
    )
    texts: list[str] = []
    words: list[WordTimestamp] = []
    for seg in segments:
        seg_text = getattr(seg, "text", "").strip()
        if seg_text:
            texts.append(seg_text)
        for w in getattr(seg, "words", None) or ():
            words.append(
                WordTimestamp(
                    word=str(getattr(w, "word", "")).strip(),
                    start=float(getattr(w, "start", 0.0)),
                    end=float(getattr(w, "end", 0.0)),
                    probability=float(getattr(w, "probability", 1.0)),
                )
            )
    return TranscriptResult(
        text=" ".join(texts).strip(),
        words=words,
        provider="faster-whisper",
    )


async def _transcribe_with_groq(
    *,
    wav_bytes: bytes,
    initial_prompt: str | None,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> TranscriptResult:
    url, api_key, stt_model = get_groq_stt_config(settings)
    if not api_key:
        raise RuntimeError("GROQ_API_KEY is not configured for STT fallback")

    headers = {"Authorization": f"Bearer {api_key}"}
    data: dict[str, Any] = {
        "model": stt_model,
        "language": "en",
        "response_format": "verbose_json",
        "timestamp_granularities[]": "word",
    }
    if initial_prompt:
        data["prompt"] = initial_prompt
    files = {"file": ("answer.wav", wav_bytes, "audio/wav")}

    if http_client is not None:
        resp = await http_client.post(url, headers=headers, data=data, files=files, timeout=30.0)
        resp.raise_for_status()
        payload = resp.json()
    else:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, headers=headers, data=data, files=files)
            resp.raise_for_status()
            payload = resp.json()

    words = [
        WordTimestamp(
            word=str(item.get("word", "")).strip(),
            start=float(item.get("start", 0.0)),
            end=float(item.get("end", 0.0)),
            probability=1.0,
        )
        for item in payload.get("words", [])
    ]
    return TranscriptResult(
        text=str(payload.get("text", "")).strip(),
        words=words,
        provider="groq-whisper",
    )


async def transcribe(
    audio: bytes | np.ndarray,
    hints: Sequence[str] | None = None,
    *,
    settings: Settings | None = None,
    local_model: Any | None = None,
    groq_http_client: httpx.AsyncClient | None = None,
) -> TranscriptResult:
    """Transcribe audio in a thread pool via faster-whisper, falling back to Groq on error."""
    cfg = settings or get_settings()
    initial_prompt = _format_hints_prompt(hints)
    audio_array = audio_to_float32(audio)

    try:
        model = local_model or get_whisper_model(
            cfg.stt_model_size,
            cfg.stt_device,
            cfg.stt_compute_type,
        )
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(
            _STT_EXECUTOR,
            _run_local_transcribe,
            model,
            audio_array,
            initial_prompt,
        )
    except Exception as exc:
        logger.warning(
            "Local faster-whisper failed (%s); falling back to Groq STT",
            type(exc).__name__,
        )
        wav_bytes = audio_to_wav_bytes(audio)
        return await _transcribe_with_groq(
            wav_bytes=wav_bytes,
            initial_prompt=initial_prompt,
            settings=cfg,
            http_client=groq_http_client,
        )
