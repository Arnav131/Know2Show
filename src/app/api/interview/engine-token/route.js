import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEngineWsUrl, mintEngineToken } from "@/lib/aiEngine";

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get("sessionId");
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }

    const interviewSession = await prisma.interviewSession.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true, status: true },
    });

    if (!interviewSession || interviewSession.userId !== session.user.id) {
      return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
    }

    const minted = await mintEngineToken(sessionId);
    return NextResponse.json({
      success: true,
      sessionId,
      wsUrl: getEngineWsUrl(minted.ws_url),
      sessionToken: minted.session_token,
      expiresIn: minted.expires_in,
    });
  } catch (error) {
    console.error("Error minting engine WebSocket token:", error);
    return NextResponse.json(
      { error: error.message || "Failed to acquire engine WebSocket token." },
      { status: 502 }
    );
  }
}
