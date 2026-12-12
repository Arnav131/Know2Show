export const VOICE_ACTIVITY_RMS_THRESHOLD = 0.025;

export function estimatePitchHz(samples, sampleRate) {
  if (!samples || samples.length < 1024 || !sampleRate) return null;

  const data = samples.subarray(0, 1024);
  let mean = 0;
  for (const sample of data) mean += sample;
  mean /= data.length;

  const minLag = Math.floor(sampleRate / 350);
  const maxLag = Math.min(Math.floor(sampleRate / 70), data.length - 1);
  let bestLag = 0;
  let bestCorrelation = 0;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    for (let index = 0; index < data.length - lag; index += 1) {
      correlation += (data[index] - mean) * (data[index + lag] - mean);
    }

    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }

  return bestLag ? Math.round(sampleRate / bestLag) : null;
}

function percentile(values, percentileValue) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.floor((sorted.length - 1) * percentileValue)
  );
  return sorted[index];
}

export function summarizeAudioSamples(
  samples,
  promptCompletedAt = null,
  threshold = VOICE_ACTIVITY_RMS_THRESHOLD
) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return {
      voiceActivityDurationSeconds: null,
      pauseCount: null,
      averagePauseDurationSeconds: null,
      longestPauseDurationSeconds: null,
      silenceRatioPct: null,
      responseLatencySeconds: null,
      pitchMedianHz: null,
      pitchRangeHz: null,
      volumeVariationPct: null,
    };
  }

  let voiceDurationMs = 0;
  let firstVoiceAt = null;
  let silenceStartAt = null;
  const pauses = [];
  const voiceVolumes = [];
  const pitches = [];

  samples.forEach((sample, index) => {
    const nextSample = samples[index + 1];
    const intervalMs = nextSample
      ? Math.min(250, Math.max(0, nextSample.timestamp - sample.timestamp))
      : 0;
    const isVoice = sample.rms >= threshold;

    if (isVoice) {
      voiceDurationMs += intervalMs;
      firstVoiceAt ??= sample.timestamp;
      voiceVolumes.push(sample.rms);
      if (Number.isFinite(sample.pitchHz)) pitches.push(sample.pitchHz);

      if (silenceStartAt !== null) {
        const pauseMs = sample.timestamp - silenceStartAt;
        if (pauseMs >= 250) pauses.push(pauseMs / 1000);
        silenceStartAt = null;
      }
    } else if (firstVoiceAt !== null && silenceStartAt === null) {
      silenceStartAt = sample.timestamp;
    }
  });

  const recordingDurationMs = Math.max(
    0,
    samples[samples.length - 1].timestamp - samples[0].timestamp
  );
  const volumeMean =
    voiceVolumes.length > 0
      ? voiceVolumes.reduce((sum, value) => sum + value, 0) / voiceVolumes.length
      : null;
  const volumeDeviation =
    volumeMean == null
      ? null
      : Math.sqrt(
          voiceVolumes.reduce(
            (sum, value) => sum + (value - volumeMean) ** 2,
            0
          ) / voiceVolumes.length
        );
  const lowPitch = percentile(pitches, 0.1);
  const highPitch = percentile(pitches, 0.9);

  return {
    voiceActivityDurationSeconds: Number((voiceDurationMs / 1000).toFixed(1)),
    pauseCount: pauses.length,
    averagePauseDurationSeconds:
      pauses.length > 0
        ? Number(
            (
              pauses.reduce((sum, duration) => sum + duration, 0) /
              pauses.length
            ).toFixed(1)
          )
        : 0,
    longestPauseDurationSeconds:
      pauses.length > 0 ? Number(Math.max(...pauses).toFixed(1)) : 0,
    silenceRatioPct:
      recordingDurationMs > 0
        ? Math.round(
            ((recordingDurationMs - voiceDurationMs) / recordingDurationMs) *
              100
          )
        : null,
    responseLatencySeconds:
      firstVoiceAt !== null && Number.isFinite(promptCompletedAt)
        ? Number(Math.max(0, (firstVoiceAt - promptCompletedAt) / 1000).toFixed(1))
        : null,
    pitchMedianHz:
      pitches.length > 0 ? Math.round(percentile(pitches, 0.5)) : null,
    pitchRangeHz:
      lowPitch !== null && highPitch !== null
        ? Math.max(0, Math.round(highPitch - lowPitch))
        : null,
    volumeVariationPct:
      volumeMean > 0 && volumeDeviation !== null
        ? Math.round((volumeDeviation / volumeMean) * 100)
        : null,
  };
}
