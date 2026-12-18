import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiError, apiSuccess } from "@/lib/apiResponse";
import { handleAlarmEvent } from "@/server/services/alarmService";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const eventType = body?.type;
    if (eventType !== "RINGING" && eventType !== "SNOOZED" && eventType !== "DISMISSED") {
      return apiError("Invalid alarm event type", "VALIDATION_ERROR", 400);
    }

    await connectDB();
    const res = await handleAlarmEvent(String(userId), id, {
      type: eventType,
      timestampUtc: body?.timestampUtc,
      snoozeMinutes: body?.snoozeMinutes,
    });

    if (!res.alarm) {
      return apiError("Alarm not found", "NOT_FOUND", 404);
    }

    return apiSuccess(res);
  } catch (err: any) {
    console.error("POST /api/alarms/[id]/event Error:", err);
    return apiError(err?.message || "Failed to record alarm event", "INTERNAL_ERROR", 500);
  }
}
