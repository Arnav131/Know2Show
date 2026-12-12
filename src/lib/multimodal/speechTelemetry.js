/**
 * Transcript-derived speech telemetry. These values do not analyze the audio signal.
 */

// Common verbal crutches & filler phrases in professional interviews
export const FILLER_WORDS = [
  "um",
  "uh",
  "like",
  "basically",
  "literally",
  "you know",
  "actually",
  "honestly",
  "sort of",
  "kind of",
  "i mean",
  "right",
];

/**
 * Detects and tallies filler words from candidate speech transcript
 */
export function analyzeFillerWords(text = "") {
  if (!text || typeof text !== "string") {
    return { fillerWordCount: 0, fillerWordList: [], fillerDensity: 0 };
  }

  const normalized = text.toLowerCase();
  const detectedList = [];
  let totalCount = 0;

  FILLER_WORDS.forEach((phrase) => {
    // Escaped word boundary regex to avoid partial substring matching (e.g. "alike" -> "like")
    const regex = new RegExp(`\\b${phrase}\\b`, "gi");
    const matches = normalized.match(regex);
    if (matches && matches.length > 0) {
      totalCount += matches.length;
      for (let i = 0; i < matches.length; i++) {
        detectedList.push(phrase);
      }
    }
  });

  const totalWords = normalized.split(/\s+/).filter(Boolean).length;
  const fillerDensity = totalWords > 0 ? Math.round((totalCount / totalWords) * 100) : 0;

  return {
    fillerWordCount: totalCount,
    fillerWordList: Array.from(new Set(detectedList)),
    fillerDensity,
  };
}

/**
 * Computes words per elapsed response minute.
 * Elapsed time includes thinking and pauses, so this is not active speaking rate.
 */
export function calculateWordsPerMinute(wordCount = 0, durationSeconds = 0) {
  if (!durationSeconds || durationSeconds <= 0 || !wordCount || wordCount <= 0) {
    return { wordsPerMinute: null };
  }

  const minutes = durationSeconds / 60;
  const wpm = Math.round(wordCount / minutes);

  return { wordsPerMinute: wpm };
}

/**
 * Computes transcript-derived speech telemetry for a speech-recognition response.
 */
export function generateSpeechTelemetry({
  transcriptText = "",
  timeTakenSeconds = 0,
  responseLatencySeconds = null,
}) {
  const words = transcriptText.trim().split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  const { wordsPerMinute } = calculateWordsPerMinute(
    wordCount,
    timeTakenSeconds
  );

  const { fillerWordCount, fillerWordList } = analyzeFillerWords(transcriptText);

  return {
    wordsPerMinute,
    fillerWordCount,
    fillerWordList,
    responseLatencySeconds:
      typeof responseLatencySeconds === "number"
        ? Number(responseLatencySeconds.toFixed(1))
        : null,
    silenceRatioPct: null,
  };
}
