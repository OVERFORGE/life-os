import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiError, apiSuccess } from "@/lib/apiResponse";
import { UserAlarm } from "@/server/db/models/UserAlarm";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const body = await req.json().catch(() => ({}));
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim() : "";
    const alarmIds = Array.isArray(body?.alarmIds)
      ? body.alarmIds.filter((x: unknown): x is string => typeof x === "string" && x.length > 0)
      : [];

    if (!deviceId || alarmIds.length === 0) {
      return apiSuccess({ acknowledged: 0 });
    }

    await connectDB();
    const res = await UserAlarm.updateMany(
      { userId: String(userId), alarmId: { $in: alarmIds } },
      { $addToSet: { syncedDeviceIds: deviceId } }
    );

    return apiSuccess({ acknowledged: res.modifiedCount ?? 0 });
  } catch (err: any) {
    console.error("POST /api/alarms/ack Error:", err);
    return apiError(err?.message || "Failed to acknowledge alarms", "INTERNAL_ERROR", 500);
  }
}
