import mongoose from "mongoose";
import crypto from "node:crypto";
import { OutboxStorageService, OutboxEventDraft } from "../../../events/persistence/OutboxStorageService";
import { LifeSignal } from "../../../server/db/models/LifeSignal";
import { Goal } from "../../../server/db/models/Goal";
import { Task } from "../../../server/db/models/Task";
import { GoalStatsModel } from "../../../server/db/models/GoalStatsModel";
import { requireKernelBinding } from "../../../persistence/KernelAppBindings";
import {
  getDefaultTargetDaysPerWeek,
  normalizeCustomSignalKey,
  normalizeSignalWeights,
  resolveCanonicalSignalKey,
} from "../../../signals/SignalCatalog";

const evaluateGoal = (...args: any[]) => requireKernelBinding("goalEngine").evaluateGoal(...args);
const upsertCatalogDocWithOutbox = (...args: any[]) => requireKernelBinding("catalogMutationEngine").upsertCatalogDocWithOutbox(...args);

export async function handleCreateGoal(
  payload: any,
  userId: string,
  goalModel: any = Goal,
  outboxService: OutboxStorageService = OutboxStorageService.getInstance()
) {
  console.log("CREATE GOAL PAYLOAD:", payload);

  const nature: "finite_deliverable" | "habitual_cadence" =
    payload.nature === "finite_deliverable" || payload.type === "deliverable" || (Array.isArray(payload.milestones) && payload.milestones.length > 0)
      ? "finite_deliverable"
      : "habitual_cadence";

  // Build normalized weighted signals list (supports both string keys and rich signal objects)
  const rawSignals: Array<{
    key: string;
    weight: number;
    direction: "higher_better" | "lower_better";
    targetDaysPerWeek: number;
    targetValue: number | null;
    unit: string | null;
  }> = [];
  const seenKeys = new Set<string>();

  if (Array.isArray(payload.signals)) {
    for (const s of payload.signals) {
      if (typeof s === "string" && s.trim()) {
        const k = resolveCanonicalSignalKey(s.trim());
        if (k && !seenKeys.has(k)) {
          seenKeys.add(k);
          rawSignals.push({
            key: k,
            weight: 25,
            direction: "higher_better",
            targetDaysPerWeek: getDefaultTargetDaysPerWeek(k),
            targetValue: null,
            unit: null,
          });
        }
      } else if (s && typeof s === "object" && s.key) {
        const k = resolveCanonicalSignalKey(String(s.key).trim());
        if (k && !seenKeys.has(k)) {
          seenKeys.add(k);
          const rawDays = Number(s.targetDaysPerWeek);
          const fallbackDays = getDefaultTargetDaysPerWeek(k);
          const targetDaysPerWeek =
            Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7
              ? Math.round(rawDays)
              : k === "physical.gym" && Number.isFinite(Number(payload.rules?.minActiveDaysPerWeek))
                ? Math.min(7, Math.max(1, Math.round(Number(payload.rules.minActiveDaysPerWeek))))
                : fallbackDays;
          rawSignals.push({
            key: k,
            weight: Number(s.weight) > 0 ? Number(s.weight) : 25,
            direction: s.direction === "lower_better" ? "lower_better" : "higher_better",
            targetDaysPerWeek,
            targetValue: Number.isFinite(Number(s.targetValue)) && s.targetValue !== null ? Number(s.targetValue) : null,
            unit: typeof s.unit === "string" && s.unit.trim() ? s.unit.trim() : null,
          });
        }
      }
    }
  }

  if (Array.isArray(payload.newSignals) && payload.newSignals.length > 0) {
    for (const ns of payload.newSignals) {
      if (!ns?.label && !ns?.key) continue;
      const key = ns.key
        ? String(ns.key).trim()
        : normalizeCustomSignalKey(String(ns.label));
      await upsertCatalogDocWithOutbox({
        userId,
        model: LifeSignal,
        filter: { userId, key },
        aggregateType: "life_signal",
        eventType: "domain.catalog.updated",
        domain: "signals",
        updateFields: {
          label: ns.label || key.replace(/^custom\./, "").replace(/_/g, " "),
          inputType: ns.inputType || "boolean",
          categoryKey: ns.categoryKey || "habits",
          enabled: true,
        },
        createFields: { userId, key },
        createIfMissing: true,
        options: { source: "kernel.create_goal.signal" },
      }).catch(() => {});
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        const rawDays = Number(ns.targetDaysPerWeek);
        rawSignals.push({
          key,
          weight: Number(ns.weight) > 0 ? Number(ns.weight) : 25,
          direction: ns.direction === "lower_better" ? "lower_better" : "higher_better",
          targetDaysPerWeek: Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7 ? Math.round(rawDays) : 7,
          targetValue: null,
          unit: null,
        });
      }
    }
  }

  const formattedSignals = normalizeSignalWeights(rawSignals);

  // Build dated milestones (for finite deliverables)
  const rawMilestones: any[] = Array.isArray(payload.milestones) ? payload.milestones : [];
  const preparedMilestones = rawMilestones.map((m, idx) => ({
    milestoneId: m.milestoneId || `ms_${crypto.randomUUID().slice(0, 8)}`,
    title: String(m.title || `Milestone ${idx + 1}`).trim(),
    description: m.description ? String(m.description).trim() : undefined,
    targetDate: m.targetDate ? new Date(m.targetDate) : undefined,
    targetTime: typeof m.targetTime === "string" && m.targetTime.trim() ? m.targetTime.trim() : undefined,
    completed: Boolean(m.completed),
    completedAt: m.completed ? new Date() : undefined,
    linkedTaskId: m.linkedTaskId || undefined,
    linkedTaskIds: Array.isArray(m.linkedTaskIds) ? m.linkedTaskIds : [],
    order: typeof m.order === "number" ? m.order : idx,
    _tasksToCreate: Array.isArray(m.tasks) ? m.tasks : [],
  }));

  const persistedMilestones = preparedMilestones.map(({ _tasksToCreate, ...rest }) => rest);

  let goal: any;
  const goalId = new mongoose.Types.ObjectId();
  const clientMutationId = `mut_goal_create_${goalId}_${Date.now()}`;
  const diffHash = `diff_goal_create_${goalId}_1`;

  const targetCompletionDate = payload.targetCompletionDate || payload.targetDate
    ? new Date(payload.targetCompletionDate || payload.targetDate)
    : undefined;

  const domainUpdates: Record<string, any> = {
    title: String(payload.title || "").trim(),
    description: payload.description ? String(payload.description).trim() : undefined,
    nature,
    type: payload.type && ["identity", "performance", "maintenance"].includes(payload.type) ? payload.type : "performance",
    horizon: payload.horizon && ["1 Month", "3 Months", "6 Months", "1 Year", "Custom"].includes(payload.horizon)
      ? payload.horizon
      : "3 Months",
    definitionOfDone: payload.definitionOfDone ? String(payload.definitionOfDone).trim() : undefined,
    targetCompletionDate: targetCompletionDate && Number.isFinite(targetCompletionDate.getTime()) ? targetCompletionDate : undefined,
    milestones: persistedMilestones,
    deliverableProgressPercent: 0,
    cadence: payload.cadence && ["daily", "weekly", "flexible"].includes(payload.cadence) ? payload.cadence : "daily",
    status: payload.status || "active",
    signals: formattedSignals,
    rules: payload.rules || { minActiveDaysPerWeek: payload.cadence === "weekly" ? 1 : 4, graceDaysPerWeek: 2 },
    userId: userId.toString(),
  };

  const eventDraft: OutboxEventDraft = {
    userId: String(userId),
    category: "DOMAIN_EVENT",
    type: "domain.goal.created",
    aggregateId: String(goalId),
    aggregateType: "goal",
    aggregateVersion: 1,
    source: "kernel.goal.create",
    payload: {
      goalId: String(goalId),
      userId: String(userId),
      title: domainUpdates.title,
      nature,
      targetDate: domainUpdates.targetCompletionDate,
      invalidationTags: ["goals", "tasks", "timeline", "surface"],
    },
    occurredAt: new Date(),
  };

  try {
    await outboxService.persistWithStandaloneFencing({
      userId: String(userId),
      aggregateModel: goalModel,
      aggregateId: String(goalId),
      clientMutationId,
      diffHash,
      expectedVersion: 0,
      fencingEpoch: 0,
      domainUpdates,
      eventDrafts: [eventDraft],
      isCreation: true,
    });
    goal = await goalModel.findById(goalId);
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new Error(`DUPLICATE_DETECTED: An active goal "${payload.title}" already exists.`);
    }
    throw err;
  }

  // Q1 Option A: Materialize all milestone tasks upfront with their target due dates & times
  const createdTaskIds: string[] = [];
  if (nature === "finite_deliverable" && goal && goalModel === Goal && mongoose.connection?.readyState === 1) {
    const todayStr = new Date().toISOString().slice(0, 10);
    let milestonesChanged = false;
    const nextMilestones = (goal.milestones || []).map((m: any) => ({
      ...(m.toObject ? m.toObject() : m),
    }));

    for (let i = 0; i < preparedMilestones.length; i++) {
      const src = preparedMilestones[i];
      if (!src._tasksToCreate || src._tasksToCreate.length === 0) continue;
      const msDueStr = src.targetDate && Number.isFinite(src.targetDate.getTime())
        ? src.targetDate.toISOString().slice(0, 10)
        : todayStr;
      const msTaskIds: string[] = [...(nextMilestones[i]?.linkedTaskIds || [])];

      for (const t of src._tasksToCreate) {
        if (!t?.title) continue;
        const taskDoc = await Task.create({
          userId: String(userId),
          title: String(t.title).trim(),
          description: t.description ? String(t.description).trim() : "",
          dueDate: typeof t.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : msDueStr,
          dueTime: typeof t.dueTime === "string" && t.dueTime.trim() ? t.dueTime.trim() : null,
          priority: ["low", "medium", "high"].includes(t.priority) ? t.priority : "medium",
          status: "pending",
          goalId,
          milestoneId: src.milestoneId,
          metadata: {
            estimatedDuration: Number(t.estimatedMinutes || t.estimatedDuration) || null,
          },
        });
        const tid = String(taskDoc._id);
        msTaskIds.push(tid);
        createdTaskIds.push(tid);
      }
      if (nextMilestones[i]) {
        nextMilestones[i].linkedTaskIds = msTaskIds;
        if (!nextMilestones[i].linkedTaskId && msTaskIds[0]) {
          nextMilestones[i].linkedTaskId = msTaskIds[0];
        }
        milestonesChanged = true;
      }
    }

    if (milestonesChanged) {
      await goalModel.updateOne({ _id: goalId }, { $set: { milestones: nextMilestones } });
      goal = await goalModel.findById(goalId);
    }

    // Initialize clean GoalStats projection immediately
    try {
      await GoalStatsModel.findOneAndUpdate(
        { goalId: String(goalId) },
        {
          $setOnInsert: {
            goalId: String(goalId),
            userId: String(userId),
            nature,
            currentScore: 0,
            deliverableProgressPercent: 0,
            completedMilestonesCount: persistedMilestones.filter((m) => m.completed).length,
            totalMilestonesCount: persistedMilestones.length,
            completedTasksCount: 0,
            totalTasksCount: createdTaskIds.length,
            pressureScore: 15,
            normalizedPressure: 0.15,
            pressureStatus: "BALANCED",
            state: "on_track",
            status: "active",
            projectionRevision: 0,
          },
        },
        { upsert: true }
      );
    } catch {
      // Non-fatal
    }
  }

  try {
    if (goalModel === Goal) {
      await evaluateGoal(goal);
    }
  } catch (evalErr) {
    console.warn("[handleCreateGoal] evaluateGoal non-blocking error:", evalErr);
  }

  return {
    type: "create_goal",
    success: true,
    goalId: goal._id.toString(),
    title: goal.title,
    nature,
    createdTaskCount: createdTaskIds.length,
    goal,
    targetEntity: {
      entityId: goal._id.toString(),
      displayName: goal.title,
      entityType: "goal" as const,
      domain: "productivity" as const,
      status: goal.status,
    },
    data: {
      goalId: goal._id.toString(),
      title: goal.title,
      nature,
      createdTaskCount: createdTaskIds.length,
      goal,
    },
  };
}
