import crypto from "crypto";

const ENGINE_URL = (process.env.AI_ENGINE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const ENGINE_PUBLIC_URL = (
  process.env.AI_ENGINE_PUBLIC_URL || ENGINE_URL
).replace(/\/$/, "");
const ENGINE_API_KEY = process.env.AI_ENGINE_API_KEY || process.env.ENGINE_API_KEY || "";

export class EngineError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "EngineError";
    this.status = status;
  }
}

export function getEngineWsUrl(wsPath) {
  const wsBase = ENGINE_PUBLIC_URL.replace(/^http/i, "ws");
  return `${wsBase}${wsPath}`;
}

async function engineFetch(path, options = {}) {
  if (!ENGINE_API_KEY) {
    throw new EngineError("AI_ENGINE_API_KEY / ENGINE_API_KEY is not configured.", 502);
  }
  let res;
  try {
    res = await fetch(`${ENGINE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": ENGINE_API_KEY,
        ...(options.headers || {}),
      },
      cache: "no-store",
    });
  } catch (err) {
    throw new EngineError(
      `AI Interview Engine is unavailable at ${ENGINE_URL}. Ensure uvicorn is running. (${err?.message || "Connection failed"})`,
      502
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw new EngineError(
      data.detail || `AI Engine request failed (${res.status})`,
      status
    );
  }
  return data;
}

function mapDifficulty(raw) {
  const upper = String(raw || "MEDIUM").toUpperCase();
  if (upper === "EASY") return "easy";
  if (upper === "HARD" || upper === "FAANG_LEVEL") return "hard";
  return "medium";
}

function normalizeCompetencyName(raw) {
  const cleaned = String(raw || "general")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "general";
}

export function buildInlineRolePack({
  interviewType,
  difficulty,
  durationMinutes,
  selectedQuestions,
  targetRole,
}) {
  if (!Array.isArray(selectedQuestions) || selectedQuestions.length === 0) {
    return null;
  }

  const seenCompCounts = {};
  const normalizedQuestions = selectedQuestions.map((q, idx) => {
    const baseComp = normalizeCompetencyName(q.category || q.focusTopic || "technical");
    const occurrence = (seenCompCounts[baseComp] = (seenCompCounts[baseComp] || 0) + 1);
    const competency = occurrence > 1 ? `${baseComp}_${occurrence}` : baseComp;
    const idealPoints =
      Array.isArray(q.expectedConcepts) && q.expectedConcepts.length > 0
        ? q.expectedConcepts.map((c) => String(c).trim()).filter(Boolean)
        : [
            `Demonstrates clear understanding of ${q.focusTopic || competency.replace(/_/g, " ")}`,
          ];

    return {
      id: String(q.id || `q_${idx + 1}`),
      competency,
      difficulty: mapDifficulty(q.difficulty || difficulty),
      text: String(q.questionText || q.text || "Walk me through your approach."),
      ideal_points: idealPoints.length > 0 ? idealPoints : ["Clear, structured explanation"],
      rubric:
        q.evaluationRubric && typeof q.evaluationRubric === "object"
          ? Object.fromEntries(
              Object.entries(q.evaluationRubric).map(([k, v]) => [String(k), String(v)])
            )
          : {},
    };
  });

  const uniqueCompetencies = Array.from(
    new Set(normalizedQuestions.map((q) => q.competency))
  );
  const baseWeight = Number((1 / uniqueCompetencies.length).toFixed(4));
  const competencies = uniqueCompetencies.map((name, idx) => ({
    name,
    weight:
      idx === uniqueCompetencies.length - 1
        ? Number((1 - baseWeight * idx).toFixed(4))
        : baseWeight,
    description: `Evaluation competency for ${name.replace(/_/g, " ")}`,
  }));

  const isBehavioral = interviewType === "HR" || interviewType === "BEHAVIORAL";
  const rubric = isBehavioral
    ? { situation: 0.3, action: 0.4, result: 0.3 }
    : { correctness: 0.5, depth: 0.3, clarity: 0.2 };

  return {
    name: normalizeCompetencyName(targetRole?.roleTitle || interviewType || "interview_round"),
    persona: isBehavioral
      ? "Structured behavioral interviewer evaluating Situation, Action, and Result."
      : "Senior technical interviewer conducting an adaptive engineering assessment.",
    duration_seconds: Math.max(60, (Number(durationMinutes) || 30) * 60),
    difficulty: mapDifficulty(difficulty),
    competencies,
    rubric,
    questions: normalizedQuestions,
  };
}

export function createEngineSession({
  sessionId,
  interviewType,
  difficulty,
  durationMinutes,
  selectedQuestions,
  targetRole,
  resumeText,
  consentStoreAudio = false,
}) {
  const inlinePack = buildInlineRolePack({
    interviewType,
    difficulty,
    durationMinutes,
    selectedQuestions,
    targetRole,
  });

  const rolePackPath =
    interviewType === "HR" || interviewType === "BEHAVIORAL"
      ? "role_packs/hr_round.yaml"
      : "role_packs/python_dev.yaml";

  const vercelProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "";
  const vercelPreviewUrl = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "";
  const appBase = (
    process.env.APP_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    vercelProdUrl ||
    vercelPreviewUrl ||
    "http://127.0.0.1:3000"
  ).replace(/\/$/, "");

  return engineFetch("/v1/sessions", {
    method: "POST",
    body: JSON.stringify({
      session_id: sessionId,
      ...(inlinePack ? { role_pack: inlinePack, role_pack_path: null } : { role_pack_path: rolePackPath }),
      resume_text: resumeText || null,
      duration_seconds: Math.max(60, (Number(durationMinutes) || 30) * 60),
      webhook_url: `${appBase}/api/interview/webhook`,
      consent_store_audio: Boolean(consentStoreAudio),
    }),
  });
}

export function mintEngineToken(sessionId) {
  return engineFetch(`/v1/sessions/${encodeURIComponent(sessionId)}/token`, {
    method: "POST",
  });
}

export function getEngineReport(sessionId) {
  return engineFetch(`/v1/sessions/${encodeURIComponent(sessionId)}/report`, {
    method: "GET",
  });
}

export function deleteEngineSession(sessionId) {
  return engineFetch(`/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export function analyzeResumeViaEngine({ fileBuffer, mimeType, rawText }) {
  return engineFetch("/v1/analyze/resume", {
    method: "POST",
    body: JSON.stringify({
      raw_text: rawText || null,
      file_base64: fileBuffer ? fileBuffer.toString("base64") : null,
      mime_type: mimeType || null,
    }),
  });
}

export function analyzeJdViaEngine({ fileBuffer, mimeType, rawText }) {
  return engineFetch("/v1/analyze/jd", {
    method: "POST",
    body: JSON.stringify({
      raw_text: rawText || null,
      file_base64: fileBuffer ? fileBuffer.toString("base64") : null,
      mime_type: mimeType || null,
    }),
  });
}

export function generateInterviewPlanViaEngine({
  candidateProfile,
  targetRole,
  resumeAnalysis,
  jdAnalysis,
  skillGap,
}) {
  return engineFetch("/v1/interview-plan/generate", {
    method: "POST",
    body: JSON.stringify({
      candidate_profile: candidateProfile || {},
      target_role: targetRole || {},
      resume_analysis: resumeAnalysis || null,
      jd_analysis: jdAnalysis || null,
      skill_gap: skillGap || null,
    }),
  });
}

export function submitEngineTurn(sessionId, text) {
  return engineFetch(`/v1/sessions/${encodeURIComponent(sessionId)}/turns`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export function verifyWebhookSignature(rawBody, signatureHeader) {
  const secret = process.env.AI_ENGINE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "";
  if (!secret || !signatureHeader) return false;

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  const sigBuf = Buffer.from(signatureHeader, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function mapEngineReportToKnow2Show(report) {
  const overallScore100 = Math.round((Number(report.overall_score) || 0) * 20);
  const turns = Array.isArray(report.turns) ? report.turns : [];

  const mappedTurns = turns.map((turn, idx) => {
    const score100 = Math.round((Number(turn.weighted_score) || 0) * 20);
    const judgeScores = turn.judge_result?.scores || [];
    const missing = turn.judge_result?.missing_points || [];
    const strengths = judgeScores
      .filter((s) => Number(s.score) >= 4)
      .map((s) => `${s.criterion}: "${s.evidence}"`);

    const feedbackParts = judgeScores.map(
      (s) => `${s.criterion} (${s.score}/5): "${s.evidence}"`
    );
    const droppedNote =
      Array.isArray(turn.dropped_criteria) && turn.dropped_criteria.length > 0
        ? ` Dropped ungrounded criteria: ${turn.dropped_criteria.join(", ")}.`
        : "";

    return {
      turnIndex: Number(turn.turn_index ?? idx) + 1,
      questionId: turn.question_id,
      questionText: turn.question_text,
      category: String(turn.competency || "GENERAL").toUpperCase(),
      focusTopic: String(turn.competency || "Core").replace(/_/g, " "),
      candidateAnswer: turn.transcript,
      timeTakenSeconds: 0,
      score: score100,
      feedback:
        (feedbackParts.join(" | ") || "Evaluated against session rubric.") + droppedNote,
      strengths,
      missingConcepts: missing,
      weaknesses: missing,
      isFollowUp: Boolean(turn.is_follow_up),
    };
  });

  const topStrengths = mappedTurns
    .flatMap((t) => t.strengths)
    .slice(0, 4);
  const criticalSkillGaps = Array.from(
    new Set(mappedTurns.flatMap((t) => t.missingConcepts))
  ).slice(0, 4);

  return {
    overallScore: overallScore100,
    transcript: mappedTurns,
    feedbackSummary: {
      overallScore: overallScore100,
      executiveSummary: report.summary || "Interview completed and evaluated.",
      topStrengths,
      criticalSkillGaps,
      competencyScores: report.competency_scores || {},
    },
  };
}
