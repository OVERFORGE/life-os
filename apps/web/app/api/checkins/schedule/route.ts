import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { getTodayDateString } from "@/utils/date";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { dailyCheckinScheduler, SchedulerCheckinScheduleDTO } from "@life-os/execution-kernel";

export async function GET(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const url = new URL(req.url);
  const dateParam = url.searchParams.get("date");

  await connectDB();

  const doc: any = dateParam
    ? await DailyCheckinScheduleModel.findOne({ userId, date: dateParam })
    : (await DailyCheckinScheduleModel.findOne({ userId }).sort({ date: -1 })) ||
      (await DailyCheckinScheduleModel.findOne({ userId, date: getTodayDateString() }));

  if (!doc) {
    return NextResponse.json({ schedule: null });
  }

  const dto: SchedulerCheckinScheduleDTO = {
    userId: doc.userId,
    date: doc.date,
    wakeTimestampUtc: doc.wakeTimestampUtc,
    targetSleepTimestampUtc: doc.targetSleepTimestampUtc,
    wakingWindowMinutes: doc.wakingWindowMinutes,
    intervalMinutes: doc.intervalMinutes,
    configuredCount: doc.configuredCount,
    slots: doc.slots.map((s: any) => ({
      slotIndex: s.slotIndex,
      kind: s.kind,
      scheduledAtUtc: s.scheduledAtUtc,
      expireAtUtc: s.expireAtUtc,
      status: s.status,
      snoozeCount: s.snoozeCount,
      suppressedByEventId: s.suppressedByEventId ?? null,
      completedAtUtc: s.completedAtUtc ?? null,
    })),
  };

  const swept = dailyCheckinScheduler.sweepExpiredSlots(dto, Date.now());
  const changed = swept.slots.some((s, idx) => s.status !== doc.slots[idx]?.status);
  if (changed) {
    swept.slots.forEach((s, idx) => {
      if (doc.slots[idx]) {
        doc.slots[idx].status = s.status;
      }
    });
    await doc.save();
  }

  const { fetchAuthoritativeSurfaceProjection } = await import(
    "@/server/services/surfaceProjection.service"
  );
  const surface = await fetchAuthoritativeSurfaceProjection(
    userId,
    req.headers.get("x-timezone") || undefined
  ).catch(() => null);
  const taskPrompts: Array<Record<string, any>> = [];
  const activeExec: any = surface?.activeExecution;
  if (activeExec && activeExec.status === "PROPOSAL_PENDING") {
    const entityId = activeExec.occurrenceId || activeExec.taskId || "task";
    taskPrompts.push({
      id: `task_start_${entityId}`,
      kind: "TASK_START_PROMPT",
      date: doc?.date || getTodayDateString(),
      scheduledAtUtc: Date.now(),
      title: activeExec.title || "Focus block ready",
      subtitle: "Ready to start?",
      taskId: activeExec.taskId || "",
      occurrenceId: activeExec.occurrenceId || "",
    });
  } else if (
    activeExec &&
    activeExec.status === "ACTIVE" &&
    activeExec.durationMode !== "OPEN_ENDED" &&
    activeExec.startedAtMs &&
    activeExec.plannedDurationMinutes > 0
  ) {
    const plannedEndUtc =
      activeExec.startedAtMs + activeExec.plannedDurationMinutes * 60_000;
    const entityId = activeExec.occurrenceId || activeExec.taskId || "task";
    taskPrompts.push({
      id: `task_end_${entityId}_${plannedEndUtc}`,
      kind: "TASK_END_CHECKIN",
      date: doc?.date || getTodayDateString(),
      scheduledAtUtc: plannedEndUtc,
      title: activeExec.title || "Wrapping up?",
      subtitle: "Done or need more time?",
      taskId: activeExec.taskId || "",
      occurrenceId: activeExec.occurrenceId || "",
    });
  }

  return NextResponse.json({
    schedule: doc ? doc.toObject() : null,
    taskPrompts,
  });
}
