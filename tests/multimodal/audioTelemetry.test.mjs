import assert from "node:assert/strict";
import test from "node:test";
import {
  estimatePitchHz,
  summarizeAudioSamples,
} from "../../src/lib/multimodal/audioTelemetry.mjs";

test("summarizes voice activity, pauses, silence, and response latency", () => {
  const samples = [
    { timestamp: 0, rms: 0, pitchHz: null },
    { timestamp: 100, rms: 0.04, pitchHz: 180 },
    { timestamp: 200, rms: 0.04, pitchHz: 190 },
    { timestamp: 300, rms: 0, pitchHz: null },
    { timestamp: 600, rms: 0.04, pitchHz: 200 },
    { timestamp: 700, rms: 0.04, pitchHz: 210 },
    { timestamp: 800, rms: 0, pitchHz: null },
    { timestamp: 900, rms: 0, pitchHz: null },
  ];

  const result = summarizeAudioSamples(samples, 0);

  assert.equal(result.voiceActivityDurationSeconds, 0.4);
  assert.equal(result.pauseCount, 1);
  assert.equal(result.averagePauseDurationSeconds, 0.3);
  assert.equal(result.longestPauseDurationSeconds, 0.3);
  assert.equal(result.silenceRatioPct, 56);
  assert.equal(result.responseLatencySeconds, 0.1);
  assert.equal(result.pitchMedianHz, 190);
  assert.equal(result.pitchRangeHz, 20);
});

test("reports signal metrics as unavailable when there are too few samples", () => {
  const result = summarizeAudioSamples([{ timestamp: 0, rms: 0, pitchHz: null }]);

  assert.equal(result.voiceActivityDurationSeconds, null);
  assert.equal(result.silenceRatioPct, null);
  assert.equal(result.responseLatencySeconds, null);
});

test("estimates pitch from a periodic signal in the speech range", () => {
  const sampleRate = 48000;
  const frequency = 180;
  const samples = Float32Array.from(
    { length: 2048 },
    (_, index) => Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  );

  assert.ok(Math.abs(estimatePitchHz(samples, sampleRate) - frequency) <= 5);
});
