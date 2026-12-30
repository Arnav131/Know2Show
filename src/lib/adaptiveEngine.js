/**
 * Legacy adaptiveEngine module.
 * All interview turn evaluation and summary generation now run through ai_engine
 * (via WebSocket stream or REST /v1/sessions/{id}/turns in src/lib/aiEngine.js).
 */
export async function evaluateCandidateAnswer() {
  throw new Error(
    "Direct LLM evaluation in Next.js has been removed. Use ai_engine via src/lib/aiEngine.js."
  );
}

export async function generateExecutiveSessionSummary() {
  throw new Error(
    "Direct summary generation in Next.js has been removed. Use ai_engine via src/lib/aiEngine.js."
  );
}
