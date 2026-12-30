import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimiter } from "@/lib/redis";
import { candidateAnswerSubmissionSchema } from "@/lib/validations/adaptiveChat";
import {
  getEngineReport,
  mapEngineReportToKnow2Show,
  submitEngineTurn,
} from "@/lib/aiEngine";

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;

    if (rateLimiter) {
      try {
        const { success } = await rateLimiter.limit(`interview_chat_${userId}`);
        if (!success) {
          return NextResponse.json(
            { error: "Please wait a moment before sending another response." },
            { status: 429 }
          );
        }
      } catch (err) {
        console.warn("Rate limiter warning:", err);
      }
    }

    const body = await req.json();
    const validation = candidateAnswerSubmissionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { sessionId, answerText, isSkipped, timeTakenSeconds } = validation.data;
    const skipped =
      isSkipped || answerText === "[Candidate opted to skip this question]";

    const interviewSession = await prisma.interviewSession.findUnique({
      where: { id: sessionId },
    });

    if (!interviewSession || interviewSession.userId !== userId) {
      return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
    }

    if (interviewSession.status === "COMPLETED") {
      return NextResponse.json(
        { error: "This interview session has already been completed." },
        { status: 400 }
      );
    }

    const submittedText = skipped
      ? "[Candidate opted to skip this question]"
      : answerText;

    const engineResult = await submitEngineTurn(sessionId, submittedText);
    const existingTranscript = Array.isArray(interviewSession.transcript)
      ? interviewSession.transcript
      : [];

    if (engineResult.completed) {
      const report = await getEngineReport(sessionId);
      const mapped = mapEngineReportToKnow2Show(report);

      await prisma.interviewSession.update({
        where: { id: sessionId },
        data: {
          status: "COMPLETED",
          endedAt: new Date(),
          transcript: mapped.transcript,
          overallScore: mapped.overallScore,
          feedbackSummary: mapped.feedbackSummary,
        },
      });

      return NextResponse.json({
        success: true,
        isComplete: true,
        nextQuestion: null,
        transcript: mapped.transcript,
        feedbackSummary: mapped.feedbackSummary,
      });
    }

    const nextQ = engineResult.next_question
      ? {
          id: engineResult.next_question.question_id,
          category: String(engineResult.next_question.competency || "GENERAL").toUpperCase(),
          focusTopic: String(engineResult.next_question.competency || "Core").replace(/_/g, " "),
          difficulty: interviewSession.difficulty || "MEDIUM",
          questionText: engineResult.next_question.text,
          isFollowUp: Boolean(engineResult.next_question.is_follow_up),
        }
      : null;

    const nextIndex = nextQ?.isFollowUp
      ? interviewSession.currentQuestionIndex
      : interviewSession.currentQuestionIndex + 1;

    const updatedTranscript = [
      ...existingTranscript,
      {
        turnIndex: existingTranscript.length + 1,
        questionId: validation.data.questionId,
        candidateAnswer: submittedText,
        timeTakenSeconds: timeTakenSeconds || 0,
        score: null,
        feedback: "Evaluated by AI Engine (full breakdown unlocked on completion).",
      },
    ];

    await prisma.interviewSession.update({
      where: { id: sessionId },
      data: {
        status: "IN_PROGRESS",
        startedAt: interviewSession.startedAt || new Date(),
        currentQuestionIndex: nextIndex,
        transcript: updatedTranscript,
      },
    });

    return NextResponse.json({
      success: true,
      isComplete: false,
      isFollowUp: Boolean(nextQ?.isFollowUp),
      nextQuestion: nextQ,
      currentQuestionIndex: nextIndex,
      transcript: updatedTranscript,
    });
  } catch (error) {
    console.error("Error processing interview chat turn:", error);
    return NextResponse.json(
      { error: error.message || "AI Interview Engine is unavailable." },
      { status: error?.status || 500 }
    );
  }
}
