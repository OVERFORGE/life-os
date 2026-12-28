import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { DailyLog } from "@/server/db/models/DailyLog";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { cancelWakeCascadeAfterCheckin } from "@/server/services/alarmService";
import { resolveAuthoritativeSleepWindow } from "@/server/services/sleepArbitrator";
import {
  broadcastCheckinResolved,
  broadcastCheckinScheduleUpdated,
} from "@/server/services/checkinSyncService";
import {
  autoClosePriorSessionsWithOutbox,
  upsertDailySessionWithOutbox,
} from "@/features/dailySession/services/dailySessionEngine";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import { dailyCheckinScheduler, getActiveDate } from "@life-os/execution-kernel";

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

  const headerTz = req.headers.get("x-timezone");
  const bodyTz = typeof body?.timezone === "string" && body.timezone ? body.timezone : null;
  const savedTz =
    user?.settings?.timezone && user.settings.timezone !== "UTC"
      ? user.settings.timezone
      : null;
  const validClientTz =
    (bodyTz && bodyTz !== "UTC" ? bodyTz : null) ||
    (headerTz && headerTz !== "UTC" ? headerTz : null);
  const timezone =
    savedTz || validClientTz || user?.settings?.timezone || bodyTz || headerTz || "UTC";
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;
  const activeDate =
    typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : getActiveDate(timezone, dayRolloverHour, new Date(wakeTimestampUtc));
  const usualSleepTime =
    (typeof body?.usualSleepTime === "string" && body.usualSleepTime) ||
    user?.preferences?.usualSleepTime ||
    "23:30";
  const energyCheckinCount =
    typeof body?.energyCheckinCount === "number"
      ? body.energyCheckinCount
      : user?.preferences?.energyCheckinCount ?? 4;
  const windDownTime =
    (typeof body?.windDownTime === "string" && body.windDownTime) ||
    user?.preferences?.windDownTime ||
    null;
  const rawInterval = body?.checkinIntervalHours ?? user?.preferences?.checkinIntervalHours;
  const checkinIntervalHours =
    typeof rawInterval === "number" && Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 4
      ? rawInterval
      : null;

  const computed = dailyCheckinScheduler.computeSchedule({
    userId,
    date: activeDate,
    wakeTimestampUtc,
    usualSleepTime,
    windDownTime,
    timezone,
    energyCheckinCount,
    checkinIntervalHours,
  });

  const resolvedBy = req.headers.get("x-client-surface") || "web";
  const existingWakeSchedule: any = await DailyCheckinScheduleModel.findOne({
    userId,
    date: computed.date,
  }).lean();
  const existingSlot0 = Array.isArray(existingWakeSchedule?.slots)
    ? existingWakeSchedule.slots.find((s: any) => s.slotIndex === 0)
    : null;
  if (existingSlot0?.status === "COMPLETED" && body?.slotIndex === 0) {
    return NextResponse.json({
      ok: true,
      alreadyResolved: true,
      date: computed.date,
      wakeTimestampUtc: existingWakeSchedule.wakeTimestampUtc,
      schedule: existingWakeSchedule,
    });
  }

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
  let scheduleDoc: any = await DailyCheckinScheduleModel.findOne({
    userId,
    date: computed.date,
  });

  if (!scheduleDoc || body?.forceRecompute) {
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
      { upsert: true, new: true }
    );
  }

  // Optional initial morning answers — arbitrated by strict source priority
  const existingLog: any = await DailyLog.findOne({ userId, date: computed.date }).lean();
  const resolvedSleep = await resolveAuthoritativeSleepWindow({
    userId,
    wakeTimestampUtc,
    timezone,
    incomingHours: typeof body?.sleepHours === "number" ? body.sleepHours : null,
    incomingSleepTime: typeof body?.sleepTime === "string" ? body.sleepTime.trim() : null,
    incomingWakeTime: typeof body?.wakeTime === "string" ? body.wakeTime.trim() : null,
    incomingSleepStartUtc: typeof body?.sleepStartUtc === "number" ? body.sleepStartUtc : null,
    incomingSource: typeof body?.sleepSource === "string" ? body.sleepSource : null,
    existingSleep: existingLog?.sleep || null,
  });
  const sleepHours = resolvedSleep?.hours;
  const sleepQuality =
    typeof body?.sleepQuality === "number" && body.sleepQuality >= 1 && body.sleepQuality <= 5
      ? Math.round(body.sleepQuality)
      : undefined;
  const morningEnergy =
    typeof body?.morningEnergy === "number" && body.morningEnergy >= 1 && body.morningEnergy <= 5
      ? Math.round(body.morningEnergy)
      : undefined;

  if (sleepHours !== undefined || sleepQuality !== undefined || morningEnergy !== undefined) {
    if (scheduleDoc && Array.isArray(scheduleDoc.slots)) {
      const slot0 = scheduleDoc.slots.find((s: any) => s.slotIndex === 0);
      if (slot0) {
        slot0.status = "COMPLETED";
        slot0.completedAtUtc = wakeTimestampUtc;
        if (morningEnergy !== undefined) slot0.energyValue = morningEnergy;
        if (sleepQuality !== undefined) slot0.sleepQualityValue = sleepQuality;
        await scheduleDoc.save();
      }
    }

    const prevCheckins: any[] = Array.isArray(existingLog?.mental?.energyCheckins)
      ? existingLog.mental.energyCheckins
      : [];

    const dotUpdates: Record<string, any> = {};
    if (resolvedSleep) {
      dotUpdates["sleep.hours"] = resolvedSleep.hours;
      dotUpdates["sleep.sleepTime"] = resolvedSleep.sleepTime;
      dotUpdates["sleep.wakeTime"] = resolvedSleep.wakeTime;
      if (resolvedSleep.sleepStartUtc !== null) {
        dotUpdates["sleep.sleepStartUtc"] = resolvedSleep.sleepStartUtc;
      }
      if (resolvedSleep.wakeEndUtc !== null) {
        dotUpdates["sleep.wakeEndUtc"] = resolvedSleep.wakeEndUtc;
      }
      dotUpdates["sleep.source"] = resolvedSleep.source;
      dotUpdates["sleep.confidence"] = resolvedSleep.confidence;
    }
    if (sleepQuality !== undefined) {
      dotUpdates["sleep.quality"] = sleepQuality;
      dotUpdates["sleep.morningQualityScale"] = 5;
    }
    if (morningEnergy !== undefined) {
      dotUpdates["mental.energy"] = morningEnergy;
      dotUpdates["mental.scaleVersion"] = 5;
      dotUpdates["mental.energyCheckins"] = [
        ...prevCheckins,
        {
          timestampUtc: wakeTimestampUtc,
          energy: morningEnergy,
          source: "morning_wake",
        },
      ];
    }

    if (Object.keys(dotUpdates).length > 0) {
      await upsertDailyLogWithOutbox({
        userId,
        date: computed.date,
        dotUpdates,
        preserveSignals: true,
        options: {
          clientMutationId: `mut_wake_log_${userId}_${computed.date}_${wakeTimestampUtc}`,
          source: "web.daily_session.wake",
          occurredAt: new Date(wakeTimestampUtc),
        },
      });
    }

    if (sleepQuality !== undefined || morningEnergy !== undefined) {
      await cancelWakeCascadeAfterCheckin(userId, wakeTimestampUtc, {
        activeAlarmId: typeof body?.alarmId === "string" ? body.alarmId : undefined,
        purpose: "WAKE_UP",
      });
    }

    broadcastCheckinResolved(userId, {
      promptId: `wake_${computed.date}`,
      kind: "MORNING_WAKE_CHECKIN",
      date: computed.date,
      slotIndex: 0,
      resolvedBy,
    });
  }

  broadcastCheckinScheduleUpdated(userId);

  return NextResponse.json({
    ok: true,
    date: computed.date,
    wakeTimestampUtc,
    schedule: scheduleDoc?.toObject ? scheduleDoc.toObject() : scheduleDoc,
  });
}
