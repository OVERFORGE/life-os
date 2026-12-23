import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { getActiveDate } from "@life-os/execution-kernel";
import { User } from "@/server/db/models/User";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { upsertDailySessionWithOutbox } from "@/features/dailySession/services/dailySessionEngine";

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Ingests passive sleep & morning-unlock signals from Android Sleep API / screen heuristic
 * so bedtime is backfilled automatically even when the user forgets to say "going to sleep".
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const body = await req.json();
    const kind = body?.kind === "SLEEP_SEGMENT" ? "SLEEP_SEGMENT" : "MORNING_UNLOCK";
    const sleepStartUtc =
      typeof body?.sleepStartUtc === "number" && Number.isFinite(body.sleepStartUtc)
        ? body.sleepStartUtc
        : null;
    const wakeUtc =
      typeof body?.wakeUtc === "number" && Number.isFinite(body.wakeUtc)
        ? body.wakeUtc
        : Date.now();
    const source = typeof body?.source === "string" ? body.source : "passive_sleep_api";

    const user: any = await User.findById(userId).select("settings.timezone preferences.dayRolloverHour").lean();
    const timezone = (typeof body?.timezone === "string" && body.timezone.trim()) || user?.settings?.timezone || "UTC";
    const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;

    let backfilledSleepDate: string | null = null;

    if (sleepStartUtc && sleepStartUtc < wakeUtc) {
      const hours = (wakeUtc - sleepStartUtc) / 3_600_000;
      if (hours >= 2 && hours <= 16) {
        const wakeActiveDate = getActiveDate(timezone, dayRolloverHour, new Date(wakeUtc));
        const priorDate = addDays(wakeActiveDate, -1);
        const priorSession: any = await DailySession.findOne({ userId, date: priorDate }).lean();
        if (!priorSession?.sleepTimestampUtc) {
          await upsertDailySessionWithOutbox({
            userId,
            date: priorDate,
            eventType: "domain.daily_session.slept",
            source,
            clientMutationId: `mut_passive_sleep_${userId}_${priorDate}_${Math.floor(sleepStartUtc / 60_000)}`,
            domainUpdates: {
              sleepTimestampUtc: sleepStartUtc,
              isComplete: true,
              autoClosed: true,
            },
            eventPayload: {
              userId,
              date: priorDate,
              sleepTimestampUtc: sleepStartUtc,
              passive: true,
              source,
            },
            occurredAt: new Date(sleepStartUtc),
          });
          backfilledSleepDate = priorDate;
        }
      }
    }

    return apiSuccess({
      ok: true,
      kind,
      backfilledSleepDate,
      source,
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to record passive sleep signal", "INTERNAL_ERROR", 500);
  }
}
