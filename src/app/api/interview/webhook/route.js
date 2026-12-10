import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  mapEngineReportToKnow2Show,
  verifyWebhookSignature,
} from "@/lib/aiEngine";

export async function POST(req) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-interview-signature") || "";

    if (!verifyWebhookSignature(rawBody, signature)) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    const report = JSON.parse(rawBody);
    const sessionId = report?.session_id;
    if (!sessionId) {
      return NextResponse.json({ error: "Missing session_id" }, { status: 400 });
    }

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

    return NextResponse.json({ received: true, sessionId });
  } catch (error) {
    console.error("Error handling AI Engine webhook:", error);
    return NextResponse.json(
      { error: "Failed to process completion webhook" },
      { status: 500 }
    );
  }
}
