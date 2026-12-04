import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { fetchAuthoritativeSurfaceProjection } from "@/server/services/surfaceProjection.service";
import { dailyCheckinScheduler, getActiveDate } from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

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
      kind: "MORNING_WAKE_CHECKIN";
      id: string;
      date: string;
      hasSession: boolean;
      slotIndex: number;
      defaultSleepHours: number;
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
  const timezone = user?.settings?.timezone || headerTz || "UTC";
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;
  const checkinMode = user?.preferences?.checkinMode || "auto_waking_window";
  const todayDate = getActiveDate(timezone, dayRolloverHour, new Date(nowMs));

  const [sessionDoc, scheduleDoc, surfaceProjection] = await Promise.all([
    DailySession.findOne({ userId, date: todayDate }).lean() as Promise<any>,
    DailyCheckinScheduleModel.findOne({ userId, date: todayDate }),
    fetchAuthoritativeSurfaceProjection(userId, timezone),
  ]);

  if (scheduleDoc && Array.isArray(scheduleDoc.slots)) {
    const dto = {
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
    const swept = dailyCheckinScheduler.sweepExpiredSlots(dto, nowMs);
    let changed = false;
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
  }

  // 2. Morning wake-up check-in (first open of the day or Slot 0 pending)
  if (checkinMode !== "manual") {
    const slots: any[] = Array.isArray(scheduleDoc?.slots) ? scheduleDoc.slots : [];
    const slot0 = slots.find((s) => s.slotIndex === 0);
    const needsWakeCheckin =
      !sessionDoc ||
      (slot0 &&
        (slot0.status === "PENDING" || slot0.status === "SNOOZED") &&
        nowMs < slot0.expireAtUtc);

    if (needsWakeCheckin) {
      queue.push({
        kind: "MORNING_WAKE_CHECKIN",
        id: `wake_${todayDate}`,
        date: todayDate,
        hasSession: Boolean(sessionDoc),
        slotIndex: 0,
        defaultSleepHours: 7,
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

    // 4. Evening Reflection
    if (
      sessionDoc &&
      !sessionDoc.isComplete &&
      scheduleDoc?.eodPromptAtUtc &&
      nowMs >= scheduleDoc.eodPromptAtUtc
    ) {
      queue.push({
        kind: "EOD_REFLECTION",
        id: `eod_${todayDate}`,
        date: todayDate,
      });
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
  if (scheduleDoc?.eodPromptAtUtc && scheduleDoc.eodPromptAtUtc > nowMs) {
    futureTimestamps.push(scheduleDoc.eodPromptAtUtc);
  }
  if (surfaceProjection.upcomingCommitment?.startsAtMs) {
    const upMs = surfaceProjection.upcomingCommitment.startsAtMs;
    if (upMs > nowMs) futureTimestamps.push(upMs);
  }

  const earliestFuture =
    futureTimestamps.length > 0 ? Math.min(...futureTimestamps) : nowMs + 60_000;
  const nextCheckAtUtc = Math.min(earliestFuture, nowMs + 60_000);

  return NextResponse.json({
    visible: queue.length > 0,
    activePrompt: queue[0] ?? null,
    queuedCount: Math.max(0, queue.length - 1),
    activeExecution: activeExec ?? null,
    nextCheckAtUtc,
  });
}
