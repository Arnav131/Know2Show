"""Tests for Kokoro sentence-by-sentence streaming TTS and text-only fallback."""

from types import SimpleNamespace

import numpy as np

from app.voice.tts import split_sentences, stream_tts_sentences


def test_split_sentences() -> None:
    text = "Good point! Now tell me: how do you handle retries? Be concise."
    assert split_sentences(text) == [
        "Good point!",
        "Now tell me: how do you handle retries?",
        "Be concise.",
    ]


async def test_stream_tts_sentences_yields_wav_per_sentence() -> None:
    calls: list[tuple[str, str | None]] = []

    def fake_pipeline(sentence: str, *, voice: str | None = None, speed: float = 1.0):
        _ = speed
        calls.append((sentence, voice))
        audio = np.linspace(-0.2, 0.2, 2400, dtype=np.float32)
        yield SimpleNamespace(audio=audio)

    chunks = [
        chunk
        async for chunk in stream_tts_sentences(
            "First question. Second sentence?",
            voice="af_heart",
            pipeline=fake_pipeline,
        )
    ]

    assert len(chunks) == 2
    assert [c.sentence_index for c in chunks] == [0, 1]
    assert [c.sentence_text for c in chunks] == ["First question.", "Second sentence?"]
    assert all(c.wav_bytes[:4] == b"RIFF" for c in chunks)
    assert calls == [("First question.", "af_heart"), ("Second sentence?", "af_heart")]


async def test_stream_tts_falls_back_gracefully_on_kokoro_error() -> None:
    def broken_pipeline(sentence: str, *, voice: str | None = None, speed: float = 1.0):
        _ = (sentence, voice, speed)
        raise RuntimeError("Kokoro model unavailable")

    chunks = [
        chunk
        async for chunk in stream_tts_sentences(
            "Fallback question text.",
            pipeline=broken_pipeline,
        )
    ]
    assert chunks == []
