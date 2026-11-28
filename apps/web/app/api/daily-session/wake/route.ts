import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import {
  autoClosePriorSessionsWithOutbox,
  upsertDailySessionWithOutbox,
} from "@/features/dailySession/services/dailySessionEngine";
import { dailyCheckinScheduler } from "@life-os/execution-kernel";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const body: any = await req.json().catch(() => ({}));
  const wakeTimestampUtc =
    typeof body?.wakeTimestampUtc === "number" && Number.isFinite(body.wakeTimestampUtc)
      ? body.wakeTimestampUtc
      : Date.now();

  await connectDB();

  const user: any = await User.findById(userId)
    .select("settings preferences")
    .lean();

  const timezone =
    (typeof body?.timezone === "string" && body.timezone) ||
    user?.settings?.timezone ||
    "UTC";
  const usualSleepTime =
    (typeof body?.usualSleepTime === "string" && body.usualSleepTime) ||
    user?.preferences?.usualSleepTime ||
    "23:30";
  const energyCheckinCount =
    typeof body?.energyCheckinCount === "number"
      ? body.energyCheckinCount
      : user?.preferences?.energyCheckinCount ?? 4;

  const computed = dailyCheckinScheduler.computeSchedule({
    userId,
    wakeTimestampUtc,
    usualSleepTime,
    timezone,
    energyCheckinCount,
  });

  // Auto-close any prior incomplete DailySession via Outbox
  await autoClosePriorSessionsWithOutbox(userId, computed.date);

  const clientMutationId =
    typeof body?.clientMutationId === "string" && body.clientMutationId.trim()
      ? body.clientMutationId.trim()
      : `mut_wake_${userId}_${computed.date}_${Math.floor(wakeTimestampUtc / 60_000)}`;

  await upsertDailySessionWithOutbox({
    userId,
    date: computed.date,
    eventType: "domain.daily_session.woke",
    source: "web.daily_session.wake",
    clientMutationId,
    domainUpdates: {
      wakeTimestampUtc,
      estimatedSleepWindowEndUtc: computed.targetSleepTimestampUtc,
      wakingWindowMinutes: computed.wakingWindowMinutes,
      configuredCheckinCount: computed.configuredCount,
      autoClosed: false,
    },
    eventPayload: {
      userId,
      date: computed.date,
      wakeTimestampUtc,
      targetSleepTimestampUtc: computed.targetSleepTimestampUtc,
      wakingWindowMinutes: computed.wakingWindowMinutes,
      configuredCheckinCount: computed.configuredCount,
      timezone,
    },
    occurredAt: new Date(wakeTimestampUtc),
  });

  // Upsert DailyCheckinScheduleModel if not already created for today (or if forceRecompute)
  const existingSchedule = await DailyCheckinScheduleModel.findOne({
    userId,
    date: computed.date,
  }).lean();

  let scheduleDoc = existingSchedule;
  if (!existingSchedule || body?.forceRecompute) {
    scheduleDoc = await DailyCheckinScheduleModel.findOneAndUpdate(
      { userId, date: computed.date },
      {
        $set: {
          timezone,
          wakeTimestampUtc: computed.wakeTimestampUtc,
          targetSleepTimestampUtc: computed.targetSleepTimestampUtc,
          wakingWindowMinutes: computed.wakingWindowMinutes,
          intervalMinutes: computed.intervalMinutes,
          configuredCount: computed.configuredCount,
          eodPromptAtUtc: computed.eodPromptAtUtc,
          slots: computed.slots,
        },
      },
      { upsert: true, new: true, lean: true }
    );
  }

  return NextResponse.json({
    date: computed.date,
    wakeTimestampUtc,
    schedule: scheduleDoc,
  });
}
