"""Tests for Silero VAD end-of-answer detection, mid-sentence pauses, and answer.end."""

import numpy as np

from app.voice.vad import SAMPLE_RATE_HZ, SILERO_WINDOW_SAMPLES, SilenceDetector


def _pcm_frames(num_frames: int, amplitude: int = 0) -> bytes:
    samples = np.full(num_frames * SILERO_WINDOW_SAMPLES, amplitude, dtype=np.int16)
    return samples.tobytes()


def test_vad_ignores_mid_sentence_pause_and_ends_after_2s_silence() -> None:
    # Classify non-zero amplitude chunks as speech (0.9) and zero chunks as silence (0.05)
    def energy_prob(chunk_f32: np.ndarray, sample_rate: int) -> float:
        assert sample_rate == SAMPLE_RATE_HZ
        return 0.9 if float(np.abs(chunk_f32).max()) > 0.05 else 0.05

    detector = SilenceDetector(silence_seconds=2.0, speech_prob_fn=energy_prob)

    # 1. Initial silence before candidate starts speaking -> must NOT end
    ev = detector.process_pcm_chunk(_pcm_frames(70, amplitude=0))
    assert ev.answer_ended is False

    # 2. Candidate speaks (~0.5s = 16 frames)
    ev = detector.process_pcm_chunk(_pcm_frames(16, amplitude=10000))
    assert ev.answer_ended is False

    # 3. Mid-sentence thinking pause of ~1.0s (31 frames * 32 ms = 992 ms < 2000 ms)
    ev = detector.process_pcm_chunk(_pcm_frames(31, amplitude=0))
    assert ev.answer_ended is False

    # 4. Candidate resumes speaking (~0.5s) -> silence counter resets
    ev = detector.process_pcm_chunk(_pcm_frames(16, amplitude=10000))
    assert ev.answer_ended is False

    # 5. Trailing silence of ~2.05s (64 frames * 32 ms = 2048 ms >= 2000 ms) -> ends answer
    ev = detector.process_pcm_chunk(_pcm_frames(64, amplitude=0))
    assert ev.answer_ended is True
    assert ev.reason == "silence"
    assert len(ev.audio_pcm) > 0
    assert detector.has_audio is False


def test_vad_real_silero_model_handles_silence_clip() -> None:
    """Verify bundled Silero VAD ONNX model processes 16 kHz frames cleanly."""
    detector = SilenceDetector(silence_seconds=0.5)
    ev = detector.process_pcm_chunk(_pcm_frames(20, amplitude=0))
    assert ev.answer_ended is False
    flushed = detector.flush("client_end")
    assert flushed.answer_ended is True
    assert flushed.reason == "client_end"
    assert len(flushed.audio_pcm) == 20 * SILERO_WINDOW_SAMPLES * 2
