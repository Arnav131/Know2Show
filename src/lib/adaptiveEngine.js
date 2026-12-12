import { ai, callGeminiWithRetry } from "./gemini";
import { answerEvaluationOutputSchema, sessionFeedbackSummarySchema } from "./validations/adaptiveChat";

const ADAPTIVE_EVALUATION_SYSTEM_PROMPT = `
You are an elite, highly experienced Lead Technical Interviewer and Hiring Manager for top-tier tech companies (FAANG, High-Growth Startups).
Your task is to analyze the candidate's answer to an interview question in real-time across multiple NLP / Text dimensions and decide the optimal adaptive interviewing strategy.

Evaluation Rules:
1. Compare the candidate's response specifically against the provided question's 'expectedConcepts' and 'evaluationRubric'.
2. Perform Dimensional NLP Assessment (0-100 scores):
   - 'correctnessScore': Technical validity, accuracy, and trade-off awareness (0-100).
   - 'conceptCoveragePct': Percentage of expected concepts supported by the response (0-100).
   - 'answerCompletenessPct': How fully the answer addressed every part of the question (0-100), distinct from concept coverage.
   - 'relevanceScore': Direct alignment with what was specifically asked, without dodging (0-100).
   - 'structuralFramework': Framework used by candidate (e.g. 'STAR Method', 'Problem-Solution-Tradeoff', 'First-Principles', 'Direct Technical Explanation', 'Unstructured').
   - 'grammarAndClarityScore': Articulation, linguistic coherence, and conciseness (0-100).
   - 'vocabularyComplexity': Complexity tier ('BASIC', 'PROFICIENT', or 'EXPERT').
   - 'missingKeywords': Specific expected concepts/terms omitted by the candidate.
3. Determine Overall Turn Score from 0 to 100:
   - 80-100 (Excellent): Clear, structured, correct, touched upon key expected concepts, addressed trade-offs.
   - 50-79 (Average/Partial): Correct direction, but missed critical concepts, lacked depth, or was slightly ambiguous.
   - 0-49 (Poor/Flawed): Factually incorrect, missed foundational principles, or gave a non-viable answer.
4. Determine the Adaptation Strategy:
   - If Score >= 80: 'ESCALATE'. Generate a follow-up pushing for higher scale, edge-cases, or architectural constraints.
   - If Score < 50: 'PROBE_FUNDAMENTALS'. Target the single most important missing concept and ask a simpler fundamental question.
   - If Score 50-79: 'FOLLOW_UP'. Ask a specific clarifying follow-up probing the concepts they omitted.
   - If the candidate fully exhausted this topic and another question is preferred: 'PROCEED'.
5. Provide 'aiSpokenResponse': A natural, polite, spoken 1-to-2 sentence verbal transition that an interviewer would say out loud before asking the next question or follow-up.

Output must strictly follow the JSON schema.
`;

const ADAPTIVE_EVALUATION_JSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    score: { type: "INTEGER" },
    feedback: { type: "STRING" },
    strengths: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    missingConcepts: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    weaknesses: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    adaptationStrategy: {
      type: "STRING",
      enum: ["ESCALATE", "PROBE_FUNDAMENTALS", "FOLLOW_UP", "PROCEED"],
    },
    followUpQuestion: { type: "STRING" },
    aiSpokenResponse: { type: "STRING" },
    nlpAnalysis: {
      type: "OBJECT",
      properties: {
        correctnessScore: { type: "INTEGER" },
        conceptCoveragePct: { type: "INTEGER" },
        answerCompletenessPct: { type: "INTEGER" },
        relevanceScore: { type: "INTEGER" },
        structuralFramework: { type: "STRING" },
        grammarAndClarityScore: { type: "INTEGER" },
        vocabularyComplexity: {
          type: "STRING",
          enum: ["BASIC", "PROFICIENT", "EXPERT"],
        },
        missingKeywords: {
          type: "ARRAY",
          items: { type: "STRING" },
        },
      },
      required: [
        "correctnessScore",
        "conceptCoveragePct",
        "answerCompletenessPct",
        "relevanceScore",
        "structuralFramework",
        "grammarAndClarityScore",
        "vocabularyComplexity",
        "missingKeywords",
      ],
    },
  },
  required: [
    "score",
    "feedback",
    "strengths",
    "missingConcepts",
    "weaknesses",
    "adaptationStrategy",
    "aiSpokenResponse",
    "nlpAnalysis",
  ],
};

/**
 * Evaluates candidate answer in real-time and produces adaptive turn strategy
 */
export async function evaluateCandidateAnswer({
  currentQuestion,
  candidateAnswer,
  interviewType = "MIXED",
  difficulty = "MEDIUM",
  targetRole = null,
  previousTurns = [],
}) {
  try {
    const promptContext = `
TARGET ROLE SPECIFICATION:
- Role: ${targetRole?.roleTitle || "Software Engineer"}
- Company Type: ${targetRole?.companyType || "Technology"}
- Seniority Level: ${targetRole?.seniorityLevel || "MID"}
- Round Type: ${interviewType}
- Target Difficulty: ${difficulty}

CURRENT QUESTION CONTEXT:
- Category: ${currentQuestion.category}
- Focus Topic: ${currentQuestion.focusTopic || "Core Concepts"}
- Question: "${currentQuestion.questionText}"
- Expected Concepts & Keywords: ${JSON.stringify(currentQuestion.expectedConcepts || [])}
- Evaluation Rubric: ${JSON.stringify(currentQuestion.evaluationRubric || {})}

CANDIDATE'S SUBMITTED ANSWER:
"${candidateAnswer}"

PREVIOUS EVALUATED TURNS IN THIS SESSION:
${previousTurns.filter((turn) => turn.evaluationStatus === "evaluated").slice(-2).map((t, idx) => `Turn ${idx + 1}: Q: "${t.questionText}" -> Answered with score ${t.score}/100`).join("\n") || "No evaluated turns yet."}

Evaluate the candidate's answer against the expected concepts and rubrics now.
`;

    const modelName = process.env.GEMINI_MODEL || "gemini-3.6-flash";
    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: modelName,
        contents: promptContext,
        config: {
          systemInstruction: ADAPTIVE_EVALUATION_SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseSchema: ADAPTIVE_EVALUATION_JSON_SCHEMA,
          temperature: 0.3,
        },
      })
    );

    const parsedJson = JSON.parse(response.text.trim());
    const validated = answerEvaluationOutputSchema.safeParse(parsedJson);

    if (validated.success) {
      return { ...validated.data, evaluationSource: "gemini" };
    }

    console.warn("Schema validation failed for evaluation:", validated.error);
    throw new Error("AI evaluation response did not match the required schema.");
  } catch (error) {
    console.error("Adaptive evaluation error:", error);
    // Safe deterministic fallback if Gemini call encounters an issue
    return {
      score: null,
      feedback: "Answer recorded, but AI evaluation was unavailable and this turn was not scored.",
      strengths: [],
      missingConcepts: [],
      weaknesses: [],
      adaptationStrategy: "PROCEED",
      followUpQuestion: null,
      aiSpokenResponse: "Thank you for that explanation. Let's move on to the next question.",
      evaluationSource: "fallback",
      nlpAnalysis: null,
    };
  }
}

/**
 * Generates final executive feedback summary upon interview completion
 */
export async function generateExecutiveSessionSummary({ session, allTurns, targetRole }) {
  const turns = Array.isArray(allTurns) ? allTurns : [];
  const evaluatedTurns = turns.filter(
    (turn) =>
      turn.evaluationStatus !== "skipped" &&
      turn.answerSource !== "skipped" &&
      turn.candidateAnswer !== "[Candidate opted to skip this question]" &&
      turn.candidateAnswer !== "[Candidate skipped this question]" &&
      Number.isFinite(turn.score) &&
      (turn.evaluationStatus === "evaluated" ||
        turn.multimodalAnalysis?.nlp?.metadata?.metricSource === "gemini")
  );
  const skippedCount = turns.filter(
    (turn) =>
      turn.evaluationStatus === "skipped" ||
      turn.answerSource === "skipped" ||
      turn.candidateAnswer === "[Candidate opted to skip this question]" ||
      turn.candidateAnswer === "[Candidate skipped this question]"
  ).length;
  const unavailableCount = turns.filter(
    (turn) => turn.evaluationStatus === "unavailable"
  ).length;
  const overallScore =
    evaluatedTurns.length > 0
      ? Math.round(
          evaluatedTurns.reduce((sum, turn) => sum + turn.score, 0) /
            evaluatedTurns.length
        )
      : null;
  const performanceLevel =
    overallScore == null
      ? "UNRATED"
      : overallScore >= 90
      ? "EXEMPLARY"
      : overallScore >= 80
      ? "STRONG"
      : overallScore >= 60
      ? "NEEDS_IMPROVEMENT"
      : "UNSATISFACTORY";

  const scoreSummary = {
    overallScore,
    scoringMethod: "evaluated_turn_average",
    totalQuestionsAnswered: evaluatedTurns.length,
    questionsSkipped: skippedCount,
    evaluationUnavailableCount: unavailableCount,
    performanceLevel,
  };

  try {
    if (evaluatedTurns.length === 0) {
      return {
        ...scoreSummary,
        summaryHeadline: "Interview Completed — Not Scored",
        executiveSummary:
          "No valid AI-evaluated answers were available, so an overall score could not be calculated.",
        topStrengths: [],
        criticalSkillGaps: [],
        recommendedActionPlan: [
          "Complete at least one answer that receives a valid AI evaluation to generate a scored report.",
        ],
      };
    }

    const summaryPrompt = `
You are an interview coach. Summarize only the valid AI-evaluated answers below.
Do not infer a score or comment on skipped or unevaluated turns.

TARGET ROLE:
- Role: ${targetRole?.roleTitle || "Software Engineer"}
- Target Difficulty: ${session.difficulty}
- Interview Type: ${session.interviewType}
- Skipped turns: ${skippedCount}
- Turns unavailable for evaluation: ${unavailableCount}

VALID EVALUATED TURNS (${evaluatedTurns.length}):
${evaluatedTurns
  .map(
    (t, idx) => `
Question ${idx + 1} [${t.category}]: "${t.questionText}"
Candidate Answer: "${t.candidateAnswer}"
Score: ${t.score}/100
Strengths: ${JSON.stringify(t.strengths)}
Missing Concepts: ${JSON.stringify(t.missingConcepts)}
`
  )
  .join("\n")}

Compute actionable narrative feedback. The application calculates the overall score separately.
`;

    const SUMMARY_SCHEMA = {
      type: "OBJECT",
      properties: {
        overallScore: { type: "INTEGER" },
        scoringMethod: {
          type: "STRING",
          enum: ["evaluated_turn_average"],
        },
        totalQuestionsAnswered: { type: "INTEGER" },
        questionsSkipped: { type: "INTEGER" },
        evaluationUnavailableCount: { type: "INTEGER" },
        performanceLevel: {
          type: "STRING",
          enum: ["EXEMPLARY", "STRONG", "NEEDS_IMPROVEMENT", "UNSATISFACTORY", "UNRATED"],
        },
        summaryHeadline: { type: "STRING" },
        executiveSummary: { type: "STRING" },
        topStrengths: {
          type: "ARRAY",
          items: { type: "STRING" },
        },
        criticalSkillGaps: {
          type: "ARRAY",
          items: { type: "STRING" },
        },
        recommendedActionPlan: {
          type: "ARRAY",
          items: { type: "STRING" },
        },
      },
      required: [
        "overallScore",
        "scoringMethod",
        "totalQuestionsAnswered",
        "questionsSkipped",
        "evaluationUnavailableCount",
        "performanceLevel",
        "summaryHeadline",
        "executiveSummary",
        "topStrengths",
        "criticalSkillGaps",
        "recommendedActionPlan",
      ],
    };

    const modelName = process.env.GEMINI_MODEL || "gemini-3.6-flash";
    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: modelName,
        contents: summaryPrompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: SUMMARY_SCHEMA,
          temperature: 0.2,
        },
      })
    );

    const parsed = JSON.parse(response.text.trim());
    const validated = sessionFeedbackSummarySchema.safeParse(parsed);
    if (!validated.success) {
      console.warn("Schema validation failed for session summary:", validated.error);
      throw new Error("AI session summary did not match the required schema.");
    }

    return { ...validated.data, ...scoreSummary };
  } catch (err) {
    console.error("Executive summary generation error:", err);

    if (evaluatedTurns.length === 0) {
      return {
        ...scoreSummary,
        summaryHeadline: "Interview Completed — Not Scored",
        executiveSummary:
          "No valid AI-evaluated answers were available, so an overall score could not be calculated.",
        topStrengths: [],
        criticalSkillGaps: [],
        recommendedActionPlan: [
          "Complete at least one answer that receives a valid AI evaluation to generate a scored report.",
        ],
      };
    }

    return {
      ...scoreSummary,
      summaryHeadline: "Interview Session Completed",
      executiveSummary: `Completed ${evaluatedTurns.length} evaluated answers with an average score of ${overallScore}%.`,
      topStrengths: evaluatedTurns.flatMap((t) => t.strengths || []).slice(0, 4),
      criticalSkillGaps: evaluatedTurns
        .flatMap((t) => t.missingConcepts || [])
        .slice(0, 4),
      recommendedActionPlan: ["Review identified missing concepts before onsite rounds."],
    };
  }
}
