import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { User } from "@/server/db/models/User";
import { DailyLog } from "@/server/db/models/DailyLog";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import { getActiveDate } from "@life-os/execution-kernel";
import {
  computeHoursBetweenClockTimes,
  formatTimeInTimezone,
  humanizeSleepSource,
} from "@/server/services/sleepArbitrator";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) return apiError("Unauthorized", "UNAUTHORIZED", 401);

    await connectDB();
    const user: any = await User.findById(userId)
      .select("settings.timezone preferences.dayRolloverHour")
      .lean();
    const timezone = user?.settings?.timezone || "UTC";
    const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;

    const requestedDate = req.nextUrl.searchParams.get("date");
    const date =
      requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? requestedDate
        : getActiveDate(timezone, dayRolloverHour, new Date());

    const log: any = await DailyLog.findOne({ userId, date }).select("sleep date").lean();
    const sleep = log?.sleep || {};

    let hours = typeof sleep.hours === "number" ? sleep.hours : null;
    let sleepTime = sleep.sleepTime || null;
    let wakeTime = sleep.wakeTime || null;
    let source = sleep.source || null;
    let confidence = typeof sleep.confidence === "number" ? sleep.confidence : null;

    if (hours === null || !sleepTime || !wakeTime) {
      const todaySession: any = await DailySession.findOne({ userId, date }).lean();
      if (todaySession?.wakeTimestampUtc) {
        const prevSession: any = await DailySession.findOne({
          userId,
          sleepTimestampUtc: { $ne: null, $lt: todaySession.wakeTimestampUtc },
        })
          .sort({ sleepTimestampUtc: -1 })
          .lean();
        if (prevSession?.sleepTimestampUtc) {
          const rawHours = (todaySession.wakeTimestampUtc - prevSession.sleepTimestampUtc) / 3_600_000;
          if (rawHours >= 1 && rawHours <= 16) {
            if (hours === null) hours = Number(rawHours.toFixed(2));
            if (!sleepTime) sleepTime = formatTimeInTimezone(prevSession.sleepTimestampUtc, timezone);
            if (!wakeTime) wakeTime = formatTimeInTimezone(todaySession.wakeTimestampUtc, timezone);
            if (!source) source = "EXPLICIT_SLEEP_ALARM";
            if (confidence === null) confidence = 0.92;
          }
        }
      }
    }

    return apiSuccess({
      date,
      hours,
      sleepTime,
      wakeTime,
      quality: typeof sleep.quality === "number" ? sleep.quality : null,
      source,
      sourceLabel: humanizeSleepSource(source),
      confidence,
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to fetch sleep record", "INTERNAL_ERROR", 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) return apiError("Unauthorized", "UNAUTHORIZED", 401);

    await connectDB();
    const body = await req.json();
    const user: any = await User.findById(userId)
      .select("settings.timezone preferences.dayRolloverHour")
      .lean();
    const timezone = user?.settings?.timezone || "UTC";
    const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;

    const date =
      typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : getActiveDate(timezone, dayRolloverHour, new Date());

    const sleepTime =
      typeof body?.sleepTime === "string" && /^\d{1,2}:\d{2}$/.test(body.sleepTime.trim())
        ? body.sleepTime.trim()
        : undefined;
    const wakeTime =
      typeof body?.wakeTime === "string" && /^\d{1,2}:\d{2}$/.test(body.wakeTime.trim())
        ? body.wakeTime.trim()
        : undefined;

    let hours: number | undefined;
    if (sleepTime && wakeTime) {
      hours = computeHoursBetweenClockTimes(sleepTime, wakeTime) ?? undefined;
    } else if (typeof body?.hours === "number" && body.hours >= 0.5 && body.hours <= 16) {
      hours = Number(body.hours.toFixed(2));
    }

    if (hours === undefined && sleepTime === undefined && wakeTime === undefined && body?.quality === undefined) {
      return apiError("Provide sleepTime/wakeTime, hours, or quality", "INVALID_INPUT", 400);
    }

    const dotUpdates: Record<string, any> = {
      "sleep.source": "MANUAL_EDIT",
      "sleep.confidence": 1.0,
    };
    if (hours !== undefined) dotUpdates["sleep.hours"] = hours;
    if (sleepTime !== undefined) dotUpdates["sleep.sleepTime"] = sleepTime;
    if (wakeTime !== undefined) dotUpdates["sleep.wakeTime"] = wakeTime;
    if (typeof body?.quality === "number" && body.quality >= 1 && body.quality <= 5) {
      dotUpdates["sleep.quality"] = Math.round(body.quality);
      dotUpdates["sleep.morningQualityScale"] = 5;
    }

    await upsertDailyLogWithOutbox({
      userId,
      date,
      dotUpdates,
      preserveSignals: true,
      options: {
        clientMutationId: `mut_sleep_manual_${userId}_${date}_${Date.now()}`,
        source: "user.vitals.sleep_edit",
      },
    });

    return apiSuccess({
      ok: true,
      date,
      hours: hours ?? null,
      sleepTime: sleepTime ?? null,
      wakeTime: wakeTime ?? null,
      source: "MANUAL_EDIT",
      sourceLabel: humanizeSleepSource("MANUAL_EDIT"),
      confidence: 1.0,
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to update sleep record", "INTERNAL_ERROR", 500);
  }
}

