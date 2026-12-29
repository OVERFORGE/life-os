import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { fetchAuthoritativeSurfaceProjection } from "@/server/services/surfaceProjection.service";
import {
  dailyCheckinScheduler,
  getActiveDate,
  type SchedulerCheckinScheduleDTO,
} from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

function isValidHHMM(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 5 || value[2] !== ":") {
    return false;
  }
  const h = Number(value.slice(0, 2));
  const m = Number(value.slice(3, 5));
  return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export type TrayPromptItem =
  | {
    kind: "TASK_START_PROMPT";
    id: string;
    taskId?: string;
    occurrenceId?: string;
    title: string;
    plannedDurationMinutes: number;
    category: string;
  }
  | {
    kind: "TASK_END_CHECKIN";
    id: string;
    taskId?: string;
    occurrenceId?: string;
    title: string;
    elapsedMinutes: number;
    plannedEndUtc: number;
    category: string;
  }
  | {
    kind: "MORNING_WAKE_CHECKIN";
    id: string;
    date: string;
    hasSession: boolean;
    slotIndex: number;
    defaultSleepHours: number;
    suggestedSleepHours?: number;
    suggestedSleepTime?: string;
    suggestedWakeTime?: string;
    suggestedSleepSource?: string;
  }
  | {
    kind: "ENERGY_STRESS_PULSE";
    id: string;
    date: string;
    slotIndex: number;
    scheduledAtUtc: number;
    snoozeCount: number;
  }
  | {
    kind: "EOD_REFLECTION";
    id: string;
    date: string;
  };

export async function GET(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const nowMs = Date.now();
  await connectDB();

  const user: any = await User.findById(userId)
    .select("settings preferences")
    .lean();

  const headerTz = req.headers.get("x-timezone");
  const validHeaderTz = headerTz && headerTz !== "UTC" ? headerTz : null;
  const savedTz =
    user?.settings?.timezone && user.settings.timezone !== "UTC"
      ? user.settings.timezone
      : null;
  const timezone = savedTz || validHeaderTz || user?.settings?.timezone || headerTz || "UTC";
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;
  const checkinMode = user?.preferences?.checkinMode || "auto_waking_window";
  const windDownTime: string | null = isValidHHMM(user?.preferences?.windDownTime)
    ? user.preferences.windDownTime
    : null;
  const rawIntervalHours = user?.preferences?.checkinIntervalHours;
  const checkinIntervalHours: number | null =
    typeof rawIntervalHours === "number" && [1, 2, 3, 4].includes(rawIntervalHours)
      ? rawIntervalHours
      : null;
  const todayDate = getActiveDate(timezone, dayRolloverHour, new Date(nowMs));
  const calendarDate = getActiveDate(timezone, 0, new Date(nowMs));

  const initialResults = await Promise.all([
    DailySession.findOne({ userId, date: todayDate }).lean() as Promise<any>,
    DailyCheckinScheduleModel.findOne({ userId, date: todayDate }),
    fetchAuthoritativeSurfaceProjection(userId, timezone),
  ]);
  let [sessionDoc, scheduleDoc] = initialResults;
  const surfaceProjection = initialResults[2];

  // Bridge pre-rollover midnight sessions recorded under calendarDate (00:00..dayRolloverHour)
  if ((!sessionDoc || !scheduleDoc) && calendarDate !== todayDate) {
    const [calSession, calSchedule] = await Promise.all([
      !sessionDoc
        ? (DailySession.findOne({ userId, date: calendarDate }).lean() as Promise<any>)
        : Promise.resolve(null),
      !scheduleDoc
        ? DailyCheckinScheduleModel.findOne({ userId, date: calendarDate })
        : Promise.resolve(null),
    ]);
    if (
      !sessionDoc &&
      calSession?.wakeTimestampUtc &&
      nowMs - calSession.wakeTimestampUtc < 12 * 60 * 60 * 1000
    ) {
      sessionDoc = calSession;
    }
    if (
      !scheduleDoc &&
      calSchedule?.wakeTimestampUtc &&
      nowMs - calSchedule.wakeTimestampUtc < 12 * 60 * 60 * 1000
    ) {
      scheduleDoc = calSchedule;
    }
  }

  if (scheduleDoc && Array.isArray(scheduleDoc.slots)) {
    let dto: SchedulerCheckinScheduleDTO = {
      userId: String(scheduleDoc.userId),
      date: scheduleDoc.date,
      wakeTimestampUtc: scheduleDoc.wakeTimestampUtc,
      targetSleepTimestampUtc: scheduleDoc.targetSleepTimestampUtc,
      wakingWindowMinutes: scheduleDoc.wakingWindowMinutes,
      intervalMinutes: scheduleDoc.intervalMinutes || 240,
      configuredCount: scheduleDoc.configuredCount,
      eodPromptAtUtc: scheduleDoc.eodPromptAtUtc,
      slots: scheduleDoc.slots.map((s: any) => ({
        slotIndex: s.slotIndex,
        kind: s.kind,
        scheduledAtUtc: s.scheduledAtUtc,
        expireAtUtc: s.expireAtUtc,
        status: s.status,
        snoozeCount: s.snoozeCount ?? 0,
        suppressedByEventId: s.suppressedByEventId,
        completedAtUtc: s.completedAtUtc,
        energyValue: s.energyValue,
        sleepQualityValue: s.sleepQualityValue,
      })),
    };

    let reconciled = false;
    if (checkinIntervalHours !== null && scheduleDoc.intervalMinutes !== checkinIntervalHours * 60) {
      const resched = dailyCheckinScheduler.rescheduleMidDay(
        dto,
        nowMs,
        user?.preferences?.usualSleepTime || "23:30",
        user?.preferences?.energyCheckinCount ?? 4,
        timezone,
        windDownTime,
        checkinIntervalHours
      );
      scheduleDoc.targetSleepTimestampUtc = resched.targetSleepTimestampUtc;
      scheduleDoc.wakingWindowMinutes = resched.wakingWindowMinutes;
      scheduleDoc.intervalMinutes = resched.intervalMinutes;
      scheduleDoc.configuredCount = resched.configuredCount;
      scheduleDoc.eodPromptAtUtc = resched.eodPromptAtUtc;
      scheduleDoc.slots = resched.slots;
      dto = resched;
      reconciled = true;
    }

    const swept = dailyCheckinScheduler.sweepExpiredSlots(dto, nowMs);
    let changed = reconciled;
    for (const updatedSlot of swept.slots) {
      const target = scheduleDoc.slots.find(
        (s: any) => s.slotIndex === updatedSlot.slotIndex
      );
      if (target && target.status !== updatedSlot.status) {
        target.status = updatedSlot.status;
        changed = true;
      }
    }
    if (changed) {
      await scheduleDoc.save();
    }
  }

  const queue: TrayPromptItem[] = [];
  let effectiveEodPromptAtUtc: number | null = null;

  // 1. Due / starting task prompt
  const activeExec = surfaceProjection.activeExecution;
  if (activeExec && activeExec.status === "PROPOSAL_PENDING") {
    const entityId = activeExec.occurrenceId || activeExec.taskId || "task";
    queue.push({
      kind: "TASK_START_PROMPT",
      id: `task_start_${entityId}`,
      taskId: activeExec.taskId,
      occurrenceId: activeExec.occurrenceId,
      title: activeExec.title,
      plannedDurationMinutes: activeExec.plannedDurationMinutes || 30,
      category: activeExec.category || "DEEP_WORK",
    });
  } else if (
    activeExec &&
    activeExec.status === "ACTIVE" &&
    (activeExec as any).durationMode !== "OPEN_ENDED" &&
    activeExec.startedAtMs &&
    activeExec.plannedDurationMinutes > 0
  ) {
    const plannedEndUtc =
      activeExec.startedAtMs + activeExec.plannedDurationMinutes * 60_000;
    if (nowMs >= plannedEndUtc) {
      const entityId = activeExec.occurrenceId || activeExec.taskId || "task";
      queue.push({
        kind: "TASK_END_CHECKIN",
        id: `task_end_${entityId}_${plannedEndUtc}`,
        taskId: activeExec.taskId,
        occurrenceId: activeExec.occurrenceId,
        title: activeExec.title,
        elapsedMinutes: Math.max(
          activeExec.plannedDurationMinutes,
          Math.round((nowMs - activeExec.startedAtMs) / 60_000)
        ),
        plannedEndUtc,
        category: activeExec.category || "DEEP_WORK",
      });
    }
  }

  // 2. Morning wake-up check-in (first open of the day or Slot 0 pending)
  if (checkinMode !== "manual") {
    const slots: any[] = Array.isArray(scheduleDoc?.slots) ? scheduleDoc.slots : [];
    const slot0 = slots.find((s) => s.slotIndex === 0);
    const hasCompletedWake = Boolean(
      sessionDoc?.wakeTimestampUtc &&
        (!slot0 || (slot0.status !== "PENDING" && slot0.status !== "SNOOZED"))
    );
    const needsWakeCheckin =
      !hasCompletedWake &&
      (!sessionDoc ||
        !sessionDoc.wakeTimestampUtc ||
        (slot0 &&
          (slot0.status === "PENDING" || slot0.status === "SNOOZED") &&
          nowMs < slot0.expireAtUtc));

    if (needsWakeCheckin) {
      let suggestedSleepHours: number | undefined;
      let suggestedSleepTime: string | undefined;
      let suggestedWakeTime: string | undefined;
      let suggestedSleepSource: string | undefined;
      try {
        const { resolveAuthoritativeSleepWindow } = await import("@/server/services/sleepArbitrator");
        const resolved = await resolveAuthoritativeSleepWindow({
          userId,
          wakeTimestampUtc: nowMs,
          timezone,
        });
        if (resolved) {
          suggestedSleepHours = resolved.hours;
          suggestedSleepTime = resolved.sleepTime;
          suggestedWakeTime = resolved.wakeTime;
          suggestedSleepSource = resolved.source;
        }
      } catch {
        // Non-fatal preview lookup
      }
      queue.push({
        kind: "MORNING_WAKE_CHECKIN",
        id: `wake_${todayDate}`,
        date: todayDate,
        hasSession: Boolean(sessionDoc),
        slotIndex: 0,
        defaultSleepHours: suggestedSleepHours ? Math.round(suggestedSleepHours) : 7,
        ...(suggestedSleepHours !== undefined ? { suggestedSleepHours } : {}),
        ...(suggestedSleepTime ? { suggestedSleepTime } : {}),
        ...(suggestedWakeTime ? { suggestedWakeTime } : {}),
        ...(suggestedSleepSource ? { suggestedSleepSource } : {}),
      });
    }

    // 3. Daytime Energy & Stress Pulse (Slots 1..N-1)
    const duePulseSlot = slots
      .filter(
        (s) =>
          s.slotIndex >= 1 &&
          (s.status === "PENDING" || s.status === "SNOOZED") &&
          s.scheduledAtUtc <= nowMs &&
          nowMs < s.expireAtUtc
      )
      .sort((a, b) => a.scheduledAtUtc - b.scheduledAtUtc)[0];

    if (duePulseSlot) {
      queue.push({
        kind: "ENERGY_STRESS_PULSE",
        id: `slot_${todayDate}_${duePulseSlot.slotIndex}`,
        date: todayDate,
        slotIndex: duePulseSlot.slotIndex,
        scheduledAtUtc: duePulseSlot.scheduledAtUtc,
        snoozeCount: duePulseSlot.snoozeCount ?? 0,
      });
    }

    // 4. Evening Reflection (only when user explicitly configures a wind-down time)
    if (windDownTime !== null && sessionDoc && !sessionDoc.isComplete) {
      const wakeAnchorMs =
        scheduleDoc?.wakeTimestampUtc || sessionDoc.wakeTimestampUtc || nowMs;
      effectiveEodPromptAtUtc = dailyCheckinScheduler.resolveWindDownUtc(
        wakeAnchorMs,
        windDownTime,
        timezone
      );
      if (scheduleDoc && scheduleDoc.eodPromptAtUtc !== effectiveEodPromptAtUtc) {
        scheduleDoc.eodPromptAtUtc = effectiveEodPromptAtUtc;
        await scheduleDoc.save();
      }
      if (nowMs >= effectiveEodPromptAtUtc) {
        queue.push({
          kind: "EOD_REFLECTION",
          id: `eod_${todayDate}_${windDownTime}`,
          date: todayDate,
        });
      }
    }
  }

  // Compute deterministic nextCheckAtUtc
  const futureTimestamps: number[] = [];
  if (Array.isArray(scheduleDoc?.slots)) {
    for (const s of scheduleDoc.slots) {
      if ((s.status === "PENDING" || s.status === "SNOOZED") && s.scheduledAtUtc > nowMs) {
        futureTimestamps.push(s.scheduledAtUtc);
      }
    }
  }
  if (effectiveEodPromptAtUtc && effectiveEodPromptAtUtc > nowMs) {
    futureTimestamps.push(effectiveEodPromptAtUtc);
  }
  if (surfaceProjection.upcomingCommitment?.startsAtMs) {
    const upMs = surfaceProjection.upcomingCommitment.startsAtMs;
    if (upMs > nowMs) futureTimestamps.push(upMs);
  }

  const earliestFuture =
    futureTimestamps.length > 0 ? Math.min(...futureTimestamps) : nowMs + 60_000;
  const nextCheckAtUtc = Math.min(earliestFuture, nowMs + 60_000);

  const scheduleSlots = Array.isArray(scheduleDoc?.slots)
    ? scheduleDoc.slots
        .filter((s: any) => s.status === "PENDING" || s.status === "SNOOZED")
        .map((s: any) => ({
          slotIndex: s.slotIndex,
          kind: s.kind,
          scheduledAtUtc: s.scheduledAtUtc,
          expireAtUtc: s.expireAtUtc,
          status: s.status,
          snoozeCount: s.snoozeCount ?? 0,
        }))
    : [];

  return NextResponse.json({
    visible: queue.length > 0,
    activePrompt: queue[0] ?? null,
    queuedCount: Math.max(0, queue.length - 1),
    activeExecution: activeExec ?? null,
    nextCheckAtUtc,
    date: todayDate,
    eodPromptAtUtc: effectiveEodPromptAtUtc,
    scheduleSlots,
  });
}
