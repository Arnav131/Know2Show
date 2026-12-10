import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEngineReport, mapEngineReportToKnow2Show } from "@/lib/aiEngine";

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { sessionId } = await req.json();
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }

    const existing = await prisma.interviewSession.findUnique({
      where: { id: sessionId },
    });
    if (!existing || existing.userId !== session.user.id) {
      return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
    }

    if (existing.status === "COMPLETED" && existing.feedbackSummary) {
      return NextResponse.json({ success: true, session: existing });
    }

    const report = await getEngineReport(sessionId);
    const mapped = mapEngineReportToKnow2Show(report);

    const updated = await prisma.interviewSession.update({
      where: { id: sessionId },
      data: {
        status: "COMPLETED",
        endedAt: existing.endedAt || new Date(),
        transcript: mapped.transcript,
        overallScore: mapped.overallScore,
        feedbackSummary: mapped.feedbackSummary,
      },
    });

    return NextResponse.json({ success: true, session: updated });
  } catch (error) {
    console.error("Error syncing engine report:", error);
    return NextResponse.json(
      { error: error.message || "Failed to sync interview report." },
      { status: 502 }
    );
  }
}
