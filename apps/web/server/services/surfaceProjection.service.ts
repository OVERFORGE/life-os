import {
  InteractionSurfaceService,
  IInteractionSurfaceProjection,
  TemporalOccurrence,
  ExecutionChronicleEntry,
  getActiveDate,
  parseLocalToUTC,
} from "@life-os/execution-kernel";
import { connectDB } from "@/server/db/connect";

function reconcilePlannedIntervalForTimezone(
  dateOnly: string,
  plannedInterval: any,
  userTimezone: string
) {
  if (!plannedInterval || typeof plannedInterval.startMinute !== "number") {
    return plannedInterval;
  }

  const startMin = Math.max(0, Math.min(1439, Math.round(plannedInterval.startMinute)));
  const durationMinutes = Math.max(
    1,
    Number(plannedInterval.durationMinutes) ||
      Math.max(15, (Number(plannedInterval.endMinute) || startMin + 30) - startMin)
  );
  const sh = String(Math.floor(startMin / 60)).padStart(2, "0");
  const sm = String(startMin % 60).padStart(2, "0");
  const occDate = plannedInterval.dateOnly || dateOnly;

  const existingStartIso = typeof plannedInterval.startIsoUtc === "string" ? plannedInterval.startIsoUtc : "";
  const existingTz = plannedInterval.timezone;
  const looksNaiveUtc =
    existingStartIso === `${occDate}T${sh}:${sm}:00Z` ||
    existingStartIso === `${occDate}T${sh}:${sm}:00.000Z`;
  const needsReconcile =
    !existingStartIso ||
    (userTimezone !== "UTC" && (!existingTz || existingTz === "UTC" || existingTz !== userTimezone || looksNaiveUtc));

  if (!needsReconcile) {
    return plannedInterval;
  }

  try {
    const startUtc = parseLocalToUTC(occDate, `${sh}:${sm}`, userTimezone);
    if (!isNaN(startUtc.getTime())) {
      const endUtc = new Date(startUtc.getTime() + durationMinutes * 60 * 1000);
      return {
        ...plannedInterval,
        dateOnly: occDate,
        startIsoUtc: startUtc.toISOString(),
        endIsoUtc: endUtc.toISOString(),
        timezone: userTimezone,
      };
    }
  } catch {
    // Keep original interval if timezone parsing fails
  }
  return plannedInterval;
}

export async function fetchAuthoritativeSurfaceProjection(
  userId: string,
  timezoneHint?: string
): Promise<IInteractionSurfaceProjection> {
  await connectDB();

  const now = Date.now();
  const { User } = await import("@/server/db/models/User");
  const mongoose = (await import("mongoose")).default;
  const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
  const userDoc = await User.findById(userId).select("settings preferences").lean();
  const savedTz =
    (userDoc as any)?.settings?.timezone && (userDoc as any).settings.timezone !== "UTC"
      ? (userDoc as any).settings.timezone
      : null;
  const validHintTz = timezoneHint && timezoneHint !== "UTC" ? timezoneHint : null;
  const userTimezone =
    savedTz || validHintTz || (userDoc as any)?.settings?.timezone || timezoneHint || "UTC";
  const dayRolloverHour = (userDoc as any)?.preferences?.dayRolloverHour ?? 4;

  const todayDateOnly = getActiveDate(userTimezone, dayRolloverHour, new Date(now));

  const { TemporalOccurrence: TemporalOccModel } = await import(
    "@/server/db/models/TemporalOccurrence"
  );
  const { ExecutionChronicle: ChronicleModel } = await import(
    "@/server/db/models/ExecutionChronicle"
  );
  const { Task: TaskModel } = await import("@/server/db/models/Task");

  const [occurrencesDocs, chroniclesDocs, pendingTasks] = await Promise.all([
    TemporalOccModel.find({
      userId: String(userId),
      dateOnly: todayDateOnly,
    }).lean(),
    ChronicleModel.find({
      userId: String(userId),
      startedAtMs: { $gte: now - 24 * 60 * 60 * 1000 },
    })
      .sort({ startedAtMs: -1 })
      .limit(20)
      .lean(),
    TaskModel.find({
      userId: { $in: [userId, userObjId] },
      status: { $in: ["pending", "in_progress"] },
      $or: [
        { dueDate: todayDateOnly },
        { dueDate: "today" },
        { reminders: { $elemMatch: { $gte: new Date(now - 24 * 60 * 60 * 1000) } } },
        { reminders: { $elemMatch: { $gte: new Date(now - 24 * 60 * 60 * 1000).toISOString() } } },
      ],
    }).lean(),
  ]);

  const occurrences: TemporalOccurrence[] = (occurrencesDocs as any[]).map(
    (doc) => ({
      occurrenceId: doc.occurrenceId,
      userId: doc.userId,
      seriesId: doc.seriesId,
      title: doc.title,
      kind: doc.kind,
      dateOnly: doc.dateOnly,
      plannedInterval: reconcilePlannedIntervalForTimezone(
        doc.dateOnly,
        doc.plannedInterval,
        userTimezone
      ),
      locationContext: doc.locationContext,
      rigidity: doc.rigidity,
      status: doc.status,
      linkedEntity: doc.linkedEntity,
      version: doc.version,
      overrideType: doc.overrideType,
      createdAt: doc.createdAt ? new Date(doc.createdAt).getTime() : now,
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).getTime() : now,
    })
  );

  const linkedTaskIds = new Set(
    occurrences
      .filter((o) => o.linkedEntity?.entityType === "task" && o.linkedEntity?.entityId)
      .map((o) => String(o.linkedEntity?.entityId))
  );

  // Synthesize TemporalOccurrences for today's pending tasks that have a dueTime OR reminders
  for (const task of pendingTasks as any[]) {
    if (linkedTaskIds.has(String(task._id))) continue;
    let dueTime = task.dueTime;
    let dueDate = task.dueDate || todayDateOnly;
    if (dueDate === "today") dueDate = todayDateOnly;
    let startUtc: Date | null = null;

    if (dueTime) {
      try {
        startUtc = parseLocalToUTC(dueDate, dueTime, userTimezone);
      } catch (_) { }
    }

    if (!startUtc && task.reminders && task.reminders.length > 0) {
      for (const r of task.reminders) {
        const rDate = new Date(r);
        if (!isNaN(rDate.getTime())) {
          startUtc = rDate;
          dueTime = rDate.toLocaleTimeString("en-GB", {
            timeZone: userTimezone,
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
          });
          break;
        }
      }
    }

    if (startUtc && dueTime) {
      try {
        const [sh, sm] = String(dueTime).split(":").map(Number);
        const startMinute = (sh || 0) * 60 + (sm || 0);
        const durationMinutes = task.metadata?.estimatedDuration || 15;
        const endMinute = Math.min(1439, startMinute + durationMinutes);
        const endUtc = new Date(startUtc.getTime() + durationMinutes * 60 * 1000);
        occurrences.push({
          occurrenceId: `task_occ_${task._id}`,
          userId: String(task.userId),
          title: task.title,
          kind: "WORK_SESSION",
          dateOnly: dueDate,
          plannedInterval: {
            dateOnly: dueDate,
            startMinute,
            endMinute,
            durationMinutes,
            startIsoUtc: startUtc.toISOString(),
            endIsoUtc: endUtc.toISOString(),
            timezone: userTimezone,
            isMidnightCrossing: false,
          },
          locationContext: {
            category: "CUSTOM",
            label: "LifeOS Task",
            requiresPhysicalTransit: false,
          },
          rigidity: "ELASTIC",
          status: "SCHEDULED",
          linkedEntity: { entityType: "task", entityId: String(task._id) },
          version: 1,
          overrideType: "NONE",
          createdAt: task.createdAt ? new Date(task.createdAt).getTime() : now,
          updatedAt: task.updatedAt ? new Date(task.updatedAt).getTime() : now,
        });
      } catch (_) { }
    }
  }

  const chronicles: ExecutionChronicleEntry[] = (chroniclesDocs as any[]).map(
    (doc) => ({
      chronicleId: doc.chronicleId,
      userId: doc.userId,
      occurrenceId: doc.occurrenceId,
      entityType: doc.entityType,
      entityId: doc.entityId,
      title: doc.title,
      startedAtMs: doc.startedAtMs,
      endedAtMs: doc.endedAtMs,
      durationMinutes: doc.durationMinutes,
      interruptionsCount: doc.interruptionsCount || 0,
      completedWorkUnits: doc.completedWorkUnits,
      notes: doc.notes,
      source: doc.source || "web_manual",
      isPaused: Boolean(doc.isPaused),
      pausedAtMs: typeof doc.pausedAtMs === "number" ? doc.pausedAtMs : undefined,
      createdAt: doc.createdAt ? new Date(doc.createdAt).getTime() : now,
    })
  );

  // Sort occurrences: closest start time, and prioritize tasks when starting at similar times
  occurrences.sort((a, b) => {
    const timeA = a.plannedInterval?.startIsoUtc ? new Date(a.plannedInterval.startIsoUtc).getTime() : 0;
    const timeB = b.plannedInterval?.startIsoUtc ? new Date(b.plannedInterval.startIsoUtc).getTime() : 0;
    if (Math.abs(timeA - timeB) > 60000) return timeA - timeB;
    const isTaskA = a.linkedEntity?.entityType === "task" ? 1 : 0;
    const isTaskB = b.linkedEntity?.entityType === "task" ? 1 : 0;
    if (isTaskA !== isTaskB) return isTaskB - isTaskA;
    return timeA - timeB;
  });

  const surfaceService = InteractionSurfaceService.getInstance();
  return await surfaceService.computeSurfaceProjection(userId, {
    referenceTimeMs: now,
    occurrences,
    chronicles,
  });
}
