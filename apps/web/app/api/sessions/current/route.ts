import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { Session } from "@/server/db/models/Session";
import { invalidateSessionCacheForToken } from "@/server/services/sessionManager";

export const runtime = "nodejs";

/**
 * DELETE /api/sessions/current
 * Revokes the caller's active session by sessionId (works cleanly for mobile JWT & web NextAuth).
 */
export async function DELETE() {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id;
  const currentSessionId = (session as any)?.sessionId;

  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  if (typeof currentSessionId === "string" && currentSessionId.trim()) {
    await Session.updateOne(
      { sessionToken: currentSessionId, userId },
      { $set: { isRevoked: true, lastActive: new Date() } }
    );
    invalidateSessionCacheForToken(currentSessionId);
  }

  return NextResponse.json({ ok: true });
}
