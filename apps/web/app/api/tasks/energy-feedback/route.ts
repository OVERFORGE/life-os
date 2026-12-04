import crypto from "crypto";
import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { getTodayDateString } from "@/utils/date";
import { Task } from "@/server/db/models/Task";
import { User } from "@/server/db/models/User";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import {
  checkinSuppressionEngine,
  SchedulerCheckinScheduleDTO,
  OutboxStorageService,
  OutboxEventDraft,
} from "@life-os/execution-kernel";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const body: any = await req.json().catch(() => ({}));
  const { taskId, taskDifficulty, currentEnergy, actualDurationMinutes } = body;

  if (!taskId || typeof taskDifficulty !== "number" || taskDifficulty < 1 || taskDifficulty > 5) {
    return NextResponse.json(
      { error: "taskId and taskDifficulty (1-5) are required" },
      { status: 400 }
    );
  }

  await connectDB();

  const task: any = await Task.findOne({ _id: taskId, userId });
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  const nowUtc = Date.now();
  const clampedDifficulty = Math.round(taskDifficulty);
  const hasCurrentEnergy =
    typeof currentEnergy === "number" && currentEnergy >= 1 && currentEnergy <= 5;
  const clampedCurrentEnergy = hasCurrentEnergy ? Math.round(currentEnergy) : undefined;

  const currentVersion = Number(task.version ?? 0);
  const currentEpoch = Number(task.mutationEpoch ?? 0);
  const nextVersion = currentVersion + 1;
  const aggregateId = String(task._id);
  const clientMutationId =
    typeof body?.clientMutationId === "string" && body.clientMutationId.trim()
      ? body.clientMutationId.trim()
      : `mut_task_feedback_${userId}_${aggregateId}_${Math.floor(nowUtc / 1000)}`;
  const diffHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ clampedDifficulty, clampedCurrentEnergy, actualDurationMinutes }))
    .digest("hex");

  const eventId = `evt_task_fb_${crypto.randomBytes(6).toString("hex")}`;
  const eventDraft: OutboxEventDraft = {
    userId,
    category: "DOMAIN_EVENT",
    type: "domain.task.energy_feedback",
    aggregateId,
    aggregateType: "task",
    aggregateVersion: nextVersion,
    source: "web.tasks.energy_feedback",
    payload: {
      taskId: aggregateId,
      userId,
      taskDifficulty: clampedDifficulty,
      categoryKey: String(task.categoryKey || task.category || "general"),
      ...(clampedCurrentEnergy !== undefined ? { currentEnergy: clampedCurrentEnergy } : {}),
      ...(typeof actualDurationMinutes === "number" ? { actualDurationMinutes } : {}),
      reportedAtUtc: nowUtc,
    },
    occurredAt: new Date(nowUtc),
  };

  const domainUpdates: Record<string, any> = {
    "metadata.actualEnergyCost": clampedDifficulty,
  };
  if (typeof actualDurationMinutes === "number" && actualDurationMinutes > 0) {
    domainUpdates["metadata.actualDurationMinutes"] = Math.round(actualDurationMinutes);
  }

  await OutboxStorageService.getInstance().persistWithStandaloneFencing({
    userId,
    aggregateModel: Task,
    aggregateId,
    clientMutationId,
    diffHash,
    expectedVersion: currentVersion,
    fencingEpoch: currentEpoch,
    domainUpdates,
    eventDrafts: [eventDraft],
  });

  // Suppress at most one nearby scheduled energy check-in ONLY if currentEnergy was reported
  let suppressedSlotIndex: number | null = null;
  if (hasCurrentEnergy && clampedCurrentEnergy !== undefined) {
    const userDoc: any = await User.findById(userId).select("timezone").lean();
    const today = getTodayDateString(userDoc?.timezone || undefined);
    const scheduleDoc: any =
      (await DailyCheckinScheduleModel.findOne({ userId, date: today })) ||
      (await DailyCheckinScheduleModel.findOne({ userId }).sort({ date: -1 }));

    if (scheduleDoc) {
      const dto: SchedulerCheckinScheduleDTO = {
        userId: scheduleDoc.userId,
        date: scheduleDoc.date,
        wakeTimestampUtc: scheduleDoc.wakeTimestampUtc,
        targetSleepTimestampUtc: scheduleDoc.targetSleepTimestampUtc,
        wakingWindowMinutes: scheduleDoc.wakingWindowMinutes,
        intervalMinutes: scheduleDoc.intervalMinutes,
        configuredCount: scheduleDoc.configuredCount,
        slots: scheduleDoc.slots.map((s: any) => ({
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

      const updated = checkinSuppressionEngine.suppressForTaskFeedback(
        dto,
        eventId,
        nowUtc,
        true
      );

      updated.slots.forEach((s, idx) => {
        if (scheduleDoc.slots[idx] && scheduleDoc.slots[idx].status !== s.status) {
          scheduleDoc.slots[idx].status = s.status;
          scheduleDoc.slots[idx].suppressedByEventId = s.suppressedByEventId;
          suppressedSlotIndex = s.slotIndex;
        }
      });

      if (suppressedSlotIndex !== null) {
        await scheduleDoc.save();
      }
    }

    await upsertDailyLogWithOutbox({
      userId,
      date: today,
      dotUpdates: {
        "mental.energy": clampedCurrentEnergy,
        "mental.scaleVersion": 5,
      },
      preserveSignals: true,
      options: {
        clientMutationId: `${clientMutationId}_energy_log`,
        source: "web.tasks.energy_feedback",
      },
    });
  }

  return NextResponse.json({
    success: true,
    taskId: aggregateId,
    taskDifficulty: clampedDifficulty,
    currentEnergy: clampedCurrentEnergy ?? null,
    suppressedSlotIndex,
  });
}
