import mongoose from "mongoose";
import { ActionProposal } from "../contracts/ActionProposalContracts";
import { IKernelActionAdapter, CompensationResult, ActionAdapterRegistry } from "./ActionAdapters";
import { handleCreateTask } from "./adapters/handleCreateTask";
import { handleCompleteTask } from "./adapters/handleCompleteTask";
import { handleDeleteTask } from "./adapters/handleDeleteTask";
import { handleUpdateTask } from "./adapters/handleUpdateTask";
import { handleLogMeal } from "./adapters/handleLogMeal";
import { handleLogWorkout } from "./adapters/handleLogWorkout";
import { handleLogActivity } from "./adapters/handleLogActivity";
import { handleCreateGoal } from "./adapters/handleCreateGoal";
import { handleDeleteGoal } from "./adapters/handleDeleteGoal";
import { handleRecordMentalState } from "./adapters/handleRecordMentalState";
import { IncidentService } from "../../incidents/IncidentService";
import { ContextModeService } from "../../context/ContextModeService";
import { requireKernelBinding } from "../../persistence/KernelAppBindings";

function isDbConnected(): boolean {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function assertDatabaseConnected(actionType: string): void {
  if (!isDbConnected()) {
    if (process.env.LIFEOS_ALLOW_TEST_MOCKS === "true") {
      return;
    }
    throw new Error(`[KERNEL_DATABASE_DISCONNECTED]: Cannot execute action '${actionType}' because MongoDB is disconnected.`);
  }
}

/**
 * Task Creation Adapter
 */
export class CreateTaskAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, userId: string): Promise<{ valid: boolean; reason?: string }> {
    const { validateAndNormalizeTaskCreate } = await import("../../validation/TaskSchemaValidator");
    const schemaCheck = validateAndNormalizeTaskCreate(proposal.payload || {}, {
      timezone: proposal.payload?.timezone,
      referenceTimeMs: proposal.payload?.referenceTimeMs,
      explicitPriorityProvided: Boolean(proposal.payload?.explicitPriorityProvided || proposal.payload?.priority),
    });
    if (!schemaCheck.valid) {
      return { valid: false, reason: schemaCheck.errors.join(" ") };
    }

    // Enforce Domain Duplicate Conflict Policy (Invariant S-4 / Phase 4)
    if (!proposal.payload?.allowDuplicate && isDbConnected()) {
      const { Task } = await import("../../server/db/models/Task");
      const today = proposal.payload?.dueDate || new Date().toISOString().split("T")[0];
      const trimmedTitle = proposal.payload.title.trim();
      const escaped = trimmedTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const existing = await Task.findOne({
        userId: { $in: [userId, userObjId] },
        title: { $regex: new RegExp(`^${escaped}$`, "i") },
        status: "pending",
        dueDate: today,
      }).lean();

      if (existing) {
        return {
          valid: false,
          reason: `CONFLICT_REQUIRES_CLARIFICATION: You already have a pending task "${(existing as any).title}" scheduled for today. Did you want to update that one or schedule another?`,
        };
      }
    }

    // Enforce incident constraints: if task references a goal suspended by an active incident
    if (proposal.payload?.goalId) {
      const constraints = await IncidentService.getInstance().getEffectiveOperationalConstraints(userId);
      if (constraints.suspendedGoalIds?.includes(proposal.payload.goalId)) {
        return {
          valid: false,
          reason: `[INCIDENT_CONSTRAINT_VIOLATION]: Goal '${proposal.payload.goalId}' is suspended under active incident(s) [${constraints.activeIncidentIds.join(", ")}].`,
        };
      }
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("create_task");
    if (isDbConnected()) {
      return await handleCreateTask(proposal.payload, userId);
    }
    return {
      success: true,
      taskId: proposal.payload.taskId || `task_mock_${Date.now()}`,
      title: proposal.payload.title,
      status: "pending",
      dueDate: proposal.payload.dueDate || new Date().toISOString().split("T")[0],
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    const taskId = previousResult?.taskId || previousResult?.task?._id || proposal.payload?.taskId;
    if (!taskId) {
      return { compensated: false, error: "No taskId available for rollback deletion" };
    }

    if (isDbConnected()) {
      try {
        await handleDeleteTask({ taskId }, userId);
        return { compensated: true, reversalDetails: `Deleted created task ${taskId}` };
      } catch (err: any) {
        return { compensated: false, error: err.message };
      }
    }
    return { compensated: true, reversalDetails: `Mock deleted task ${taskId}` };
  }
}

/**
 * Task Completion Adapter
 */
export class CompleteTaskAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.taskId && !proposal.payload?.title && !proposal.targetEntityId) {
      return { valid: false, reason: "taskId or title is required to complete a task" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("complete_task");
    const rawId = proposal.payload?.taskId || proposal.targetEntityId || "task_mock_1";
    const taskId = String(rawId).startsWith("task_occ_")
      ? String(rawId).replace("task_occ_", "")
      : String(rawId).startsWith("occ_")
        ? String(rawId).replace("occ_", "")
        : String(rawId);

    if (isDbConnected()) {
      const chronicleCollection = mongoose.connection.collection("executionchronicles");
      const occCollection = mongoose.connection.collection("temporaloccurrences");
      const taskCollection = mongoose.connection.collection("tasks");
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;

      const taskQuery: any = { userId: { $in: [userId, userObjId] } };
      if (mongoose.isValidObjectId(taskId)) {
        taskQuery._id = new mongoose.Types.ObjectId(taskId);
      } else {
        taskQuery._id = taskId;
      }
      const existingTask = await taskCollection.findOne(taskQuery);

      await chronicleCollection.updateMany(
        { userId: { $in: [userId, userObjId] }, $or: [{ endedAtMs: 0 }, { isPaused: true }] },
        { $set: { endedAtMs: Date.now(), isPaused: false } }
      );

      await occCollection.updateMany(
        {
          userId: { $in: [userId, userObjId] },
          $or: [
            { occurrenceId: rawId },
            { occurrenceId: `task_occ_${taskId}` },
            { "linkedEntity.entityId": taskId },
          ],
        },
        { $set: { status: "COMPLETED", updatedAt: new Date() } }
      );

      if (!existingTask) {
        return {
          success: true,
          entityId: rawId,
          status: "COMPLETED",
          qualifiesForEnergyFeedback: false,
        };
      }

      const result = await handleCompleteTask({ ...proposal.payload, taskId }, userId);
      const { TASK_LEARNING_CONSTANTS } = await import("../../pipeline/PipelineConstants");
      const energyCost = Number(existingTask.metadata?.energyCost ?? 3);
      const durationMinutes = Number(existingTask.metadata?.estimatedDuration ?? 30);
      const qualifiesBase =
        energyCost >= TASK_LEARNING_CONSTANTS.FEEDBACK_MIN_ENERGY_COST ||
        durationMinutes >= TASK_LEARNING_CONSTANTS.FEEDBACK_MIN_DURATION_MINUTES;

      let qualifiesForEnergyFeedback = false;
      if (qualifiesBase) {
        const cooldownCutoff = new Date(
          Date.now() - TASK_LEARNING_CONSTANTS.FEEDBACK_COOLDOWN_MINUTES * 60_000
        );
        const startOfDayCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [recentCooldownHit, dailyFeedbackCount] = await Promise.all([
          taskCollection.findOne({
            userId: { $in: [userId, userObjId] },
            "metadata.actualEnergyCost": { $exists: true },
            updatedAt: { $gte: cooldownCutoff },
          }),
          taskCollection.countDocuments({
            userId: { $in: [userId, userObjId] },
            "metadata.actualEnergyCost": { $exists: true },
            updatedAt: { $gte: startOfDayCutoff },
          }),
        ]);
        qualifiesForEnergyFeedback =
          !recentCooldownHit &&
          dailyFeedbackCount < TASK_LEARNING_CONSTANTS.FEEDBACK_MAX_DAILY_PROMPTS;
      }

      return {
        ...result,
        qualifiesForEnergyFeedback,
        taskTitle: existingTask.title,
      };
    }
    return {
      success: true,
      taskId,
      status: "completed",
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    const rawId = previousResult?.taskId || proposal.payload?.taskId || proposal.targetEntityId;
    const taskId = String(rawId).startsWith("task_occ_")
      ? String(rawId).replace("task_occ_", "")
      : String(rawId).startsWith("occ_")
        ? String(rawId).replace("occ_", "")
        : String(rawId);

    if (!taskId) {
      return { compensated: false, error: "No taskId available to revert completion" };
    }

    if (isDbConnected()) {
      try {
        await handleUpdateTask({ taskId, status: "pending" }, userId);
        return { compensated: true, reversalDetails: `Reverted task ${taskId} to pending` };
      } catch (err: any) {
        return { compensated: false, error: err.message };
      }
    }
    return { compensated: true, reversalDetails: `Mock reverted task ${taskId} to pending` };
  }
}

/**
 * Surface Action Ingress: Start Execution Adapter
 */
export class StartExecutionAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.occurrenceId && !proposal.payload?.taskId && !proposal.targetEntityId) {
      return { valid: false, reason: "occurrenceId or taskId is required to start execution" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("start_execution");
    const rawEntityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    const taskId = String(rawEntityId).startsWith("task_occ_")
      ? String(rawEntityId).replace("task_occ_", "")
      : String(rawEntityId).startsWith("occ_")
        ? String(rawEntityId).replace("occ_", "")
        : String(rawEntityId);

    const serverNow = Date.now();
    const rawStartedAtMs =
      typeof proposal.payload?.startedAtMs === "number" && Number.isFinite(proposal.payload.startedAtMs)
        ? proposal.payload.startedAtMs
        : serverNow;
    const startedAtMs = Math.min(rawStartedAtMs, serverNow);
    let plannedDurationMinutes = proposal.payload?.plannedDurationMinutes || 30;
    let taskTitle = proposal.payload?.title || "Focus Execution";

    if (isDbConnected()) {
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const taskCollection = mongoose.connection.collection("tasks");
      const taskQuery: any = { userId: { $in: [userId, userObjId] } };
      if (mongoose.isValidObjectId(taskId)) {
        taskQuery._id = new mongoose.Types.ObjectId(taskId);
      } else {
        taskQuery._id = taskId;
      }

      const task = await taskCollection.findOne(taskQuery);
      if (task) {
        taskTitle = task.title || taskTitle;
        if (task.metadata?.estimatedDuration) {
          plannedDurationMinutes = task.metadata.estimatedDuration;
        }
        if (task.status !== "in_progress") {
          await taskCollection.updateOne(
            { _id: task._id, userId: { $in: [userId, userObjId] } },
            { $set: { status: "in_progress", updatedAt: new Date() } }
          );
        }
      }

      // 1. Update temporal occurrences to IN_PROGRESS
      const occCollection = mongoose.connection.collection("temporaloccurrences");
      await occCollection.updateMany(
        {
          userId: { $in: [userId, userObjId] },
          $or: [
            { occurrenceId: rawEntityId },
            { occurrenceId: `task_occ_${taskId}` },
            { "linkedEntity.entityId": taskId },
          ],
        },
        {
          $set: {
            status: "IN_PROGRESS",
            updatedAt: new Date(),
          },
        }
      );

      // 2. Close any lingering open chronicles
      const chronicleCollection = mongoose.connection.collection("executionchronicles");
      await chronicleCollection.updateMany(
        { userId: { $in: [userId, userObjId] }, endedAtMs: 0 },
        { $set: { endedAtMs: serverNow } }
      );

      // 3. Insert active open chronicle (endedAtMs: 0)
      const chronicleId = `chron_${serverNow}_${Math.random().toString(36).slice(2, 7)}`;
      await chronicleCollection.insertOne({
        chronicleId,
        userId: String(userId),
        occurrenceId: String(rawEntityId),
        entityType: "task",
        entityId: taskId,
        title: taskTitle,
        startedAtMs,
        endedAtMs: 0,
        isPaused: false,
        durationMinutes: plannedDurationMinutes,
        interruptionsCount: 0,
        completedWorkUnits: [],
        source: proposal.payload?.source || "web_manual",
        createdAt: new Date(serverNow),
      });
    }

    return {
      success: true,
      entityId: taskId,
      status: "IN_PROGRESS",
      startedAtMs,
      plannedDurationMinutes,
      title: taskTitle,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, userId: string): Promise<CompensationResult> {
    const rawEntityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    const taskId = String(rawEntityId).startsWith("task_occ_")
      ? String(rawEntityId).replace("task_occ_", "")
      : String(rawEntityId).startsWith("occ_")
        ? String(rawEntityId).replace("occ_", "")
        : String(rawEntityId);

    if (isDbConnected()) {
      try {
        const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
        const chronicleCollection = mongoose.connection.collection("executionchronicles");
        await chronicleCollection.updateMany(
          { userId: { $in: [userId, userObjId] }, endedAtMs: 0 },
          { $set: { endedAtMs: Date.now() } }
        );

        const occCollection = mongoose.connection.collection("temporaloccurrences");
        await occCollection.updateMany(
          {
            userId: { $in: [userId, userObjId] },
            $or: [
              { occurrenceId: rawEntityId },
              { occurrenceId: `task_occ_${taskId}` },
              { "linkedEntity.entityId": taskId },
            ],
          },
          { $set: { status: "SCHEDULED", updatedAt: new Date() } }
        );
      } catch (_) { }
    }

    return {
      compensated: true,
      reversalDetails: `Reverted execution block ${rawEntityId} to SCHEDULED`,
    };
  }
}

/**
 * Surface Action Ingress: Pause Execution Adapter
 */
export class PauseExecutionAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.occurrenceId && !proposal.payload?.taskId && !proposal.targetEntityId) {
      return { valid: false, reason: "occurrenceId or taskId is required to pause execution" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("pause_execution");
    const rawEntityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    const taskId = String(rawEntityId).startsWith("task_occ_")
      ? String(rawEntityId).replace("task_occ_", "")
      : String(rawEntityId).startsWith("occ_")
        ? String(rawEntityId).replace("occ_", "")
        : String(rawEntityId);

    const serverNow = Date.now();
    const rawPaused =
      typeof proposal.payload?.pausedAtMs === "number" && Number.isFinite(proposal.payload.pausedAtMs)
        ? proposal.payload.pausedAtMs
        : serverNow;
    const pausedAtMs = Math.min(rawPaused, serverNow);

    if (isDbConnected()) {
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const chronicleCollection = mongoose.connection.collection("executionchronicles");
      await chronicleCollection.updateMany(
        { userId: { $in: [userId, userObjId] }, endedAtMs: 0 },
        { $set: { endedAtMs: pausedAtMs, isPaused: true, pausedAtMs } }
      );

      const occCollection = mongoose.connection.collection("temporaloccurrences");
      await occCollection.updateMany(
        {
          userId: { $in: [userId, userObjId] },
          $or: [
            { occurrenceId: rawEntityId },
            { occurrenceId: `task_occ_${taskId}` },
            { "linkedEntity.entityId": taskId },
          ],
        },
        { $set: { status: "PAUSED", updatedAt: new Date() } }
      );
    }

    return {
      success: true,
      entityId: taskId,
      status: "PAUSED",
      pausedAtMs,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    const rawEntityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    return {
      compensated: false,
      error: `COMPENSATION_UNAVAILABLE: Automatic resume rollback is not implemented for pause_execution (${rawEntityId}).`,
    };
  }
}

/**
 * Surface Action Ingress: Defer Execution Adapter
 */
export class DeferExecutionAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.occurrenceId && !proposal.payload?.taskId && !proposal.targetEntityId) {
      return { valid: false, reason: "occurrenceId or taskId is required to defer execution" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("defer_execution");
    const rawEntityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    const deferMinutes = Number(proposal.payload?.deferMinutes) || 15;
    const mode = proposal.payload?.mode as "extend" | "defer" | undefined;
    const taskId = String(rawEntityId).startsWith("task_occ_")
      ? String(rawEntityId).replace("task_occ_", "")
      : String(rawEntityId).startsWith("occ_")
        ? String(rawEntityId).replace("occ_", "")
        : String(rawEntityId);

    if (isDbConnected()) {
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const chronicleCollection = mongoose.connection.collection("executionchronicles");
      const occCollection = mongoose.connection.collection("temporaloccurrences");
      const serverNow = Date.now();

      // If currently active, extend active chronicle duration when mode !== "defer"
      const openChronicle = await chronicleCollection.findOne({
        userId: { $in: [userId, userObjId] },
        endedAtMs: 0,
        $or: [{ occurrenceId: String(rawEntityId) }, { entityId: taskId }],
      });

      if (openChronicle && mode !== "defer") {
        const nextDur = (Number(openChronicle.durationMinutes) || 30) + deferMinutes;
        await chronicleCollection.updateOne(
          { _id: openChronicle._id },
          { $set: { durationMinutes: nextDur } }
        );
        await occCollection.updateMany(
          {
            userId: { $in: [userId, userObjId] },
            $or: [
              { occurrenceId: String(rawEntityId) },
              { occurrenceId: `task_occ_${taskId}` },
              { "linkedEntity.entityId": taskId },
            ],
          },
          { $inc: { "plannedInterval.durationMinutes": deferMinutes }, $set: { updatedAt: new Date() } }
        );
        return {
          success: true,
          entityId: rawEntityId,
          status: "EXTENDED",
          deferMinutes,
        };
      }

      if (openChronicle && mode === "defer") {
        await chronicleCollection.updateOne(
          { _id: openChronicle._id },
          { $set: { endedAtMs: serverNow, isPaused: false } }
        );
      }

      const userDoc = await mongoose.connection.collection("users").findOne(
        { _id: userObjId as any },
        { projection: { settings: 1 } }
      );
      const userTimezone = String(userDoc?.settings?.timezone || "UTC");

      const taskCollection = mongoose.connection.collection("tasks");
      const taskQuery: any = { userId: { $in: [userId, userObjId] } };
      if (mongoose.isValidObjectId(taskId)) {
        taskQuery._id = new mongoose.Types.ObjectId(taskId);
      } else {
        taskQuery._id = taskId;
      }
      const task = await taskCollection.findOne(taskQuery);
      if (task) {
        const newStartMs = serverNow + deferMinutes * 60 * 1000;
        const newStartDate = new Date(newStartMs);
        let newDueDate = newStartDate.toISOString().slice(0, 10);
        let newDueTime = newStartDate.toISOString().slice(11, 16);
        try {
          newDueDate = new Intl.DateTimeFormat("en-CA", {
            timeZone: userTimezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(newStartDate);
          newDueTime = new Intl.DateTimeFormat("en-GB", {
            timeZone: userTimezone,
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
          }).format(newStartDate);
        } catch { }

        try {
          const { updateTask } = requireKernelBinding("taskEngine");
          await updateTask(userId, String(task._id), {
            dueDate: newDueDate,
            dueTime: newDueTime,
            reminders: [newStartDate.toISOString()],
          });
          await taskCollection.updateOne(
            { _id: task._id, userId: { $in: [userId, userObjId] } },
            { $set: { status: "pending", updatedAt: new Date(serverNow) } }
          );
        } catch {
          await taskCollection.updateOne(
            { _id: task._id, userId: { $in: [userId, userObjId] } },
            {
              $set: {
                status: "pending",
                dueDate: newDueDate,
                dueTime: newDueTime,
                reminders: [newStartDate.toISOString()],
                updatedAt: new Date(serverNow),
              },
            }
          );
        }
      }

      try {
        const { TemporalOccurrence } = await import("../../server/db/models/TemporalOccurrence");
        const { OutboxStorageService } = await import("../../events/persistence/OutboxStorageService");
        const outboxService = OutboxStorageService.getInstance();
        const occ = await TemporalOccurrence.findOne({
          userId: String(userId),
          $or: [
            { occurrenceId: String(rawEntityId) },
            { occurrenceId: `task_occ_${taskId}` },
            { "linkedEntity.entityId": taskId },
          ],
        });
        if (occ) {
          const currentStart = occ.plannedInterval?.startIsoUtc
            ? new Date(occ.plannedInterval.startIsoUtc).getTime()
            : serverNow;
          const durationMinutes = occ.plannedInterval?.durationMinutes || 15;
          const newStartMs = Math.max(serverNow, currentStart) + deferMinutes * 60 * 1000;
          const newEndMs = newStartMs + durationMinutes * 60 * 1000;
          const occTz = occ.plannedInterval?.timezone || "UTC";
          const toMinuteInTz = (ms: number, tz: string, fallback: number) => {
            try {
              const parts = new Intl.DateTimeFormat("en-GB", {
                timeZone: tz,
                hour12: false,
                hour: "2-digit",
                minute: "2-digit",
              }).formatToParts(new Date(ms));
              const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
              const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
              return hh * 60 + mm;
            } catch {
              return fallback;
            }
          };
          const newStartMinute = toMinuteInTz(
            newStartMs,
            occTz,
            ((occ.plannedInterval?.startMinute || 0) + deferMinutes) % 1440
          );
          const newEndMinute = toMinuteInTz(
            newEndMs,
            occTz,
            ((occ.plannedInterval?.endMinute || 0) + deferMinutes) % 1440
          );
          const currentVersion = typeof occ.version === "number" ? occ.version : 1;
          const currentEpoch = typeof occ.mutationEpoch === "number" ? occ.mutationEpoch : 0;
          const nextVersion = currentVersion + 1;
          const clientMutationId = proposal.id ? `mut_defer_${proposal.id}` : `mut_defer_${occ._id}_${serverNow}`;
          const diffHash = `diff_defer_${occ._id}_${nextVersion}`;

          const domainUpdates = {
            status: "SCHEDULED",
            "plannedInterval.startIsoUtc": new Date(newStartMs).toISOString(),
            "plannedInterval.endIsoUtc": new Date(newEndMs).toISOString(),
            "plannedInterval.startMinute": newStartMinute,
            "plannedInterval.endMinute": newEndMinute,
          };

          const eventDraft = {
            userId: String(userId),
            category: "DOMAIN_EVENT" as const,
            type: "domain.temporal.rescheduled",
            aggregateId: String(occ._id),
            aggregateType: "occurrence" as any,
            aggregateVersion: nextVersion,
            source: "kernel.adapters.defer_execution",
            payload: {
              occurrenceId: occ.occurrenceId,
              userId,
              reason: "deferred_by_user",
              deferMinutes,
              newStartIsoUtc: new Date(newStartMs).toISOString(),
            },
            occurredAt: new Date(serverNow),
          };

          await outboxService.persistWithStandaloneFencing({
            userId: String(userId),
            aggregateModel: TemporalOccurrence,
            aggregateId: String(occ._id),
            clientMutationId,
            diffHash,
            expectedVersion: currentVersion,
            fencingEpoch: currentEpoch,
            domainUpdates,
            eventDrafts: [eventDraft],
          });
        }
      } catch (occErr) {
        if (!task) throw occErr;
      }
    }

    return {
      success: true,
      entityId: rawEntityId,
      status: "DEFERRED",
      deferMinutes,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    const entityId = proposal.payload?.occurrenceId || proposal.payload?.taskId || proposal.targetEntityId;
    return {
      compensated: false,
      error: `COMPENSATION_UNAVAILABLE: Automatic deferral rollback requires prior interval snapshot for ${entityId}.`,
    };
  }
}


/**
 * Task Update Adapter
 */
export class UpdateTaskAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.taskId && !proposal.targetEntityId) {
      return { valid: false, reason: "taskId is required to update a task" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("update_task");
    const payload = {
      ...proposal.payload,
      taskId: proposal.payload?.taskId || proposal.targetEntityId,
    };
    if (isDbConnected()) {
      return await handleUpdateTask(payload, userId);
    }
    return {
      success: true,
      taskId: payload.taskId,
      updatedFields: payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `COMPENSATION_UNAVAILABLE: Automatic rollback requires prior task snapshot for ${proposal.payload?.taskId || proposal.targetEntityId}.`,
    };
  }
}

/**
 * Task Deletion Adapter
 */
export class DeleteTaskAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.taskId && !proposal.targetEntityId) {
      return { valid: false, reason: "taskId is required to delete a task" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("delete_task");
    const payload = {
      ...proposal.payload,
      taskId: proposal.payload?.taskId || proposal.targetEntityId,
    };
    if (isDbConnected()) {
      return await handleDeleteTask(payload, userId);
    }
    return {
      success: true,
      taskId: payload.taskId,
      deleted: true,
    };
  }

  async compensate(_proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: "Irreversible domain mutation without soft-delete snapshot",
    };
  }
}

/**
 * Meal Logging Adapter
 */
export class LogMealAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    const hasMeal = proposal.payload?.mealName || proposal.payload?.description || proposal.payload?.items || proposal.payload?.meal;
    const hasHydration = proposal.payload?.type === "hydration" || proposal.payload?.amount !== undefined;
    if (!hasMeal && !hasHydration) {
      return { valid: false, reason: "meal description or items required" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("log_meal");
    if (isDbConnected()) {
      const payload = {
        ...proposal.payload,
        description: proposal.payload?.description || proposal.payload?.mealName || proposal.payload?.meal || (proposal.payload?.type === "hydration" ? `${proposal.payload.amount} ${proposal.payload.unit} water` : "Meal"),
      };
      return await handleLogMeal(payload, userId);
    }
    return {
      success: true,
      mealId: `meal_mock_${Date.now()}`,
      ...proposal.payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `APPEND_ONLY: Meal log ${proposal.id} is append-only telemetry and cannot be automatically reverted.`,
    };
  }
}

/**
 * Workout Logging Adapter
 */
export class LogWorkoutAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.workoutType && !proposal.payload?.name && !proposal.payload?.exercises && !proposal.payload?.activity) {
      return { valid: false, reason: "workout type or exercises required" };
    }
    // Enforce incident constraints: reject workout logging if workouts are suppressed by active incident(s)
    const constraints = await IncidentService.getInstance().getEffectiveOperationalConstraints(userId);
    if (constraints.suppressWorkouts) {
      return {
        valid: false,
        reason: `[INCIDENT_CONSTRAINT_VIOLATION]: Workouts are currently suppressed due to active incident(s) [${constraints.activeIncidentIds.join(", ")}].`,
      };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("log_workout");
    if (isDbConnected()) {
      return await handleLogWorkout(proposal.payload, userId);
    }
    return {
      success: true,
      workoutId: `workout_mock_${Date.now()}`,
      ...proposal.payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `APPEND_ONLY: Workout log ${proposal.id} is append-only telemetry and cannot be automatically reverted.`,
    };
  }
}

/**
 * Activity Logging Adapter (Wellness)
 */
export class LogActivityAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.activityType && !proposal.payload?.notes) {
      return { valid: false, reason: "activityType or notes required" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("log_activity");
    if (isDbConnected()) {
      return await handleLogActivity(proposal.payload, userId);
    }
    return {
      success: true,
      activityId: `act_mock_${Date.now()}`,
      ...proposal.payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `APPEND_ONLY: Activity log ${proposal.id} is append-only telemetry and cannot be automatically reverted.`,
    };
  }
}

/**
 * Goal Creation Adapter
 */
export class CreateGoalAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload) {
      proposal.payload = {};
    }
    if (!proposal.payload.title) {
      proposal.payload.title = proposal.payload.name || proposal.payload.habit || proposal.payload.goalTitle || proposal.payload.goal || proposal.payload.description || (proposal as any).title;
    }
    if (!proposal.payload.title || proposal.payload.title === "propose_goal" || proposal.payload.title === "create_goal") {
      return { valid: false, reason: "Goal title required" };
    }
    if (isDbConnected()) {
      const { Goal } = await import("../../server/db/models/Goal");
      const userStr = userId.toString();
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const trimmedTitle = proposal.payload.title.trim();
      const escaped = trimmedTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const existing = await Goal.findOne({
        userId: { $in: [userStr, userObjId] },
        title: { $regex: new RegExp(`^${escaped}$`, "i") },
        status: { $in: ["active", "proposed"] },
      }).lean();

      if (existing) {
        return {
          valid: false,
          reason: `DUPLICATE_DETECTED: An active goal "${(existing as any).title}" already exists.`,
        };
      }
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("create_goal");
    const payload = {
      ...proposal.payload,
      status: proposal.actionType === "propose_goal" ? "proposed" : (proposal.payload?.status || "active"),
    };
    if (isDbConnected()) {
      return await handleCreateGoal(payload, userId);
    }
    return {
      success: true,
      goalId: `goal_mock_${Date.now()}`,
      title: proposal.payload.title,
      targetEntity: {
        entityId: `goal_mock_${Date.now()}`,
        displayName: proposal.payload.title,
        entityType: "goal" as const,
        domain: "productivity" as const,
        status: payload.status,
      },
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    const goalId = previousResult?.goalId || previousResult?.data?.goalId || previousResult?.targetEntity?.entityId || previousResult?.goal?._id;
    if (goalId && isDbConnected()) {
      await handleDeleteGoal({ goalId }, userId);
    }
    return {
      compensated: true,
      reversalDetails: `Compensated goal ${goalId || proposal.id}`,
    };
  }
}

/**
 * Goal Deletion Adapter
 */
export class DeleteGoalAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.goalId && !proposal.targetEntityId) {
      return { valid: false, reason: "goalId is required to delete a goal" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("delete_goal");
    const payload = {
      ...proposal.payload,
      goalId: proposal.payload?.goalId || proposal.targetEntityId,
    };
    if (isDbConnected()) {
      return await handleDeleteGoal(payload, userId);
    }
    return {
      success: true,
      goalId: payload.goalId,
      deleted: true,
    };
  }

  async compensate(_proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: "Irreversible domain mutation without soft-delete snapshot",
    };
  }
}

/**
 * Goal Proposal Adapter (Creates a pending GoalProposal draft for multi-turn co-design)
 */
export class ProposeGoalAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const title = proposal.payload?.title || proposal.payload?.name;
    if (!title || typeof title !== "string" || !title.trim()) {
      return { valid: false, reason: "Goal title is required to draft a proposal" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("propose_goal");
    const { GoalProposal } = await import("../../server/db/models/GoalProposal");
    const {
      getDefaultTargetDaysPerWeek,
      normalizeSignalWeights,
      resolveCanonicalSignalKey,
    } = await import("../../signals/SignalCatalog");

    const p = proposal.payload || {};
    const nature =
      p.nature === "finite_deliverable" || (Array.isArray(p.milestones) && p.milestones.length > 0)
        ? "finite_deliverable"
        : "habitual_cadence";

    const normalizedSignals =
      nature === "habitual_cadence" && Array.isArray(p.signals)
        ? normalizeSignalWeights(
            p.signals.map((s: any) => {
              const rawKey = typeof s === "string" ? s : s?.key;
              const canonicalKey = resolveCanonicalSignalKey(rawKey);
              const rawDays = typeof s === "object" ? Number(s?.targetDaysPerWeek) : NaN;
              const targetDaysPerWeek =
                Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7
                  ? Math.round(rawDays)
                  : canonicalKey === "physical.gym" && Number.isFinite(Number(p.rules?.minActiveDaysPerWeek))
                    ? Math.min(7, Math.max(1, Math.round(Number(p.rules.minActiveDaysPerWeek))))
                    : getDefaultTargetDaysPerWeek(canonicalKey);
              return {
                key: canonicalKey,
                weight: typeof s === "object" ? Number(s?.weight) || 25 : 25,
                direction: typeof s === "object" && s?.direction === "lower_better" ? "lower_better" : "higher_better",
                targetDaysPerWeek,
              };
            })
          )
        : [];

    const { normalizeGoalMilestones } = await import("./utils/goalMilestoneNormalizer");
    let finalTitle = String(p.title || p.name).trim();
    let finalDescription = p.description ? String(p.description).trim() : "";
    let finalHorizon = p.horizon || "3 Months";
    let finalTargetDate = p.targetCompletionDate || p.targetDate || null;
    let finalDefinitionOfDone = p.definitionOfDone || null;
    let normalizedMilestones =
      nature === "finite_deliverable" ? normalizeGoalMilestones(p.milestones) : [];
    let capacitySummary: string | null = null;
    let researchHighlights: string[] = [];

    if (nature === "finite_deliverable") {
      const { buildGroundedFiniteGoalRoadmap } = await import("../../planning/GoalRoadmapBuilder");
      const built = await buildGroundedFiniteGoalRoadmap({
        userId: String(userId),
        title: finalTitle,
        description: finalDescription,
        horizon: finalHorizon,
        targetCompletionDate: finalTargetDate,
        definitionOfDone: finalDefinitionOfDone,
        rawMilestones: p.milestones,
        researchEvidence: p._upstreamResearch ?? p.researchContext ?? null,
        capacityReport: p._upstreamCapacity ?? p.capacityContext ?? null,
      });
      finalTitle = built.title;
      finalDescription = built.description;
      finalHorizon = built.horizon;
      finalTargetDate = built.targetCompletionDate;
      finalDefinitionOfDone = built.definitionOfDone;
      normalizedMilestones = built.milestones;
      capacitySummary = built.capacitySummary;
      researchHighlights = built.researchHighlights;
    }

    const draft = {
      title: finalTitle,
      description: finalDescription,
      nature,
      type: p.type || "performance",
      horizon: finalHorizon,
      targetCompletionDate: finalTargetDate,
      definitionOfDone: finalDefinitionOfDone,
      cadence: p.cadence || "daily",
      rules: p.rules || { minActiveDaysPerWeek: p.cadence === "weekly" ? 1 : 4, graceDaysPerWeek: 2 },
      signals: normalizedSignals,
      newSignals: nature === "habitual_cadence" && Array.isArray(p.newSignals) ? p.newSignals : [],
      milestones: normalizedMilestones,
    };

    // Supersede any older pending proposal with the exact same title so stale drafts don't linger
    await GoalProposal.updateMany(
      { userId: String(userId), status: "pending", "proposal.title": draft.title },
      { $set: { status: "discarded" } }
    ).catch(() => {});

    const doc = await GoalProposal.create({
      userId: String(userId),
      status: "pending",
      proposal: draft,
    });

    const proposalId = String(doc._id);
    return {
      success: true,
      proposalId,
      proposal: draft,
      title: draft.title,
      nature,
      capacitySummary,
      researchHighlights,
      targetEntity: {
        entityId: proposalId,
        displayName: draft.title,
        entityType: "goal" as const,
        domain: "productivity" as const,
        status: "proposed",
      },
      data: { proposalId, proposal: draft, nature, capacitySummary, researchHighlights },
    };
  }

  async compensate(_proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    if (previousResult?.proposalId && isDbConnected()) {
      const { GoalProposal } = await import("../../server/db/models/GoalProposal");
      await GoalProposal.updateOne({ _id: previousResult.proposalId, userId }, { $set: { status: "discarded" } });
    }
    return { compensated: true, reversalDetails: "Discarded goal proposal draft" };
  }
}

/**
 * Goal Proposal Revision Adapter
 */
export class ReviseGoalProposalAdapter implements IKernelActionAdapter {
  async validatePreconditions(): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("revise_goal_proposal");
    const { GoalProposal } = await import("../../server/db/models/GoalProposal");
    const { handleConfirmGoal } = await import("./adapters/handleConfirmGoal");
    const p = proposal.payload || {};

    // Always take deterministic TypeScript merge path whenever structured updates are provided
    if (p.updates && typeof p.updates === "object" && Object.keys(p.updates).length > 0) {
      const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
      const safeProposalId = toSafeObjectIdString(p.proposalId);
      const pending = safeProposalId
        ? await GoalProposal.findOne({ _id: safeProposalId, userId })
        : await GoalProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });
      if (!pending) {
        return { success: false, error: "No pending goal proposal found to revise." };
      }
      const {
        getDefaultTargetDaysPerWeek,
        normalizeSignalWeights,
        resolveCanonicalSignalKey,
      } = await import("../../signals/SignalCatalog");
      const prevProposal = pending.proposal || {};
      const prevSignals: any[] = Array.isArray(prevProposal.signals) ? prevProposal.signals : [];
      const merged: Record<string, any> = { ...prevProposal, ...p.updates };

      if (Array.isArray(p.updates.signals) && p.updates.signals.length > 0) {
        const mappedUpdates = p.updates.signals.map((s: any) => {
          const rawKey = typeof s === "string" ? s : s?.key;
          const canonicalKey = resolveCanonicalSignalKey(rawKey, prevSignals);
          return { raw: s, canonicalKey };
        });

        const allMatchExisting =
          mappedUpdates.length < prevSignals.length &&
          mappedUpdates.every((u: { raw: any; canonicalKey: string }) =>
            prevSignals.some((ps) => resolveCanonicalSignalKey(ps?.key) === u.canonicalKey)
          );

        if (allMatchExisting) {
          // Smart partial update: patch matching signals in place while preserving all others & their weights
          const updateByKey = new Map<string, any>(
            mappedUpdates.map((u: { raw: any; canonicalKey: string }) => [u.canonicalKey, u.raw])
          );
          merged.signals = normalizeSignalWeights(
            prevSignals.map((ps: any) => {
              const cKey = resolveCanonicalSignalKey(ps?.key);
              const patch = updateByKey.get(cKey);
              if (!patch || typeof patch !== "object") {
                return { ...ps, key: cKey };
              }
              const rawDays = Number(patch.targetDaysPerWeek);
              const targetDaysPerWeek =
                Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7
                  ? Math.round(rawDays)
                  : ps.targetDaysPerWeek || getDefaultTargetDaysPerWeek(cKey);
              return {
                key: cKey,
                weight: Number(patch.weight) > 0 ? Number(patch.weight) : ps.weight || 25,
                direction: patch.direction || ps.direction || "higher_better",
                targetDaysPerWeek,
              };
            })
          );
        } else {
          merged.signals = normalizeSignalWeights(
            mappedUpdates.map(({ raw: s, canonicalKey }: { raw: any; canonicalKey: string }) => {
              const prevMatch = prevSignals.find((ps) => resolveCanonicalSignalKey(ps?.key) === canonicalKey);
              const rawDays = typeof s === "object" ? Number(s?.targetDaysPerWeek) : NaN;
              const targetDaysPerWeek =
                Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7
                  ? Math.round(rawDays)
                  : prevMatch?.targetDaysPerWeek
                    ? prevMatch.targetDaysPerWeek
                    : canonicalKey === "physical.gym" && Number.isFinite(Number(merged.rules?.minActiveDaysPerWeek))
                      ? Math.min(7, Math.max(1, Math.round(Number(merged.rules.minActiveDaysPerWeek))))
                      : getDefaultTargetDaysPerWeek(canonicalKey);
              return {
                key: canonicalKey,
                weight: typeof s === "object" && Number(s?.weight) > 0 ? Number(s.weight) : prevMatch?.weight || 25,
                direction:
                  (typeof s === "object" && s?.direction) || prevMatch?.direction || "higher_better",
                targetDaysPerWeek,
              };
            })
          );
        }
      }

      if (Array.isArray(p.updates.milestones)) {
        const { normalizeGoalMilestones } = await import("./utils/goalMilestoneNormalizer");
        merged.milestones = normalizeGoalMilestones(p.updates.milestones);
      }

      await GoalProposal.updateOne({ _id: pending._id }, { $set: { proposal: merged, status: "pending" } });
      return {
        success: true,
        proposalId: String(pending._id),
        proposal: merged,
        data: { proposalId: String(pending._id), proposal: merged, updated: true },
      };
    }

    return await handleConfirmGoal(
      {
        action: "modify",
        modificationInstructions: p.modificationInstructions || "",
        updates: p.updates,
      },
      userId
    );
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Proposal revision is superseded by next edit" };
  }
}

/**
 * Discard Goal Proposal Adapter
 */
export class DiscardGoalProposalAdapter implements IKernelActionAdapter {
  async validatePreconditions(): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("discard_goal_proposal");
    const { GoalProposal } = await import("../../server/db/models/GoalProposal");
    const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
    const pid = toSafeObjectIdString(proposal.payload?.proposalId || proposal.targetEntityId);
    const filter: Record<string, any> = pid ? { _id: pid, userId } : { userId, status: "pending" };
    await GoalProposal.updateMany(filter, { $set: { status: "discarded" } });
    return { success: true, discarded: true, proposalId: pid || null };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Proposal discard is terminal" };
  }
}

/**
 * Log Habit / Custom Signal Adapter (emits domain.signal.logged -> GoalIntelligenceConsumer)
 */
export class LogSignalAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.signalKey || typeof proposal.payload.signalKey !== "string") {
      return { valid: false, reason: "signalKey is required" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("log_signal");
    const { signalKey, value = true, date } = proposal.payload || {};
    const targetDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? date
      : new Date().toISOString().slice(0, 10);
    const { DailyLog } = await import("../../server/db/models/DailyLog");
    const { OutboxStorageService } = await import("../../events/persistence/OutboxStorageService");

    const dotPath = signalKey.startsWith("custom.") || signalKey.includes(".")
      ? signalKey
      : `custom.${signalKey}`;

    const setUpdate: Record<string, any> = {};
    if (dotPath.startsWith("custom.")) {
      setUpdate[`signals.${dotPath.replace(/\./g, "_")}`] = value;
      setUpdate[`habits.${dotPath.replace(/^custom\./, "")}`] = Boolean(value);
    } else {
      setUpdate[dotPath] = value;
      setUpdate[`signals.${dotPath.replace(/\./g, "_")}`] = value;
    }

    await DailyLog.findOneAndUpdate(
      { userId, date: targetDate },
      { $set: setUpdate },
      { upsert: true, new: true }
    );

    try {
      const crypto = await import("node:crypto");
      const { OutboxEventModel } = await import("../../server/db/models/OutboxEventModel");
      await OutboxEventModel.create({
        eventId: `evt_sig_${crypto.randomUUID()}`,
        userId: String(userId),
        category: "DOMAIN_EVENT",
        type: "domain.signal.logged",
        aggregateId: `${userId}:${targetDate}`,
        aggregateType: "daily_log",
        aggregateVersion: Date.now(),
        eventOrdinal: 0,
        causalSequence: Date.now(),
        correlationId: `cor_sig_${crypto.randomUUID().slice(0, 12)}`,
        source: "kernel.signal.log",
        payload: {
          signalKey: dotPath,
          value,
          date: targetDate,
          invalidationTags: ["goals", "health", "dailylog", "surface"],
        },
        metadata: { invalidationTags: ["goals", "health", "dailylog", "surface"] },
        deliveryStatus: "PENDING",
        occurredAt: new Date(),
        recordedAt: new Date(),
      });
    } catch {
      // Non-fatal
    }

    return {
      success: true,
      signalKey: dotPath,
      value,
      date: targetDate,
      data: { signalKey: dotPath, value, date: targetDate },
    };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Signal logs are append-only" };
  }
}

/**
 * Update Goal Adapter
 */
export class UpdateGoalAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.goalId && !proposal.targetEntityId) {
      return { valid: false, reason: "goalId is required to update a goal" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("update_goal");
    const goalId = String(proposal.payload?.goalId || proposal.targetEntityId);
    const { updateGoal } = requireKernelBinding("goalEngine");
    const patch: Record<string, any> = {};
    for (const k of ["title", "description", "status", "cadence", "signals", "milestones", "targetCompletionDate"]) {
      if (proposal.payload?.[k] !== undefined) patch[k] = proposal.payload[k];
    }
    return await updateGoal(userId, goalId, patch, undefined, { reason: "Goal updated via kernel adapter" });
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Update reversal requires prior snapshot" };
  }
}

/**
 * Goal Confirmation Adapter (confirms either a pending GoalProposal OR an existing proposed Goal)
 */
export class ConfirmGoalAdapter implements IKernelActionAdapter {
  async validatePreconditions(_proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("confirm_goal");
    const p = proposal.payload || {};
    const action = p.action || "confirm";
    const explicitId = (p.goalId || proposal.targetEntityId || p.proposalId)?.toString();

    if (isDbConnected()) {
      const { GoalProposal } = await import("../../server/db/models/GoalProposal");
      const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
      const safeProposalId = toSafeObjectIdString(p.proposalId);
      const safeExplicitId = toSafeObjectIdString(p.goalId || proposal.targetEntityId);

      // Strict ObjectId guard: if LLM emits a placeholder like "habit_001", fall back to latest pending proposal
      let pendingProposal = safeProposalId
        ? await GoalProposal.findOne({ _id: safeProposalId, userId })
        : safeExplicitId
          ? await GoalProposal.findOne({ _id: safeExplicitId, userId })
          : await GoalProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });

      if (!pendingProposal) {
        pendingProposal = await GoalProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });
      }

      if (pendingProposal || action === "modify" || action === "reject") {
        const { handleConfirmGoal } = await import("./adapters/handleConfirmGoal");
        return await handleConfirmGoal(
          {
            action,
            goalId: safeExplicitId || undefined,
            modificationInstructions: p.modificationInstructions,
            updates: p.updates,
          },
          userId
        );
      }

      if (safeExplicitId) {
        const { updateGoal } = requireKernelBinding("goalEngine");
        const clientMutationId = p.clientMutationId || `mut_goal_confirm_${safeExplicitId}_${Date.now()}`;
        const result = await updateGoal(
          userId,
          safeExplicitId,
          { status: "active", confirmedAt: new Date() },
          undefined,
          { clientMutationId, reason: "Goal confirmed via kernel adapter" }
        );
        if (!result.success) {
          throw new Error(result.error || `Failed to confirm goal ${safeExplicitId}`);
        }
        const updated = result.goal;
        return {
          success: true,
          goalId: safeExplicitId,
          title: updated?.title || "Goal",
          goal: updated,
          targetEntity: {
            entityId: safeExplicitId.toString(),
            displayName: updated?.title || "Goal",
            entityType: "goal" as const,
            domain: "productivity" as const,
            status: "active",
          },
        };
      }

      return { success: false, error: "No pending goal proposal found to confirm." };
    }
    return {
      success: true,
      goalId: explicitId || `goal_mock_${Date.now()}`,
      title: p.title || "Goal",
      confirmed: true,
      targetEntity: {
        entityId: explicitId || `goal_mock_${Date.now()}`,
        displayName: p.title || "Goal",
        entityType: "goal" as const,
        domain: "productivity" as const,
        status: "active",
      },
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, userId: string): Promise<CompensationResult> {
    const goalId = (proposal.payload?.goalId || proposal.targetEntityId)?.toString();
    if (goalId && isDbConnected()) {
      try {
        const { updateGoal } = requireKernelBinding("goalEngine");
        await updateGoal(
          userId,
          goalId,
          { status: "proposed" },
          undefined,
          {
            clientMutationId: `mut_goal_revert_confirm_${goalId}_${Date.now()}`,
            reason: `Reverted goal confirmation for ${goalId || proposal.id}`,
          }
        );
      } catch (err: any) {
        return { compensated: false, error: err.message };
      }
    }
    return {
      compensated: true,
      reversalDetails: `Reverted goal confirmation for ${goalId || proposal.id}`,
    };
  }
}

/**
 * Weight Log Adapter
 */
export class UpdateWeightAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    const weight = Number(proposal.payload?.weight);
    if (!weight || isNaN(weight) || weight <= 0) {
      return { valid: false, reason: "Valid positive weight value required" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("update_weight");
    if (isDbConnected()) {
      const { handleUpdateWeight } = await import("./adapters/handleUpdateWeight");
      return await handleUpdateWeight(proposal.payload, userId);
    }
    return {
      success: true,
      weight: proposal.payload.weight,
      date: new Date().toISOString().split("T")[0],
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `APPEND_ONLY: Weight log update for proposal ${proposal.id} is append-only telemetry and cannot be automatically reverted.`,
    };
  }
}

/**
 * Workout Modification Adapter
 */
export class ModifyWorkoutAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload?.sessionId && !proposal.targetEntityId) {
      return { valid: false, reason: "sessionId is required to modify a workout" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("modify_workout");
    const sessionId = (proposal.payload?.sessionId || proposal.targetEntityId)?.toString();
    if (isDbConnected()) {
      const { updateSession } = requireKernelBinding("gymEngine");
      if (!updateSession) throw new Error("[KERNEL_APP_BINDING_MISSING]: gymEngine.updateSession not registered.");
      const allowedUpdates: any = {};
      if (proposal.payload?.exercises !== undefined) allowedUpdates.exercises = proposal.payload.exercises;
      if (proposal.payload?.durationSeconds !== undefined) allowedUpdates.durationSeconds = proposal.payload.durationSeconds;
      if (proposal.payload?.splitDayName !== undefined) allowedUpdates.splitDayName = proposal.payload.splitDayName;
      if (proposal.payload?.workoutType !== undefined) allowedUpdates.workoutType = proposal.payload.workoutType;
      if (proposal.payload?.calories !== undefined) allowedUpdates.calories = proposal.payload.calories;
      if (proposal.payload?.strainScore !== undefined) allowedUpdates.strainScore = proposal.payload.strainScore;
      if (proposal.payload?.date !== undefined) allowedUpdates.date = proposal.payload.date;
      if (proposal.payload?.dateOnly !== undefined) allowedUpdates.dateOnly = proposal.payload.dateOnly;
      if (proposal.payload?.routineId !== undefined) allowedUpdates.routineId = proposal.payload.routineId;
      if (proposal.payload?.timezone !== undefined) allowedUpdates.timezone = proposal.payload.timezone;

      const clientMutationId = proposal.payload?.clientMutationId || `mut_workout_mod_${sessionId}_${Date.now()}`;
      const result = await updateSession(
        userId,
        sessionId,
        allowedUpdates,
        undefined,
        { clientMutationId }
      );
      if (!result.success) {
        throw new Error(result.error || `Failed to update workout session ${sessionId}`);
      }
      return {
        success: true,
        sessionId,
        workout: result.session,
      };
    }
    return {
      success: true,
      sessionId,
      modified: true,
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    const sessionId = (proposal.payload?.sessionId || proposal.targetEntityId)?.toString();
    if (sessionId && previousResult?.workout && isDbConnected()) {
      try {
        const { updateSession } = requireKernelBinding("gymEngine");
      if (!updateSession) throw new Error("[KERNEL_APP_BINDING_MISSING]: gymEngine.updateSession not registered.");
        await updateSession(
          userId,
          sessionId,
          {
            exercises: previousResult.workout.exercises,
            durationSeconds: previousResult.workout.durationSeconds,
            calories: previousResult.workout.calories,
            strainScore: previousResult.workout.strainScore,
            workoutType: previousResult.workout.workoutType,
            splitDayName: previousResult.workout.splitDayName,
          },
          undefined,
          {
            clientMutationId: `mut_workout_revert_${sessionId}_${Date.now()}`,
          }
        );
      } catch (err: any) {
        return { compensated: false, error: err.message };
      }
    }
    return {
      compensated: true,
      reversalDetails: `Reverted workout modification ${proposal.id}`,
    };
  }
}

/**
 * Mental State Recording Adapter
 */
export class RecordMentalStateAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!proposal.payload) {
      return { valid: false, reason: "Payload required for mental state recording" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("record_mental_estimate");
    if (isDbConnected()) {
      return await handleRecordMentalState(proposal.payload, userId);
    }
    return {
      success: true,
      applied: true,
      ...proposal.payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `APPEND_ONLY: Mental state record ${proposal.id} is append-only telemetry and cannot be automatically reverted.`,
    };
  }
}

/**
 * Recovery & Mental Constraint Adapter (Wellness)
 */
export class RecoveryConstraintAdapter implements IKernelActionAdapter {
  async validatePreconditions(_proposal: ActionProposal, _userId: string): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    assertDatabaseConnected("apply_recovery_constraint");
    if (isDbConnected()) {
      const { DailyLog } = await import("../../server/db/models/DailyLog");
      const { OutboxStorageService } = await import("../../events/persistence/OutboxStorageService");
      const outboxService = OutboxStorageService.getInstance();
      const today = proposal.payload?.date || new Date().toISOString().split("T")[0];
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;

      const existing = await DailyLog.findOne({ userId: userObjId, date: today });
      const isCreation = !existing;
      const aggregateId = existing ? existing._id.toString() : new mongoose.Types.ObjectId().toString();
      const expectedVersion = typeof existing?.version === "number" ? existing.version : 0;
      const fencingEpoch = typeof existing?.mutationEpoch === "number" ? existing.mutationEpoch : 0;
      const nextVersion = isCreation ? 1 : expectedVersion + 1;
      const clientMutationId = proposal.payload?.clientMutationId || `mut_recovery_${aggregateId}_${Date.now()}`;
      const diffHash = `diff_recovery_${aggregateId}_${nextVersion}`;

      const domainUpdates: Record<string, any> = {
        recoveryConstraint: proposal.payload,
      };
      if (isCreation) {
        domainUpdates.userId = userObjId;
        domainUpdates.date = today;
      }

      const eventDraft = {
        userId: String(userId),
        category: "DOMAIN_EVENT" as const,
        type: "domain.health.recovery_constraint_applied",
        aggregateId: String(aggregateId),
        aggregateType: "dailylog" as const,
        aggregateVersion: nextVersion,
        source: "kernel.wellness.recovery_constraint",
        payload: {
          logId: String(aggregateId),
          userId: String(userId),
          date: today,
          constraint: proposal.payload,
        },
        occurredAt: new Date(),
      };

      await outboxService.persistWithStandaloneFencing({
        userId: String(userId),
        aggregateModel: DailyLog,
        aggregateId: String(aggregateId),
        clientMutationId,
        diffHash,
        expectedVersion,
        fencingEpoch,
        domainUpdates,
        eventDrafts: [eventDraft],
        isCreation,
      });

      return {
        success: true,
        constraint: proposal.payload,
        applied: true,
      };
    }
    return {
      success: true,
      constraintId: `rec_mock_${Date.now()}`,
      applied: true,
      ...proposal.payload,
    };
  }

  async compensate(proposal: ActionProposal, _previousResult: any, _userId: string): Promise<CompensationResult> {
    return {
      compensated: false,
      error: `COMPENSATION_UNAVAILABLE: Automatic rollback for recovery constraint ${proposal.id} requires manual review.`,
    };
  }
}

/**
 * Context Mode Setting Adapter (Seasons of Life)
 */
export class SetContextModeAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal, userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!userId) {
      return { valid: false, reason: "userId required to set context mode" };
    }
    const mode = proposal.payload?.mode;
    if (!mode || !["standard", "sprint", "sanctuary", "sabbatical"].includes(mode)) {
      return { valid: false, reason: `Invalid context mode: '${mode}'. Must be standard, sprint, sanctuary, or sabbatical.` };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const service = ContextModeService.getInstance();
    const previousMode = await service.getActiveMode(userId);
    const result = await service.setMode({
      userId,
      mode: proposal.payload.mode,
      title: proposal.payload.title,
      reason: proposal.payload.reason || proposal.rationale,
      durationDays: proposal.payload.durationDays,
      targetGoalIds: proposal.payload.targetGoalIds,
      pausedGoalIds: proposal.payload.pausedGoalIds,
      minSleepProtectionHours: proposal.payload.minSleepProtectionHours,
      customConfig: proposal.payload.customConfig,
    });
    return {
      success: true,
      activeMode: result,
      previousMode: previousMode.mode,
      previousModeId: previousMode.id,
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    if (previousResult?.previousMode) {
      const service = ContextModeService.getInstance();
      await service.setMode({
        userId,
        mode: previousResult.previousMode,
        reason: `Rollback of proposal ${proposal.id}`,
      });
      return {
        compensated: true,
        reversalDetails: `Restored previous context mode '${previousResult.previousMode}'`,
      };
    }
    return {
      compensated: true,
      reversalDetails: `Reset context mode to standard for user ${userId}`,
    };
  }
}

/**
 * Context Mode Clearing Adapter (Seasons of Life)
 */
export class ClearContextModeAdapter implements IKernelActionAdapter {
  async validatePreconditions(_proposal: ActionProposal, userId: string): Promise<{ valid: boolean; reason?: string }> {
    if (!userId) {
      return { valid: false, reason: "userId required to clear context mode" };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const service = ContextModeService.getInstance();
    const previousMode = await service.getActiveMode(userId);
    const result = await service.clearMode(userId, proposal.payload?.reason || proposal.rationale || "Resumed standard operational mode");
    return {
      success: true,
      activeMode: result,
      previousMode: previousMode.mode,
    };
  }

  async compensate(proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    if (previousResult?.previousMode && previousResult.previousMode !== "standard") {
      const service = ContextModeService.getInstance();
      await service.setMode({
        userId,
        mode: previousResult.previousMode,
        reason: `Rollback clear of context mode ${proposal.id}`,
      });
      return {
        compensated: true,
        reversalDetails: `Restored previous context mode '${previousResult.previousMode}'`,
      };
    }
    return {
      compensated: true,
      reversalDetails: "Context mode clear confirmed (no-op rollback)",
    };
  }
}

/**
 * Registers all default adapters into the provided or singleton registry
 */
export function registerDefaultActionAdapters(registry: ActionAdapterRegistry = ActionAdapterRegistry.getInstance()): ActionAdapterRegistry {
  const taskAdapter = new CreateTaskAdapter();
  const completeAdapter = new CompleteTaskAdapter();
  const updateAdapter = new UpdateTaskAdapter();
  const deleteAdapter = new DeleteTaskAdapter();
  const startExecAdapter = new StartExecutionAdapter();
  const pauseExecAdapter = new PauseExecutionAdapter();
  const deferExecAdapter = new DeferExecutionAdapter();
  const mealAdapter = new LogMealAdapter();
  const workoutAdapter = new LogWorkoutAdapter();
  const activityAdapter = new LogActivityAdapter();
  const goalAdapter = new CreateGoalAdapter();
  const deleteGoalAdapter = new DeleteGoalAdapter();
  const confirmGoalAdapter = new ConfirmGoalAdapter();
  const updateWeightAdapter = new UpdateWeightAdapter();
  const modifyWorkoutAdapter = new ModifyWorkoutAdapter();
  const recoveryAdapter = new RecoveryConstraintAdapter();
  const mentalAdapter = new RecordMentalStateAdapter();
  const setContextModeAdapter = new SetContextModeAdapter();
  const clearContextModeAdapter = new ClearContextModeAdapter();

  // RoutineAI Temporal Reality Adapters (V3)
  const {
    ScheduleOccurrenceAdapter,
    RescheduleOccurrenceAdapter,
    CancelOccurrenceAdapter,
    CreateTemporalSeriesAdapter,
    DeleteTemporalSeriesAdapter,
    CancelScheduleRangeAdapter,
    LogExecutionIntervalAdapter,
  } = require("../../temporal/adapters/TemporalActionAdapters");

  const scheduleOccAdapter = new ScheduleOccurrenceAdapter();
  const rescheduleOccAdapter = new RescheduleOccurrenceAdapter();
  const cancelOccAdapter = new CancelOccurrenceAdapter();
  const createSeriesAdapter = new CreateTemporalSeriesAdapter();
  const deleteSeriesAdapter = new DeleteTemporalSeriesAdapter();
  const cancelRangeAdapter = new CancelScheduleRangeAdapter();
  const logExecAdapter = new LogExecutionIntervalAdapter();

  if (!registry.has("create_task")) registry.register("create_task", taskAdapter);
  if (!registry.has("complete_task")) registry.register("complete_task", completeAdapter);
  if (!registry.has("start_execution")) registry.register("start_execution", startExecAdapter);
  if (!registry.has("pause_execution")) registry.register("pause_execution", pauseExecAdapter);
  if (!registry.has("defer_execution")) registry.register("defer_execution", deferExecAdapter);
  if (!registry.has("update_task")) registry.register("update_task", updateAdapter);
  if (!registry.has("delete_task")) registry.register("delete_task", deleteAdapter);
  if (!registry.has("reschedule_task")) registry.register("reschedule_task", updateAdapter);
  if (!registry.has("adjust_task_priority")) registry.register("adjust_task_priority", updateAdapter);
  if (!registry.has("log_meal")) registry.register("log_meal", mealAdapter);
  if (!registry.has("log_workout")) registry.register("log_workout", workoutAdapter);
  if (!registry.has("modify_workout")) registry.register("modify_workout", modifyWorkoutAdapter);
  if (!registry.has("update_weight")) registry.register("update_weight", updateWeightAdapter);
  if (!registry.has("log_activity")) registry.register("log_activity", activityAdapter);
  if (!registry.has("apply_recovery_constraint")) registry.register("apply_recovery_constraint", recoveryAdapter);
  if (!registry.has("record_mental_estimate")) registry.register("record_mental_estimate", mentalAdapter);
  if (!registry.has("create_goal")) registry.register("create_goal", goalAdapter);
  if (!registry.has("update_goal")) registry.register("update_goal", new UpdateGoalAdapter());
  if (!registry.has("propose_goal")) registry.register("propose_goal", new ProposeGoalAdapter());
  if (!registry.has("revise_goal_proposal")) registry.register("revise_goal_proposal", new ReviseGoalProposalAdapter());
  if (!registry.has("discard_goal_proposal")) registry.register("discard_goal_proposal", new DiscardGoalProposalAdapter());
  if (!registry.has("confirm_goal")) registry.register("confirm_goal", confirmGoalAdapter);
  if (!registry.has("delete_goal")) registry.register("delete_goal", deleteGoalAdapter);
  if (!registry.has("log_signal")) registry.register("log_signal", new LogSignalAdapter());
  if (!registry.has("set_context_mode")) registry.register("set_context_mode", setContextModeAdapter);
  if (!registry.has("clear_context_mode")) registry.register("clear_context_mode", clearContextModeAdapter);
  if (!registry.has("schedule_occurrence")) registry.register("schedule_occurrence", scheduleOccAdapter);
  if (!registry.has("reschedule_occurrence")) registry.register("reschedule_occurrence", rescheduleOccAdapter);
  if (!registry.has("cancel_occurrence")) registry.register("cancel_occurrence", cancelOccAdapter);
  if (!registry.has("create_temporal_series")) registry.register("create_temporal_series", createSeriesAdapter);
  if (!registry.has("delete_temporal_series")) registry.register("delete_temporal_series", deleteSeriesAdapter);
  if (!registry.has("cancel_schedule_range")) registry.register("cancel_schedule_range", cancelRangeAdapter);
  if (!registry.has("log_execution_interval")) registry.register("log_execution_interval", logExecAdapter);

  // Sovereign External Capability Adapter
  const { ExternalCapabilityAdapter } = require("./ExternalCapabilityAdapter");
  const externalAdapter = ExternalCapabilityAdapter.getInstance();
  if (!registry.has("external_capability_action")) registry.register("external_capability_action", externalAdapter);

  // Stage 1: Internal LifeOS Read Capability Adapters
  const {
    QueryTasksAdapter,
    QueryGoalsAdapter,
    QueryOccurrencesAdapter,
    QueryDailyLogsAdapter,
    QueryTelemetryHistoryAdapter,
    QueryMemoryAdapter,
    SaveExplicitMemoryAdapter,
    CorrectMemoryAdapter,
    WebResearchReadAdapter,
    CapacitySlotFinderAdapter,
  } = require("./InternalReadAdapters");
  if (!registry.has("lifeos.tasks.query")) registry.register("lifeos.tasks.query", new QueryTasksAdapter());
  if (!registry.has("lifeos.goals.query")) registry.register("lifeos.goals.query", new QueryGoalsAdapter());
  if (!registry.has("lifeos.schedule.query_occurrences")) registry.register("lifeos.schedule.query_occurrences", new QueryOccurrencesAdapter());
  if (!registry.has("lifeos.daily_logs.query_range")) registry.register("lifeos.daily_logs.query_range", new QueryDailyLogsAdapter());
  if (!registry.has("lifeos.telemetry.query_state_history")) registry.register("lifeos.telemetry.query_state_history", new QueryTelemetryHistoryAdapter());
  if (!registry.has("lifeos.memory.search")) registry.register("lifeos.memory.search", new QueryMemoryAdapter());
  if (!registry.has("lifeos.memory.save_explicit")) registry.register("lifeos.memory.save_explicit", new SaveExplicitMemoryAdapter());
  if (!registry.has("lifeos.memory.correct")) registry.register("lifeos.memory.correct", new CorrectMemoryAdapter());
  if (!registry.has("lifeos.research.web_search")) registry.register("lifeos.research.web_search", new WebResearchReadAdapter());
  if (!registry.has("lifeos.planning.find_capacity_slots")) registry.register("lifeos.planning.find_capacity_slots", new CapacitySlotFinderAdapter());

  // Phase 3 & 4: SSRF-safe URL/GitHub Analyzer + Rolling-Wave Task Batch Co-Design Adapters
  const {
    UrlResearchReadAdapter,
    ProposeTaskBatchAdapter,
    ReviseTaskBatchAdapter,
    ConfirmTaskBatchAdapter,
    DiscardTaskBatchAdapter,
  } = require("./TaskBatchAndUrlAdapters");
  if (!registry.has("lifeos.research.fetch_url")) registry.register("lifeos.research.fetch_url", new UrlResearchReadAdapter());
  if (!registry.has("propose_task_batch")) registry.register("propose_task_batch", new ProposeTaskBatchAdapter());
  if (!registry.has("revise_task_batch")) registry.register("revise_task_batch", new ReviseTaskBatchAdapter());
  if (!registry.has("confirm_task_batch")) registry.register("confirm_task_batch", new ConfirmTaskBatchAdapter());
  if (!registry.has("discard_task_batch")) registry.register("discard_task_batch", new DiscardTaskBatchAdapter());

  // Smart Alarm & Sleep/Wake Lifecycle Adapters
  const makeAlarmBridgeAdapter = (
    handlerName:
      | "scheduleAlarmsForUser"
      | "listAlarmsForUser"
      | "updateAlarmForUser"
      | "cancelAlarmsForUser"
      | "recordSleepTransitionForUser"
      | "recordMorningWakeCheckinForUser",
    actionType: string
  ): IKernelActionAdapter => ({
    async validatePreconditions() {
      return { valid: true };
    },
    async execute(proposal: ActionProposal, userId: string): Promise<any> {
      if (!isDbConnected()) {
        if (process.env.LIFEOS_ALLOW_TEST_MOCKS === "true") {
          return { success: true, mocked: true, actionType, payload: proposal.payload || {} };
        }
        assertDatabaseConnected(actionType);
      }
      const svc = requireKernelBinding("alarmService");
      const p = proposal.payload || {};
      switch (handlerName) {
        case "scheduleAlarmsForUser":
          return await svc.scheduleAlarmsForUser(userId, { ...p, source: "aven" });
        case "listAlarmsForUser":
          return await svc.listAlarmsForUser(userId, p);
        case "updateAlarmForUser":
          return await svc.updateAlarmForUser(userId, String(p.alarmId || proposal.targetEntityId || ""), p);
        case "cancelAlarmsForUser":
          return await svc.cancelAlarmsForUser(userId, {
            ...p,
            alarmId: p.alarmId || (proposal.targetEntityId ? String(proposal.targetEntityId) : undefined),
          });
        case "recordSleepTransitionForUser":
          return await svc.recordSleepTransitionForUser(userId, { ...p, source: "aven_sleep_conversation" });
        case "recordMorningWakeCheckinForUser":
          return await svc.recordMorningWakeCheckinForUser(userId, { ...p, source: "aven_morning_checkin" });
      }
    },
  });

  if (!registry.has("schedule_alarm")) registry.register("schedule_alarm", makeAlarmBridgeAdapter("scheduleAlarmsForUser", "schedule_alarm"));
  if (!registry.has("list_alarms")) registry.register("list_alarms", makeAlarmBridgeAdapter("listAlarmsForUser", "list_alarms"));
  if (!registry.has("update_alarm")) registry.register("update_alarm", makeAlarmBridgeAdapter("updateAlarmForUser", "update_alarm"));
  if (!registry.has("cancel_alarm")) registry.register("cancel_alarm", makeAlarmBridgeAdapter("cancelAlarmsForUser", "cancel_alarm"));
  if (!registry.has("record_sleep_transition")) registry.register("record_sleep_transition", makeAlarmBridgeAdapter("recordSleepTransitionForUser", "record_sleep_transition"));
  if (!registry.has("record_morning_checkin")) registry.register("record_morning_checkin", makeAlarmBridgeAdapter("recordMorningWakeCheckinForUser", "record_morning_checkin"));

  return registry;
}


