import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimiter } from "@/lib/redis";
import { createInterviewSessionSchema } from "@/lib/validations/interviewSession";
import { generatePersonalizedInterviewPlan } from "@/lib/ragEngine";
import { createEngineSession, getEngineWsUrl } from "@/lib/aiEngine";
function shuffleArray(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildFallbackResumeText(profile) {
  if (!profile) return "";
  if (profile.resumeAnalysis?.rawText && profile.resumeAnalysis.rawText.trim()) {
    return profile.resumeAnalysis.rawText;
  }
  const parts = [];
  if (profile.headline) parts.push(`Headline: ${profile.headline}`);
  if (profile.bio) parts.push(`Bio: ${profile.bio}`);
  if (Array.isArray(profile.skills) && profile.skills.length > 0) {
    parts.push(`Skills: ${profile.skills.join(", ")}`);
  }
  const ra = profile.resumeAnalysis;
  if (ra) {
    if (Array.isArray(ra.technologies) && ra.technologies.length > 0) {
      parts.push(`Technologies: ${ra.technologies.join(", ")}`);
    }
    if (Array.isArray(ra.projects) && ra.projects.length > 0) {
      parts.push(
        `Projects: ${ra.projects.map((p) => `${p.title}: ${p.description}`).join(" | ")}`
      );
    }
  }
  return parts.join("\n");
}

// Helper to filter, exclude prior questions, and select questions for this run
function selectQuestionsForSession(
  allQuestions = [],
  interviewType = "MIXED",
  count = 5,
  excludeQuestionTexts = new Set()
) {
  if (!allQuestions || allQuestions.length === 0) return [];

  let categoryPool = [];
  switch (interviewType) {
    case "TECHNICAL":
      categoryPool = allQuestions.filter(
        (q) =>
          q.category === "TECHNICAL" ||
          q.category === "GAP_PROBING" ||
          q.category === "SYSTEM_DESIGN"
      );
      break;

    case "BEHAVIORAL":
    case "HR":
      categoryPool = allQuestions.filter((q) => q.category === "BEHAVIORAL");
      break;

    case "MIXED":
    default:
      categoryPool = [...allQuestions];
      break;
  }

  const normalizedExcluded = new Set(
    Array.from(excludeQuestionTexts || []).map((t) => String(t).trim().toLowerCase())
  );

  // Prefer unseen questions first, then fall back to remaining matching questions if needed
  const unseenPool = shuffleArray(
    categoryPool.filter(
      (q) => !normalizedExcluded.has(String(q.questionText || "").trim().toLowerCase())
    )
  );
  const seenPool = shuffleArray(
    categoryPool.filter((q) =>
      normalizedExcluded.has(String(q.questionText || "").trim().toLowerCase())
    )
  );
  let selected = [...unseenPool, ...seenPool];

  // If category pool is empty/too small, supplement only for MIXED/TECHNICAL; avoid dumping DOM coding questions into BEHAVIORAL unless completely empty
  if (selected.length < count) {
    const existingIds = new Set(selected.map((q) => q.id));
    if (interviewType !== "BEHAVIORAL" && interviewType !== "HR") {
      const remaining = shuffleArray(allQuestions.filter((q) => !existingIds.has(q.id)));
      selected = [...selected, ...remaining];
    } else if (selected.length === 0) {
      selected = shuffleArray(allQuestions);
    }
  }

  // Slice to requested count and re-index order
  return selected.slice(0, count).map((q, idx) => ({
    ...q,
    order: idx + 1,
  }));
}

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in to configure an interview session." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    // Rate Limiting
    if (rateLimiter) {
      try {
        const { success } = await rateLimiter.limit(`session_create_${userId}`);
        if (!success) {
          return NextResponse.json(
            { error: "Rate limit exceeded. Please wait a moment before configuring another session." },
            { status: 429 }
          );
        }
      } catch (err) {
        console.warn("Rate limiter warning:", err);
      }
    }

    const body = await req.json();
    const validation = createInterviewSessionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const {
      targetRoleId,
      interviewType,
      difficulty,
      questionCount,
      totalDurationMinutes,
      enableVideo,
      enableAudio,
      customFocusTopics,
    } = validation.data;

    // Retrieve candidate profile, target role, and existing interview plan
    const profile = await prisma.profile.findUnique({
      where: { userId },
      include: {
        targetRole: {
          include: {
            jdAnalysis: true,
            interviewPlan: true,
          },
        },
        resumeAnalysis: true,
      },
    });

    if (!profile) {
      return NextResponse.json(
        { error: "Profile not found. Please complete candidate onboarding first." },
        { status: 404 }
      );
    }

    const cachedQuestions = profile.targetRole?.interviewPlan?.questions || [];

    // Gather recently asked question texts to guarantee fresh non-repeating sessions
    const recentSessions = await prisma.interviewSession.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { selectedQuestions: true },
    });
    const recentQuestionTexts = Array.from(
      new Set(
        recentSessions.flatMap((s) =>
          Array.isArray(s.selectedQuestions)
            ? s.selectedQuestions.map((q) => q?.questionText).filter(Boolean)
            : []
        )
      )
    );

    let rawQuestions = cachedQuestions;
    const effectiveDifficulty = difficulty || profile.targetRole?.difficulty || "MEDIUM";

    if (profile.targetRole) {
      try {
        const generatedPlan = await generatePersonalizedInterviewPlan({
          profile,
          targetRole: {
            ...profile.targetRole,
            difficulty: effectiveDifficulty,
          },
          resumeAnalysis: profile.resumeAnalysis,
          jdAnalysis: profile.targetRole.jdAnalysis,
          skillGap: profile.targetRole.jdAnalysis?.skillGap || null,
          overrideFocusTopics: customFocusTopics || [],
          excludeQuestions: recentQuestionTexts,
          sessionType: interviewType,
          questionCount: Math.max(questionCount, 5),
        });

        if (generatedPlan?.questions?.length > 0) {
          rawQuestions = generatedPlan.questions;
          // Persist/refresh default InterviewPlan when running default MIXED session or when none existed yet
          if (
            cachedQuestions.length === 0 ||
            (interviewType === "MIXED" && (!customFocusTopics || customFocusTopics.length === 0))
          ) {
            await prisma.interviewPlan.upsert({
              where: { targetRoleId: profile.targetRole.id },
              update: {
                title: generatedPlan.title,
                difficulty: generatedPlan.difficulty || effectiveDifficulty,
                summary: generatedPlan.summary,
                questions: generatedPlan.questions,
              },
              create: {
                targetRoleId: profile.targetRole.id,
                title: generatedPlan.title,
                difficulty: generatedPlan.difficulty || effectiveDifficulty,
                summary: generatedPlan.summary,
                questions: generatedPlan.questions,
              },
            });
          }
        }
      } catch (planErr) {
        console.warn(
          "Fresh session plan generation failed, falling back to cached InterviewPlan:",
          planErr?.message
        );
      }
    }

    // Filter, exclude previously asked texts, and select questions tailored to this session
    const selectedQuestions = selectQuestionsForSession(
      rawQuestions,
      interviewType,
      questionCount,
      new Set(recentQuestionTexts)
    );

    // Create persistent InterviewSession record
    const newSession = await prisma.interviewSession.create({
      data: {
        userId,
        targetRoleId: targetRoleId || profile.targetRole?.id || null,
        interviewType,
        difficulty: effectiveDifficulty,
        questionCount,
        totalDurationMinutes,
        enableVideo,
        enableAudio,
        status: "INITIALIZED",
        selectedQuestions,
      },
    });

    let engineSession;
    try {
      engineSession = await createEngineSession({
        sessionId: newSession.id,
        interviewType,
        difficulty: effectiveDifficulty,
        durationMinutes: totalDurationMinutes,
        selectedQuestions,
        targetRole: profile.targetRole,
        resumeText: buildFallbackResumeText(profile),
        consentStoreAudio: false,
      });
    } catch (engineErr) {
      await prisma.interviewSession.delete({ where: { id: newSession.id } }).catch(() => {});
      return NextResponse.json(
        {
          error:
            engineErr.message ||
            "AI Interview Engine is unavailable. Ensure uvicorn is running on AI_ENGINE_URL.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Interview session configured and initialized successfully!",
      sessionId: newSession.id,
      session: newSession,
      wsUrl: getEngineWsUrl(engineSession.ws_url),
      sessionToken: engineSession.session_token,
      firstQuestion: engineSession.first_question,
    });
  } catch (error) {
    console.error("Error creating interview session:", error);
    return NextResponse.json(
      { error: error.message || "Failed to initialize interview session." },
      { status: 500 }
    );
  }
}

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get("id");

    if (sessionId) {
      const interviewSession = await prisma.interviewSession.findUnique({
        where: { id: sessionId },
      });

      if (!interviewSession || interviewSession.userId !== session.user.id) {
        return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
      }

      return NextResponse.json({ success: true, session: interviewSession });
    }

    // Otherwise list user's past sessions
    const sessions = await prisma.interviewSession.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    return NextResponse.json({ success: true, sessions });
  } catch (error) {
    console.error("Error fetching interview sessions:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
