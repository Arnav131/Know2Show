"""End-of-answer voice activity detection using Silero VAD on 16 kHz mono frames."""

from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal

import numpy as np
import silero_vad
import torch

SAMPLE_RATE_HZ = 16000
SILERO_WINDOW_SAMPLES = 512  # 32 ms at 16 kHz
FRAME_MS = (SILERO_WINDOW_SAMPLES * 1000.0) / SAMPLE_RATE_HZ


@dataclass
class VADEvent:
    """Result emitted when an answer ends due to silence or explicit client signal."""

    answer_ended: bool
    audio_pcm: bytes = b""
    reason: Literal["silence", "client_end"] | None = None


@lru_cache(maxsize=1)
def get_silero_model() -> Any:
    """Load and cache the bundled Silero VAD ONNX model."""
    return silero_vad.load_silero_vad(onnx=True)


def _default_speech_prob(chunk_f32: np.ndarray, sample_rate: int) -> float:
    model = get_silero_model()
    tensor = torch.from_numpy(chunk_f32.astype(np.float32, copy=False))
    return float(model(tensor, sample_rate).item())


class SilenceDetector:
    """Accumulates 16 kHz mono PCM16 frames and detects sustained end-of-answer silence."""

    def __init__(
        self,
        *,
        silence_seconds: float = 2.0,
        speech_threshold: float = 0.5,
        sample_rate: int = SAMPLE_RATE_HZ,
        speech_prob_fn: Callable[[np.ndarray, int], float] | None = None,
    ) -> None:
        if silence_seconds <= 0:
            raise ValueError("silence_seconds must be positive")
        self.silence_ms_threshold = silence_seconds * 1000.0
        self.speech_threshold = speech_threshold
        self.sample_rate = sample_rate
        self._prob_fn = speech_prob_fn or _default_speech_prob

        self._pcm_buffer = bytearray()
        self._pending_samples = np.zeros(0, dtype=np.int16)
        self._speech_started = False
        self._consecutive_silence_ms = 0.0

    @property
    def has_audio(self) -> bool:
        """Return True if any PCM bytes have been buffered for the current turn."""
        return len(self._pcm_buffer) > 0

    def reset(self) -> None:
        """Clear accumulated audio and silence timers for the next turn."""
        self._pcm_buffer.clear()
        self._pending_samples = np.zeros(0, dtype=np.int16)
        self._speech_started = False
        self._consecutive_silence_ms = 0.0

    def process_pcm_chunk(self, pcm_bytes: bytes) -> VADEvent:
        """Ingest 16 kHz mono PCM16 bytes and detect if sustained silence ended the answer."""
        if not pcm_bytes:
            return VADEvent(answer_ended=False)

        self._pcm_buffer.extend(pcm_bytes)
        incoming = np.frombuffer(pcm_bytes, dtype=np.int16)
        if self._pending_samples.size > 0:
            samples = np.concatenate([self._pending_samples, incoming])
        else:
            samples = incoming

        offset = 0
        total = samples.size
        while offset + SILERO_WINDOW_SAMPLES <= total:
            window_i16 = samples[offset : offset + SILERO_WINDOW_SAMPLES]
            offset += SILERO_WINDOW_SAMPLES

            window_f32 = window_i16.astype(np.float32) / 32768.0
            prob = self._prob_fn(window_f32, self.sample_rate)

            if prob >= self.speech_threshold:
                self._speech_started = True
                self._consecutive_silence_ms = 0.0
            elif self._speech_started:
                self._consecutive_silence_ms += FRAME_MS
                if self._consecutive_silence_ms >= self.silence_ms_threshold:
                    completed_audio = bytes(self._pcm_buffer)
                    self.reset()
                    return VADEvent(
                        answer_ended=True,
                        audio_pcm=completed_audio,
                        reason="silence",
                    )

        self._pending_samples = samples[offset:].copy()
        return VADEvent(answer_ended=False)

    def flush(self, reason: Literal["client_end", "silence"] = "client_end") -> VADEvent:
        """Flush buffered audio immediately when client sends answer.end."""
        completed_audio = bytes(self._pcm_buffer)
        self.reset()
        return VADEvent(
            answer_ended=True,
            audio_pcm=completed_audio,
            reason=reason,
        )
