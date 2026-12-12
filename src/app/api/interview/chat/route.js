import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimiter } from "@/lib/redis";
import { candidateAnswerSubmissionSchema } from "@/lib/validations/adaptiveChat";
import {
  evaluateCandidateAnswer,
  generateExecutiveSessionSummary,
} from "@/lib/adaptiveEngine";
import { generateSpeechTelemetry } from "@/lib/multimodal/speechTelemetry";

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;

    // Rate Limiter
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

    const {
      sessionId,
      questionId,
      answerText,
      answerSource,
      isSkipped,
      timeTakenSeconds,
      responseDurationSeconds,
      audioTelemetry,
      visionTelemetry,
    } = validation.data;
    const skipped =
      isSkipped || answerText === "[Candidate opted to skip this question]";

    // Fetch the active InterviewSession
    const interviewSession = await prisma.interviewSession.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          include: {
            profile: {
              include: {
                targetRole: true,
              },
            },
          },
        },
      },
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

    const selectedQuestions = Array.isArray(interviewSession.selectedQuestions)
      ? interviewSession.selectedQuestions
      : [];

    const existingTranscript = Array.isArray(interviewSession.transcript)
      ? interviewSession.transcript
      : [];

    const lastTurn = existingTranscript[existingTranscript.length - 1] || null;
    const isAnsweringFollowUp =
      Boolean(lastTurn?.followUpQuestion) &&
      (questionId.includes("followup") || questionId === `${lastTurn.questionId}_followup`);

    let currentQuestion;

    if (isAnsweringFollowUp) {
      // Reconstruct dynamic question context from the previous turn's follow-up prompt
      currentQuestion = {
        id: questionId,
        category: lastTurn.category || "TECHNICAL",
        focusTopic: lastTurn.focusTopic || "Deep-Dive",
        difficulty: lastTurn.difficulty || interviewSession.difficulty,
        questionText: lastTurn.followUpQuestion,
        expectedConcepts: lastTurn.missingConcepts || [],
        evaluationRubric: {},
        isFollowUp: true,
      };
    } else {
      // Standard blueprint question lookup
      currentQuestion =
        selectedQuestions.find((q) => q.id === questionId) ||
        selectedQuestions[interviewSession.currentQuestionIndex] || {
          id: questionId,
          category: "TECHNICAL",
          questionText: "Please explain your technical approach.",
          expectedConcepts: [],
          evaluationRubric: {},
        };
    }

    const targetRole = interviewSession.user?.profile?.targetRole || null;

    // Evaluate answer with Real-Time Adaptive Engine
    const evaluation = skipped
      ? null
      : await evaluateCandidateAnswer({
          currentQuestion,
          candidateAnswer: answerText,
          interviewType: interviewSession.interviewType,
          difficulty: interviewSession.difficulty,
          targetRole,
          previousTurns: existingTranscript,
        });
    const evaluationSucceeded =
      !skipped && evaluation?.evaluationSource === "gemini";
    const nlpAnalysis = evaluationSucceeded ? evaluation.nlpAnalysis || null : null;
    const nlpEvaluationSucceeded = evaluationSucceeded && nlpAnalysis !== null;
    const nlpMetadata = {
      metricStatus: nlpEvaluationSucceeded ? "estimated" : "unavailable",
      metricSource: nlpEvaluationSucceeded ? "gemini" : "unavailable",
      confidence: null,
      note: skipped
        ? "This question was skipped and was not evaluated."
        : nlpEvaluationSucceeded
        ? "AI-generated rubric-based estimates; not independently calibrated."
        : evaluationSucceeded
        ? "Turn score was generated, but dimensional NLP metrics were not returned."
        : "AI evaluation failed; no assessment score was recorded.",
    };

    const audioHasSamples =
      !skipped &&
      audioTelemetry?.hasSamples === true &&
      [
        audioTelemetry.voiceActivityDurationSeconds,
        audioTelemetry.pauseCount,
        audioTelemetry.silenceRatioPct,
        audioTelemetry.pitchMedianHz,
        audioTelemetry.volumeVariationPct,
      ].some((value) => value !== null);
    const speechDurationSeconds =
      audioHasSamples &&
      audioTelemetry.voiceActivityDurationSeconds > 0
        ? audioTelemetry.voiceActivityDurationSeconds
        : responseDurationSeconds || 0;
    const computedSpeech =
      !skipped && answerSource === "speech_recognition"
        ? generateSpeechTelemetry({
            transcriptText: answerText,
            timeTakenSeconds: speechDurationSeconds,
            responseLatencySeconds: audioHasSamples
              ? audioTelemetry.responseLatencySeconds
              : null,
          })
        : {
            wordsPerMinute: null,
            fillerWordCount: null,
            fillerWordList: [],
            responseLatencySeconds: null,
            silenceRatioPct: null,
          };

    const audioFeatures = {
      voiceActivityDurationSeconds:
          audioHasSamples ? audioTelemetry.voiceActivityDurationSeconds : null,
      pauseCount: audioHasSamples ? audioTelemetry.pauseCount : null,
      averagePauseDurationSeconds:
          audioHasSamples ? audioTelemetry.averagePauseDurationSeconds : null,
      longestPauseDurationSeconds:
          audioHasSamples ? audioTelemetry.longestPauseDurationSeconds : null,
      silenceRatioPct: audioHasSamples ? audioTelemetry.silenceRatioPct : null,
      responseLatencySeconds:
          audioHasSamples ? audioTelemetry.responseLatencySeconds : null,
      pitchMedianHz: audioHasSamples ? audioTelemetry.pitchMedianHz : null,
      pitchRangeHz: audioHasSamples ? audioTelemetry.pitchRangeHz : null,
      volumeVariationPct:
          audioHasSamples ? audioTelemetry.volumeVariationPct : null,
      metadata: {
          metricStatus: audioHasSamples ? "estimated" : "unavailable",
          metricSource: audioHasSamples ? "web_audio_api" : "unavailable",
          confidence: null,
          note: skipped
            ? "This question was skipped; no microphone signal was analyzed."
            : audioHasSamples
            ? "Local microphone signal estimates use threshold-based voice activity and autocorrelation pitch; silence covers the listening capture interval and may include room noise. Estimates are uncalibrated."
            : audioTelemetry?.processingStatus === "error"
            ? "Local microphone signal analysis could not start in this browser."
            : "No usable microphone signal samples were collected for this response.",
      },
    };

    const speechAnalysis = {
      ...computedSpeech,
      responseLatencySeconds:
          audioFeatures.responseLatencySeconds ??
          computedSpeech.responseLatencySeconds,
      silenceRatioPct: audioFeatures.silenceRatioPct,
      audioFeatures,
      metadata: {
        metricStatus:
          !skipped && answerSource === "speech_recognition"
            ? "estimated"
            : "unavailable",
        metricSource:
          !skipped && answerSource === "speech_recognition"
            ? "web_speech_api"
            : "unavailable",
        confidence: null,
        note:
          !skipped && answerSource === "speech_recognition"
            ? "Filler phrases use approximate transcript matching. Word rate uses detected voice duration when available, otherwise elapsed response time; pauses and prosody remain estimates."
            : "Answer was not sourced from speech recognition, so transcript-based speech metrics are unavailable.",
      },
    };

    const visionMetricKeys = [
      "centerBrightnessProxy",
      "frameMotionProxy",
      "faceDetectedPct",
      "cameraFacingPct",
      "headYawDegrees",
      "headRollDegrees",
      "headMovementIndex",
      "expressionActivityPct",
      "postureAlignmentPct",
      "bodyMovementIndex",
    ];
    const visionHasSamples =
      visionTelemetry &&
      visionTelemetry.hasSamples === true &&
      visionMetricKeys.some((key) => visionTelemetry[key] !== null);
    const visionAnalysis = visionTelemetry && !skipped
      ? {
          ...visionTelemetry,
          metadata: visionHasSamples
            ? {
                metricStatus: "estimated",
                metricSource: "mediapipe_face_pose",
                confidence: null,
                note: "Face and pose landmarks are processed locally. Eye-centered gaze, landmark-derived yaw/roll (pitch is not measured), upper-body alignment, expression activity, movement, and brightness are rough visual estimates—not calibrated judgments or emotion detection.",
              }
            : {
                metricStatus: "unavailable",
                metricSource: "unavailable",
                confidence: null,
                note:
                  visionTelemetry.processingStatus === "error"
                    ? "The local vision models could not be initialized."
                    : visionTelemetry.processingStatus === "loading"
                    ? "The local vision models were still loading; no frames were analyzed."
                    : "No usable camera frames were analyzed for this response.",
              },
        }
      : null;

    const multimodalAnalysis = {
      nlp: nlpAnalysis ? { ...nlpAnalysis, metadata: nlpMetadata } : {
        correctnessScore: null,
        conceptCoveragePct: null,
        answerCompletenessPct: null,
        relevanceScore: null,
        structuralFramework: null,
        grammarAndClarityScore: null,
        vocabularyComplexity: null,
        missingKeywords: [],
        metadata: nlpMetadata,
      },
      speech: speechAnalysis,
      vision: visionAnalysis,
      compositeDeliveryScore: null,
    };

    // Construct the new transcript turn object
    const newTurn = {
      turnIndex: existingTranscript.length + 1,
      questionId: currentQuestion.id || `q_${existingTranscript.length + 1}`,
      questionText: currentQuestion.questionText,
      category: currentQuestion.category || "GENERAL",
      focusTopic: currentQuestion.focusTopic || "Core",
      difficulty: currentQuestion.difficulty || interviewSession.difficulty,
      candidateAnswer: skipped ? "[Candidate skipped this question]" : answerText,
      answerSource: skipped ? "skipped" : answerSource,
      evaluationStatus: skipped
        ? "skipped"
        : evaluationSucceeded
        ? "evaluated"
        : "unavailable",
      timeTakenSeconds: timeTakenSeconds || 0,
      score: evaluationSucceeded ? evaluation.score : null,
      feedback: skipped
        ? "This question was skipped and was not evaluated or scored."
        : evaluationSucceeded
        ? evaluation.feedback
        : evaluation?.feedback || "Answer recorded, but AI evaluation was unavailable and this turn was not scored.",
      strengths: evaluationSucceeded ? evaluation.strengths || [] : [],
      missingConcepts: evaluationSucceeded ? evaluation.missingConcepts || [] : [],
      weaknesses: evaluationSucceeded ? evaluation.weaknesses || [] : [],
      adaptationStrategy: evaluationSucceeded ? evaluation.adaptationStrategy : "PROCEED",
      followUpQuestion:
        evaluationSucceeded && !isAnsweringFollowUp
          ? evaluation.followUpQuestion || null
          : null,
      aiSpokenResponse:
        evaluation?.aiSpokenResponse ||
        "Thank you. Let's move on to the next question.",
      nlpAnalysis,
      multimodalAnalysis,
      timestamp: new Date().toISOString(),
    };

    const updatedTranscript = [...existingTranscript, newTurn];

    const targetQuestionCount =
      interviewSession.questionCount || selectedQuestions.length;
    const totalTurnsAnswered = updatedTranscript.length;

    // Check if session reached the exact total question count
    const isComplete = totalTurnsAnswered >= targetQuestionCount;

    // Follow-up is only spawned if candidate was NOT on a follow-up AND session has remaining question quota
    const isFollowUp =
      !isComplete &&
      !isAnsweringFollowUp &&
      evaluationSucceeded &&
      (evaluation.adaptationStrategy === "FOLLOW_UP" ||
        evaluation.adaptationStrategy === "PROBE_FUNDAMENTALS" ||
        evaluation.adaptationStrategy === "ESCALATE") &&
      Boolean(evaluation.followUpQuestion);

    // Calculate progression: advance index if not generating a follow-up
    let nextQuestionIndex = interviewSession.currentQuestionIndex;
    if (!isFollowUp) {
      nextQuestionIndex += 1;
    }

    let executiveSummary = null;
    let finalOverallScore = null;

    if (isComplete) {
      // Generate final executive summary
      executiveSummary = await generateExecutiveSessionSummary({
        session: interviewSession,
        allTurns: updatedTranscript,
        targetRole,
      });
      finalOverallScore = executiveSummary.overallScore;

      // Update session to COMPLETED in database
      await prisma.interviewSession.update({
        where: { id: sessionId },
        data: {
          status: "COMPLETED",
          endedAt: new Date(),
          currentQuestionIndex: nextQuestionIndex,
          transcript: updatedTranscript,
          overallScore: finalOverallScore,
          feedbackSummary: executiveSummary,
        },
      });
    } else {
      // Update session progress in database
      await prisma.interviewSession.update({
        where: { id: sessionId },
        data: {
          status: "IN_PROGRESS",
          startedAt: interviewSession.startedAt || new Date(),
          currentQuestionIndex: nextQuestionIndex,
          transcript: updatedTranscript,
        },
      });
    }

    const nextQuestion = isComplete
      ? null
      : isFollowUp
      ? {
          id: `${currentQuestion.id}_followup`,
          category: currentQuestion.category,
          focusTopic: currentQuestion.focusTopic,
          difficulty:
            evaluation.adaptationStrategy === "ESCALATE" ? "HARD" : currentQuestion.difficulty,
          questionText: evaluation.followUpQuestion,
          expectedConcepts: evaluation.missingConcepts || [],
          evaluationRubric: currentQuestion.evaluationRubric || {},
          isFollowUp: true,
          parentQuestionId: currentQuestion.id,
        }
      : selectedQuestions[nextQuestionIndex] || null;

    return NextResponse.json({
      success: true,
      evaluation,
      turn: newTurn,
      nextQuestion,
      isFollowUp,
      isComplete,
      currentQuestionIndex: nextQuestionIndex,
      totalQuestions: selectedQuestions.length,
      transcript: updatedTranscript,
      feedbackSummary: executiveSummary,
      evaluationUnavailableCount:
        executiveSummary?.evaluationUnavailableCount ??
        updatedTranscript.filter((turn) => turn.evaluationStatus === "unavailable")
          .length,
      questionsSkipped:
        executiveSummary?.questionsSkipped ??
        updatedTranscript.filter((turn) => turn.evaluationStatus === "skipped")
          .length,
    });
  } catch (error) {
    console.error("Error processing interview chat turn:", error);
    return NextResponse.json(
      { error: error.message || "Failed to process interview response." },
      { status: 500 }
    );
  }
}