import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiError, apiSuccess } from "@/lib/apiResponse";
import { listAlarmsForUser, scheduleAlarmsForUser } from "@/server/services/alarmService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const includeHistory = req.nextUrl.searchParams.get("history") === "1";
    const alarms = await listAlarmsForUser(String(userId), { includeHistory });
    return apiSuccess({ alarms });
  } catch (err: any) {
    console.error("GET /api/alarms Error:", err);
    return apiError(err?.message || "Failed to list alarms", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const body = await req.json().catch(() => ({}));
    const timezone = req.headers.get("x-timezone") || body?.timezone;

    const result = await scheduleAlarmsForUser(String(userId), {
      ...body,
      timezone,
      source: body?.source || "api",
    });
    return apiSuccess(result, 201);
  } catch (err: any) {
    console.error("POST /api/alarms Error:", err);
    return apiError(err?.message || "Failed to schedule alarm", "VALIDATION_ERROR", 400);
  }
}
