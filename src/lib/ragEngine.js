import { ai, callGeminiWithRetry } from "./gemini";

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
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const resolvedProfile = profile || candidateProfile;
  const effectiveSkillGap = jdAnalysis?.skillGap || skillGap || null;

  // Compile RAG Context
  const candidateSeniority =
    resolvedProfile?.seniorityLevel || resumeAnalysis?.seniorityLevel || "MID";
  const candidateYearsExp =
    resolvedProfile?.experienceYears ?? resumeAnalysis?.totalYearsExp ?? 2;
  const categorizedSkills = Array.isArray(resumeAnalysis?.skills)
    ? resumeAnalysis.skills.flatMap((cat) => (Array.isArray(cat?.items) ? cat.items : []))
    : [];
  const candidateSkills = Array.from(
    new Set([
      ...(resolvedProfile?.skills || []),
      ...(resumeAnalysis?.technologies || []),
      ...categorizedSkills,
    ])
  ).join(", ");
  const candidateProjects = (resumeAnalysis?.projects || [])
    .map((p) => `${p.title}: ${p.description}`)
    .join(" | ");
  const candidateExperience = (resumeAnalysis?.experience || [])
    .map((e) => `${e.role || "Engineer"} at ${e.company || "Company"}: ${e.description || ""}`)
    .slice(0, 4)
    .join(" | ");

  const roleTitle = targetRole?.roleTitle || "Software Engineer";
  const companyType = targetRole?.companyType || "FAANG";
  const difficulty = targetRole?.difficulty || "MEDIUM";
  const focusTopics = Array.from(
    new Set([...(targetRole?.focusTopics || []), ...overrideFocusTopics])
  ).join(", ");

  const requiredTechs = jdAnalysis?.requiredTechnologies?.join(", ") || "General Engineering";
  const missingCriticalSkills =
    effectiveSkillGap?.missingCriticalSkills?.join(", ") || "None identified";
  const matchedSkills = effectiveSkillGap?.matchingSkills?.join(", ") || "General Stack";

  const trimmedExcluded = Array.from(
    new Set((excludeQuestions || []).map((q) => String(q || "").trim()).filter(Boolean))
  ).slice(0, 20);
  const exclusionSection =
    trimmedExcluded.length > 0
      ? `\n--- PREVIOUSLY ASKED QUESTIONS (DO NOT REPEAT OR PARAPHRASE) ---\n${trimmedExcluded
          .map((q, idx) => `${idx + 1}. ${q}`)
          .join("\n")}\nYou MUST generate completely fresh questions covering different concepts, scenarios, and angles than any item above.\n`
      : "";

  const normalizedType = String(sessionType || "MIXED").toUpperCase();
  const targetCount =
    typeof questionCount === "number" && questionCount >= 3 ? Math.min(questionCount, 10) : 6;
  const sessionMixGuidance =
    normalizedType === "BEHAVIORAL" || normalizedType === "HR"
      ? `Generate ${targetCount} BEHAVIORAL / culture-fit STAR questions tailored to the candidate's past projects and role expectations (avoid algorithm puzzles).`
      : normalizedType === "TECHNICAL"
        ? `Generate ${targetCount} TECHNICAL, SYSTEM_DESIGN, and GAP_PROBING questions deeply grounded in the candidate's stack (${candidateSkills || "General Engineering"}) and missing skills (${missingCriticalSkills}).`
        : `Generate a balanced ${targetCount}-question blueprint across TECHNICAL, SYSTEM_DESIGN, GAP_PROBING, and BEHAVIORAL categories. Ensure at least 1-2 questions specifically probe the candidate's missing critical skills (${missingCriticalSkills}).`;

  const userContextPrompt = `
Generate a Personalized Mock Interview Plan for this Candidate (Session Type: ${normalizedType}):

--- CANDIDATE PROFILE ---
- Headline: ${resolvedProfile?.headline || resumeAnalysis?.headline || roleTitle}
- Seniority Level: ${candidateSeniority} (${candidateYearsExp} years experience)
- Primary Skills & Stack: ${candidateSkills || "Full-Stack Software Engineering"}
- Work Experience Highlights: ${candidateExperience || "Not specified"}
- Key Highlighted Projects: ${candidateProjects || "Not specified"}

--- TARGET ROLE & GOAL ---
- Target Role Title: ${roleTitle}
- Target Company Type: ${companyType} (Calibrate question style to this culture)
- Overall Target Difficulty: ${difficulty}
- Primary Focus Topics: ${focusTopics || "System Design, Algorithms, Web Architecture"}

--- JOB SPECIFICATION & SKILL GAP CONTEXT ---
- Required Technologies for Job: ${requiredTechs}
- Matched Strengths: ${matchedSkills}
- MISSING CRITICAL SKILLS (MUST PROBE IN GAP_PROBING QUESTIONS): ${missingCriticalSkills}
${exclusionSection}
${sessionMixGuidance}
`;

  const modelName = process.env.GEMINI_MODEL || "gemini-3.6-flash";

  const response = await callGeminiWithRetry(() =>
    ai.models.generateContent({
      model: modelName,
      contents: [{ text: userContextPrompt }],
      config: {
        systemInstruction: RAG_PLAN_SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: INTERVIEW_PLAN_JSON_SCHEMA,
        temperature: 0.65,
      },
    })
  );

  const responseText = response.text;
  if (!responseText) {
    throw new Error("Empty response received from Gemini RAG engine.");
  }

  try {
    const parsedPlan = JSON.parse(responseText);
    return parsedPlan;
  } catch (err) {
    console.error("Failed to parse RAG Interview Plan JSON output:", responseText);
    throw new Error("Invalid JSON structure returned by RAG engine.");
  }
}
