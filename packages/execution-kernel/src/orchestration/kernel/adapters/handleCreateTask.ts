// server/llm/executionHandlers/handleCreateTask.ts
import { requireKernelBinding } from "../../../persistence/KernelAppBindings";
const createTask = (...args: any[]) => requireKernelBinding("taskEngine").createTask(...args);
import { User } from "../../../server/db/models/User";
import { Goal } from "../../../server/db/models/Goal";
import { BehavioralProfile } from "../../../server/db/models/BehavioralProfile";
import { getActiveDate, parseLocalToUTC } from "../../../automation/timeUtils";
import { validateAndNormalizeTaskCreate } from "../../../validation/TaskSchemaValidator";
import { taskEnergyEstimator } from "../../../worldv2/TaskEnergyEstimator";

// Helper to locally resolve dates for reminders
function resolveDateForReminders(raw: string, timezone?: string): string {
  const today = getActiveDate(timezone);
  if (!raw) return today;
  const lower = raw.toLowerCase().trim();
  if (lower === "today") return today;
  if (lower === "tomorrow") {
    const d = new Date(today);
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  if (lower === "yesterday") {
    const d = new Date(today);
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return today; // Fallback for hallucinations like "this Sunday"
}

export async function handleCreateTask(payload: any, userId: string) {
  const user = await User.findById(userId).select("settings").lean();
  const timezone = payload?.timezone || (user as any)?.settings?.timezone || "UTC";

  // If goalTitle was passed instead of goalId, resolve it
  let goalId = payload.goalId ?? null;
  let resolvedGoalTitle: string | null = payload.goalTitle ?? null;
  if (!goalId && payload.goalTitle) {
    const lower = String(payload.goalTitle).toLowerCase().trim();
    if (lower && lower !== "none" && lower !== "null") {
      const goals = await Goal.find({ userId }).select("_id title").lean();
      const match = goals.find(
        (g) =>
          g.title.toLowerCase() === lower ||
          g.title.toLowerCase().includes(lower) ||
          lower.includes(g.title.toLowerCase())
      );
      if (match) {
        goalId = String(match._id);
        resolvedGoalTitle = match.title;
      }
    }
  }

  const validation = validateAndNormalizeTaskCreate(
    { ...payload, goalId },
    {
      timezone,
      referenceTimeMs: payload?.referenceTimeMs,
      explicitPriorityProvided: Boolean(payload?.explicitPriorityProvided || payload?.priority),
    }
  );
  if (!validation.valid) {
    return {
      type: "create_task",
      success: false,
      error: validation.errors.join(" "),
    };
  }
  const normalized = validation.data;

  // Resolve reminder times to absolute ISO Date strings
  const reminders: string[] = [];
  const now = new Date();
  const dueDate = resolveDateForReminders(normalized.dueDate, timezone);
  let dueTime = normalized.dueTime;

  // Case A: relative offset (e.g. "in one hour" → reminderOffsetMinutes: 60, "in 2 mins" → 2)
  if (payload.reminderOffsetMinutes && !isNaN(Number(payload.reminderOffsetMinutes))) {
    const ms = Number(payload.reminderOffsetMinutes) * 60 * 1000;
    const targetDate = new Date(now.getTime() + ms);
    reminders.push(targetDate.toISOString());
    if (!dueTime) {
      dueTime = targetDate.toLocaleTimeString("en-GB", {
        timeZone: timezone || "UTC",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
      });
    }
  }

  // Case B: explicit HH:MM times on the dueDate (e.g. reminderTimes: ["13:00", "15:30"])
  if (Array.isArray(payload.reminderTimes)) {
    for (const t of payload.reminderTimes) {
      const match = String(t).match(/^(\d{1,2}):(\d{2})$/);
      if (match) {
        const base = parseLocalToUTC(dueDate, `${match[1].padStart(2, "0")}:${match[2]}`, timezone);
        reminders.push(base.toISOString());
      }
    }
  }

  // Case C: already-resolved ISO strings passed directly
  if (Array.isArray(normalized.reminders)) {
    for (const r of normalized.reminders) {
      if (typeof r === "string" && r.includes("T")) {
        reminders.push(r);
      }
    }
  }

  // Case D: If dueTime is specified and reminders is still empty, automatically add due timestamp as reminder!
  if (reminders.length === 0 && dueTime) {
    const match = String(dueTime).match(/^(\d{1,2}):(\d{2})$/);
    if (match) {
      const base = parseLocalToUTC(dueDate, `${match[1].padStart(2, "0")}:${match[2]}`, timezone);
      reminders.push(base.toISOString());
    }
  }

  // Deduplicate and filter out stale reminders if future reminders are present
  const uniqueReminders = Array.from(new Set(reminders));
  const futureReminders = uniqueReminders.filter((r) => new Date(r).getTime() > now.getTime() - 60000);
  const finalReminders = futureReminders.length > 0 ? futureReminders : uniqueReminders;

  // If dueTime was not set, but we have valid reminders, derive local dueTime from the first reminder
  if (!dueTime && finalReminders.length > 0) {
    const firstRem = new Date(finalReminders[0]);
    if (!isNaN(firstRem.getTime())) {
      dueTime = firstRem.toLocaleTimeString("en-GB", {
        timeZone: timezone || "UTC",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
      });
    }
  }

  let learnedProfile: { learnedTaskArchetypes?: any[] } | null = null;
  try {
    learnedProfile = (await BehavioralProfile.findOne({ userId })
      .select("learnedTaskArchetypes")
      .lean()) as { learnedTaskArchetypes?: any[] } | null;
  } catch {
    learnedProfile = null;
  }

  const hasExplicitEnergy = Boolean(
    payload?.explicitEnergyCostProvided ||
      (payload?.metadata?.energyCostSource === "USER_EXPLICIT" &&
        payload?.metadata?.energyCost !== undefined &&
        payload?.metadata?.energyCost !== null)
  );
  const energyEstimate = taskEnergyEstimator.estimate({
    explicitEnergyCost: hasExplicitEnergy ? normalized.metadata.energyCost : undefined,
    llmSuggestedEnergyCost: !hasExplicitEnergy ? normalized.metadata.energyCost : undefined,
    estimatedDuration: normalized.metadata.estimatedDuration,
    categoryKey: payload?.categoryKey || resolvedGoalTitle || "general",
    learnedProfile,
  });

  const enrichedMetadata = {
    ...normalized.metadata,
    energyCost: energyEstimate.energyCost,
    estimatedDuration: energyEstimate.estimatedDuration,
    energyCostSource: energyEstimate.source,
    archetypeKey: energyEstimate.archetypeKey,
  };

  const dependencies = Array.isArray(payload?.dependencies)
    ? payload.dependencies.filter((d: unknown) => typeof d === "string" && d.trim().length > 0)
    : undefined;

  const milestoneId =
    typeof payload?.milestoneId === "string" && payload.milestoneId.trim()
      ? payload.milestoneId.trim()
      : undefined;

  const result = await createTask(
    userId,
    {
      title: normalized.title,
      description: normalized.description,
      dueDate,
      dueTime: dueTime || undefined,
      priority: normalized.priority,
      recurring: normalized.recurring || undefined,
      goalId: goalId || undefined,
      milestoneId,
      parentTaskId: normalized.parentTaskId || undefined,
      dependencies,
      reminders: finalReminders,
      metadata: enrichedMetadata,
      subtasks: normalized.subtasks,
    } as any,
    timezone
  );

  // Keep Goal.milestones[].linkedTaskIds synchronized when milestoneId + goalId are provided
  if (result.success && result.task?._id && goalId && milestoneId) {
    try {
      const tid = String(result.task._id);
      await Goal.updateOne(
        { _id: goalId, "milestones.milestoneId": milestoneId },
        { $addToSet: { "milestones.$.linkedTaskIds": tid } }
      );
    } catch {
      // Non-fatal linking sync
    }
  }

  const reminderCount = finalReminders.length;
  return {
    type: "create_task",
    success: result.success,
    taskId: result.task?._id ? String(result.task._id) : undefined,
    task: result.task,
    title: result.task?.title,
    taskTitle: result.task?.title,
    dueDate: result.task?.dueDate || dueDate,
    dueTime: result.task?.dueTime || dueTime || null,
    priority: result.task?.priority || normalized.priority,
    recurring: result.task?.recurring ? result.task.recurring.type : null,
    goalId: goalId || null,
    goalTitle: resolvedGoalTitle,
    linkedGoal: Boolean(goalId),
    metadata: result.task?.metadata || normalized.metadata,
    subtasks: result.task?.subtasks || normalized.subtasks,
    remindersSet: reminderCount,
  };
}
