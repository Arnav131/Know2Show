import { z } from "zod";

// Adaptation Strategies for the Adaptive Interviewer
export const adaptationStrategyEnum = z.enum([
  "ESCALATE",          // Strong answer (Score >= 80) -> Raise difficulty / add scale constraints
  "PROBE_FUNDAMENTALS", // Weak answer (Score < 50) -> Drop down to core foundational concepts
  "FOLLOW_UP",         // Partial/Vague answer (Score 50-79) -> Probe missing concepts specifically
  "PROCEED",           // Clean answer -> Advance directly to next blueprint question
]);

// 1. Multimodal Sub-Schemas
export const analysisMetadataSchema = z.object({
  metricStatus: z.enum(["measured", "estimated", "unavailable"]),
  metricSource: z.enum([
    "gemini",
    "transcript",
    "web_speech_api",
    "web_audio_api",
    "mediapipe_face_pose",
    "pixel_proxy",
    "unavailable",
  ]),
  confidence: z.number().int().min(0).max(100).nullable(),
  note: z.string(),
});

export const nlpAnalysisSchema = z.object({
  correctnessScore: z.number().int().min(0).max(100).nullable(),
  conceptCoveragePct: z.number().int().min(0).max(100).nullable(),
  answerCompletenessPct: z.number().int().min(0).max(100).nullable(),
  relevanceScore: z.number().int().min(0).max(100).nullable(),
  structuralFramework: z.string().nullable(),
  grammarAndClarityScore: z.number().int().min(0).max(100).nullable(),
  vocabularyComplexity: z.enum(["BASIC", "PROFICIENT", "EXPERT"]).nullable(),
  missingKeywords: z.array(z.string()).default([]),
});

const nlpDimensionSchema = nlpAnalysisSchema.extend({
  metadata: analysisMetadataSchema,
});

export const audioTelemetrySchema = z.object({
  voiceActivityDurationSeconds: z.number().nonnegative().nullable(),
  pauseCount: z.number().int().nonnegative().nullable(),
  averagePauseDurationSeconds: z.number().nonnegative().nullable(),
  longestPauseDurationSeconds: z.number().nonnegative().nullable(),
  silenceRatioPct: z.number().int().min(0).max(100).nullable(),
  responseLatencySeconds: z.number().nonnegative().nullable(),
  pitchMedianHz: z.number().positive().nullable(),
  pitchRangeHz: z.number().nonnegative().nullable(),
  volumeVariationPct: z.number().nonnegative().nullable(),
  processingStatus: z.enum(["available", "unavailable", "error"]).optional(),
  hasSamples: z.boolean().optional(),
  metadata: analysisMetadataSchema.optional(),
});

export const speechTelemetrySchema = z.object({
  wordsPerMinute: z.number().int().nonnegative().nullable(),
  fillerWordCount: z.number().int().nonnegative().nullable(),
  fillerWordList: z.array(z.string()).default([]),
  responseLatencySeconds: z.number().nonnegative().nullable(),
  silenceRatioPct: z.number().int().min(0).max(100).nullable(),
  audioFeatures: audioTelemetrySchema.optional(),
  metadata: analysisMetadataSchema.optional(),
});

export const visionTelemetrySchema = z.object({
  centerBrightnessProxy: z.number().min(0).max(255).nullable(),
  frameMotionProxy: z.number().min(0).max(255).nullable(),
  faceDetectedPct: z.number().int().min(0).max(100).nullable(),
  cameraFacingPct: z.number().int().min(0).max(100).nullable(),
  headYawDegrees: z.number().nullable(),
  headRollDegrees: z.number().nullable(),
  headMovementIndex: z.number().min(0).max(100).nullable(),
  expressionActivityPct: z.number().min(0).max(100).nullable(),
  postureAlignmentPct: z.number().min(0).max(100).nullable(),
  bodyMovementIndex: z.number().min(0).max(100).nullable(),
  processingStatus: z
    .enum(["loading", "available", "unavailable", "error"])
    .optional(),
  hasSamples: z.boolean().optional(),
  metadata: analysisMetadataSchema.optional(),
});

export const multimodalAnalysisSchema = z.object({
  nlp: nlpDimensionSchema.nullable(),
  speech: speechTelemetrySchema.optional(),
  vision: visionTelemetrySchema.optional(),
  compositeDeliveryScore: z.number().int().min(0).max(100).nullable(),
});

// 2. Candidate Answer Submission Schema (Client -> API)
export const candidateAnswerSubmissionSchema = z.object({
  sessionId: z.string().min(1, "Session ID is required"),
  questionId: z.string().min(1, "Question ID is required"),
  answerText: z.string().max(12000),
  answerSource: z.enum(["speech_recognition", "typed", "mixed"]).optional().default("typed"),
  isSkipped: z.boolean().optional().default(false),
  timeTakenSeconds: z.number().int().nonnegative().optional().default(0),
  responseDurationSeconds: z.number().nonnegative().nullable().optional().default(null),
  audioDurationSeconds: z.number().nonnegative().optional().default(0),
  speechTelemetry: speechTelemetrySchema.optional(),
  audioTelemetry: audioTelemetrySchema.optional(),
  visionTelemetry: visionTelemetrySchema.optional(),
}).superRefine((data, ctx) => {
  if (!data.isSkipped && data.answerText.trim().length < 3) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["answerText"],
      message: "Answer must be at least 3 characters long",
    });
  }
});

// 3. AI Real-Time Answer Evaluation Schema (Gemini LLM -> Backend)
export const answerEvaluationOutputSchema = z.object({
  score: z.number().int().min(0).max(100),
  feedback: z.string().min(5, "Evaluation feedback is required"),
  strengths: z.array(z.string()).min(1, "At least one strength must be noted"),
  missingConcepts: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  adaptationStrategy: adaptationStrategyEnum,
  followUpQuestion: z.string().nullable().optional(),
  aiSpokenResponse: z.string().min(5, "AI spoken transition response is required"),
  nlpAnalysis: nlpAnalysisSchema.optional(),
  evaluationSource: z.enum(["gemini", "fallback"]).optional(),
});

// 4. Transcript Turn Schema (Database Persisted Item)
export const transcriptTurnSchema = z.object({
  turnIndex: z.number().int().positive(),
  questionId: z.string(),
  questionText: z.string(),
  category: z.string(),
  focusTopic: z.string().optional(),
  difficulty: z.string().optional(),
  candidateAnswer: z.string(),
  answerSource: z.enum(["speech_recognition", "typed", "mixed", "skipped"]).optional(),
  evaluationStatus: z.enum(["evaluated", "skipped", "unavailable"]).optional(),
  timeTakenSeconds: z.number().optional(),
  score: z.number().int().min(0).max(100).nullable(),
  feedback: z.string(),
  strengths: z.array(z.string()),
  missingConcepts: z.array(z.string()),
  weaknesses: z.array(z.string()),
  adaptationStrategy: adaptationStrategyEnum,
  followUpQuestion: z.string().nullable().optional(),
  aiSpokenResponse: z.string(),
  nlpAnalysis: nlpAnalysisSchema.nullable().optional(),
  multimodalAnalysis: multimodalAnalysisSchema.optional(),
  timestamp: z.string().datetime(),
});

// 5. Final Session Completion Summary Schema
export const sessionFeedbackSummarySchema = z.object({
  overallScore: z.number().int().min(0).max(100).nullable(),
  scoringMethod: z.literal("evaluated_turn_average"),
  totalQuestionsAnswered: z.number().int().nonnegative(),
  questionsSkipped: z.number().int().nonnegative(),
  evaluationUnavailableCount: z.number().int().nonnegative(),
  performanceLevel: z.enum(["EXEMPLARY", "STRONG", "NEEDS_IMPROVEMENT", "UNSATISFACTORY", "UNRATED"]),
  summaryHeadline: z.string(),
  executiveSummary: z.string(),
  topStrengths: z.array(z.string()),
  criticalSkillGaps: z.array(z.string()),
  recommendedActionPlan: z.array(z.string()).min(1),
});
