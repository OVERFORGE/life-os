import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import {
  listActiveSessions,
  MAX_ACTIVE_DEVICES,
} from "@/server/services/sessionManager";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await connectDB();
  const userId = String((session.user as any).id);
  const currentSessionId = (session as any).sessionId;

  const sessions = await listActiveSessions(userId, currentSessionId);

  return NextResponse.json({
    sessions,
    currentSessionId,
    maxDevices: MAX_ACTIVE_DEVICES,
  });
}
