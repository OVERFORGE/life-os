import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { getOverLimitSessionForResolution } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { cleanClientIp, parseUserAgent } from "@/server/utils/deviceDetect";
import {
  admitOrEnforceDeviceSession,
  listActiveSessions,
  MAX_ACTIVE_DEVICES,
  normalizeDeviceId,
  revokeSelectedSessions,
} from "@/server/services/sessionManager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const session: any = await getOverLimitSessionForResolution();
  const userId = session?.user?.id ? String(session.user.id) : null;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const currentSessionId = session?.sessionId ? String(session.sessionId) : null;
  const devices = await listActiveSessions(userId, currentSessionId);

  return NextResponse.json({
    deviceLimitReached: Boolean(session?.deviceLimitReached),
    maxDevices: MAX_ACTIVE_DEVICES,
    devices,
  });
}

export async function POST(req: Request) {
  const session: any = await getOverLimitSessionForResolution();
  const userId = session?.user?.id ? String(session.user.id) : null;
  const sessionToken = session?.sessionId ? String(session.sessionId) : null;

  if (!userId || !sessionToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body: any = await req.json().catch(() => ({}));
  const revokeAllOthers = Boolean(body?.revokeAllOthers);
  const revokeIds: string[] = Array.isArray(body?.revokeSessionIds)
    ? body.revokeSessionIds
    : typeof body?.revokeSessionId === "string"
      ? [body.revokeSessionId]
      : [];

  await connectDB();

  await revokeSelectedSessions({
    userId,
    sessionIds: revokeIds,
    revokeAllOthers,
    exceptSessionToken: sessionToken,
  });

  const headerList = await headers();
  const cookieStore = await cookies();
  const ua = headerList.get("user-agent") || "";
  const rawIp =
    headerList.get("x-forwarded-for")?.split(",")[0].trim() ||
    headerList.get("x-real-ip") ||
    "";
  const ip = cleanClientIp(rawIp);
  const deviceInfo = parseUserAgent(ua);
  const deviceId = normalizeDeviceId(
    headerList.get("x-lifeos-device-id") || cookieStore.get("lifeos_device_id")?.value
  );

  const admitRes = await admitOrEnforceDeviceSession({
    userId,
    sessionToken,
    deviceId,
    deviceInfo,
    ipAddress: ip,
  });

  if (admitRes.status === "REVOKED") {
    return NextResponse.json(
      { resolved: false, error: "Session has been signed out. Please sign in again." },
      { status: 401 }
    );
  }

  if (admitRes.status === "LIMIT_REACHED") {
    return NextResponse.json({
      resolved: false,
      maxDevices: admitRes.maxDevices,
      activeCount: admitRes.activeCount,
      devices: admitRes.activeDevices,
    });
  }

  return NextResponse.json({
    resolved: true,
    maxDevices: MAX_ACTIVE_DEVICES,
  });
}
