import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiError, apiSuccess } from "@/lib/apiResponse";
import { cancelAlarmsForUser, updateAlarmForUser } from "@/server/services/alarmService";

export const dynamic = "force-dynamic";

export async function PATCH(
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
    await connectDB();

    const updated = await updateAlarmForUser(String(userId), id, {
      ...body,
      timezone: req.headers.get("x-timezone") || body?.timezone,
    });
    if (!updated) {
      return apiError("Alarm not found", "NOT_FOUND", 404);
    }

    return apiSuccess({ alarm: updated });
  } catch (err: any) {
    console.error("PATCH /api/alarms/[id] Error:", err);
    return apiError(err?.message || "Failed to update alarm", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { id } = await context.params;
    await connectDB();

    const res = await cancelAlarmsForUser(String(userId), { alarmId: id });
    if (res.cancelledCount === 0) {
      return apiError("Alarm not found", "NOT_FOUND", 404);
    }

    return apiSuccess(res);
  } catch (err: any) {
    console.error("DELETE /api/alarms/[id] Error:", err);
    return apiError(err?.message || "Failed to cancel alarm", "INTERNAL_ERROR", 500);
  }
}
