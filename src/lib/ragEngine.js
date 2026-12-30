import { generateInterviewPlanViaEngine } from "./aiEngine";

const RAG_PLAN_SYSTEM_INSTRUCTION = `
You are an elite Lead Interviewer and Technical Assessment Architect for top software engineering companies (FAANG, High-Growth Startups, Enterprise Tech).
Your task is to generate a highly personalized, rigorous 5-to-8 question Interview Plan blueprint tailored specifically to the candidate's profile, target role, and identified skill gaps.

Blueprint Requirements:
1. Question Balance: Generate 5 to 8 questions divided across 4 categories:
   - TECHNICAL: Deep-dive questions into core languages, frameworks, and engineering fundamentals.
   - GAP_PROBING: Target questions specifically designed to probe identified missing/unverified skills from the candidate's skill gap radar!
   - SYSTEM_DESIGN: Scalability, architecture, data modeling, API design, or state architecture questions.
   - BEHAVIORAL: Leadership, conflict resolution, or past project trade-offs (STAR method).
2. For EACH Question, provide:
   - id: Unique identifier (e.g., "q1", "q2").
   - order: Question number (1, 2, 3...).
   - category: One of TECHNICAL, SYSTEM_DESIGN, GAP_PROBING, BEHAVIORAL.
   - questionText: The exact, scenario-based question text.
   - focusTopic: Specific technical or behavioral topic being evaluated.
   - difficulty: Difficulty level (EASY, MEDIUM, HARD, FAANG_LEVEL).
   - expectedConcepts: 3-5 specific technical concepts or terms the candidate MUST touch upon for a full score.
   - evaluationRubric: Concrete criteria for "poor" (failing answer), "average" (passing answer), and "excellent" (top 5% answer).
   - hint: Helpful guidance for the candidate if stuck.

Output must strictly match the JSON schema.
`;

const INTERVIEW_PLAN_JSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    difficulty: {
      type: "STRING",
      enum: ["EASY", "MEDIUM", "HARD", "FAANG_LEVEL"],
    },
    summary: { type: "STRING" },
    questions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          order: { type: "INTEGER" },
          category: {
            type: "STRING",
            enum: ["TECHNICAL", "SYSTEM_DESIGN", "GAP_PROBING", "BEHAVIORAL"],
          },
          questionText: { type: "STRING" },
          focusTopic: { type: "STRING" },
          difficulty: {
            type: "STRING",
            enum: ["EASY", "MEDIUM", "HARD", "FAANG_LEVEL"],
          },
          expectedConcepts: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
          evaluationRubric: {
            type: "OBJECT",
            properties: {
              poor: { type: "STRING" },
              average: { type: "STRING" },
              excellent: { type: "STRING" },
            },
            required: ["poor", "average", "excellent"],
          },
          hint: { type: "STRING" },
        },
        required: [
          "id",
          "order",
          "category",
          "questionText",
          "focusTopic",
          "difficulty",
          "expectedConcepts",
          "evaluationRubric",
        ],
      },
    },
  },
  required: ["title", "difficulty", "summary", "questions"],
};

/**
 * Synthesizes candidate background, target role, JD requirements, and skill gaps into a structured Interview Plan.
 */
export async function generatePersonalizedInterviewPlan({
  profile,
  candidateProfile,
  targetRole,
  resumeAnalysis,
  jdAnalysis,
  skillGap = null,
  overrideFocusTopics = [],
  excludeQuestions = [],
  sessionType = "MIXED",
  questionCount = null,
}) {
  const resolvedProfile = profile || candidateProfile;
  const effectiveSkillGap = jdAnalysis?.skillGap || skillGap || null;

  return generateInterviewPlanViaEngine({
    candidateProfile: resolvedProfile || {},
    targetRole: {
      ...(targetRole || {}),
      overrideFocusTopics,
      excludeQuestions,
      sessionType,
      questionCount,
    },
    resumeAnalysis,
    jdAnalysis,
    skillGap: effectiveSkillGap,
  });
}
