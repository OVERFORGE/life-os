import mongoose from "mongoose";
import {
  assertSafeSimWriteContext,
  bindSimModels,
  SimBoundModels,
} from "./simConnection";

export class SimulationCleanupIncompleteError extends Error {
  public readonly residuals: Array<{ collection: string; remainingCount: number }>;

  constructor(
    runUid: string,
    residuals: Array<{ collection: string; remainingCount: number }>
  ) {
    const summary = residuals
      .map((r) => `${r.collection}=${r.remainingCount}`)
      .join(", ");
    super(
      `[SIM_CLEANUP_INCOMPLETE]: Run "${runUid}" left residual documents after cleanup: ${summary}`
    );
    this.name = "SimulationCleanupIncompleteError";
    this.residuals = residuals;
  }
}

export interface SimCleanupContext {
  virtualUserIdStr: string;
  virtualUserObjId: mongoose.Types.ObjectId | null;
  uidMatch: string | { $in: Array<string | mongoose.Types.ObjectId> };
  runUid: string;
  runGoalIds: string[];
  runEventIds: string[];
}

export interface SimCleanupManifestEntry {
  manifestIndex: number;
  name: string;
  ownershipField: string;
  models: (m: SimBoundModels) => Array<{
    label: string;
    model: mongoose.Model<any>;
    buildFilter: (ctx: SimCleanupContext) => Record<string, any>;
    /** On "reset", SimulationRun is reset in place rather than deleted. */
    onReset?: "reset_run_doc" | "delete";
  }>;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Authoritative 24-entry Ownership & Cleanup Manifest (Section F.2 of Plan V1.1).
 * `User` (entry #1) is placed last in execution order so dependent collections are purged first.
 */
export const SIM_CLEANUP_MANIFEST: readonly SimCleanupManifestEntry[] = [
  {
    manifestIndex: 2,
    name: "DailyLog",
    ownershipField: "userId: ObjectId",
    models: (m) => [
      { label: "DailyLog", model: m.DailyLog, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 3,
    name: "DailySession",
    ownershipField: "userId: ObjectId",
    models: (m) => [
      { label: "DailySession", model: m.DailySession, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 4,
    name: "DailyCheckinSchedule",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "DailyCheckinSchedule",
        model: m.DailyCheckinSchedule,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 5,
    name: "Task",
    ownershipField: "userId: Mixed",
    models: (m) => [
      { label: "Task", model: m.Task, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 6,
    name: "Goal",
    ownershipField: "userId: Mixed",
    models: (m) => [
      { label: "Goal", model: m.Goal, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 7,
    name: "GoalStats",
    ownershipField: "userId: String, goalId: String",
    models: (m) => [
      {
        label: "GoalStats",
        model: m.GoalStats,
        buildFilter: (c) =>
          c.runGoalIds.length > 0
            ? { $or: [{ userId: c.uidMatch }, { goalId: { $in: c.runGoalIds } }] }
            : { userId: c.uidMatch },
      },
    ],
  },
  {
    manifestIndex: 8,
    name: "ExecutionGraphDerived",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "ExecutionGraphDerived",
        model: m.ExecutionGraphDerived,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 9,
    name: "BehavioralProfile",
    ownershipField: "userId: Mixed",
    models: (m) => [
      {
        label: "BehavioralProfile",
        model: m.BehavioralProfile,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 10,
    name: "BehavioralObservation",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "BehavioralObservation",
        model: m.BehavioralObservation,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 11,
    name: "Observation",
    ownershipField: "userId: String",
    models: (m) => [
      { label: "Observation", model: m.Observation, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 12,
    name: "CognitiveStateHistory",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "CognitiveStateHistory",
        model: m.CognitiveStateHistory,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 13,
    name: "WorkoutSession",
    ownershipField: "userId: Mixed",
    models: (m) => [
      {
        label: "WorkoutSession",
        model: m.WorkoutSession,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 14,
    name: "StateDailySnapshot",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "StateDailySnapshot",
        model: m.StateDailySnapshot,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 15,
    name: "StateHistory",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "StateHistory",
        model: m.StateHistory,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 16,
    name: "LifeEra",
    ownershipField: "userId: String",
    models: (m) => [
      { label: "LifeEra", model: m.LifeEra, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 17,
    name: "LearningParameterEvent",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "LearningParameterEvent",
        model: m.LearningParameterEvent,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 18,
    name: "CadenceProfile",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "CadenceProfile",
        model: m.CadenceProfile,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 19,
    name: "TemporalOccurrence / ScheduleConflictReport / TemporalPartitionRevision",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "TemporalOccurrence",
        model: m.TemporalOccurrence,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "ScheduleConflictReport",
        model: m.ScheduleConflictReport,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "TemporalPartitionRevision",
        model: m.TemporalPartitionRevision,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 20,
    name: "OutboxEvent",
    ownershipField: "userId: String, eventId: String",
    models: (m) => [
      { label: "OutboxEvent", model: m.OutboxEvent, buildFilter: (c) => ({ userId: c.uidMatch }) },
    ],
  },
  {
    manifestIndex: 21,
    name: "MutationReceipt",
    ownershipField: "userId: String, receiptId: String",
    models: (m) => [
      {
        label: "MutationReceipt",
        model: m.MutationReceipt,
        buildFilter: (c) => ({
          $or: [
            { userId: c.uidMatch },
            { receiptId: { $regex: `^${escapeRegex(c.virtualUserIdStr)}:` } },
          ],
        }),
      },
    ],
  },
  {
    manifestIndex: 22,
    name: "ConsumerProcessingLedger / UserDeliveryJournal / UserDeliverySequence / UserGraphRevision",
    ownershipField: "userId: String (eventId on ledger/journal)",
    models: (m) => [
      {
        label: "ConsumerProcessingLedger",
        model: m.ConsumerProcessingLedger,
        buildFilter: (c) =>
          c.runEventIds.length > 0
            ? { $or: [{ userId: c.uidMatch }, { eventId: { $in: c.runEventIds } }] }
            : { userId: c.uidMatch },
      },
      {
        label: "UserDeliveryJournal",
        model: m.UserDeliveryJournal,
        buildFilter: (c) =>
          c.runEventIds.length > 0
            ? { $or: [{ userId: c.uidMatch }, { eventId: { $in: c.runEventIds } }] }
            : { userId: c.uidMatch },
      },
      {
        label: "UserDeliverySequence",
        model: m.UserDeliverySequence,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "UserGraphRevision",
        model: m.UserGraphRevision,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 23,
    name: "PartitionLease",
    ownershipField: "userId: String, partitionKey: String",
    models: (m) => [
      {
        label: "PartitionLease",
        model: m.PartitionLease,
        buildFilter: (c) => ({
          $or: [
            { userId: c.uidMatch },
            { partitionKey: { $regex: `^${escapeRegex(c.virtualUserIdStr)}:` } },
          ],
        }),
      },
    ],
  },
  {
    manifestIndex: 24,
    name: "SimulationDaySnapshot / SimulationRun",
    ownershipField: "runUid: String",
    models: (m) => [
      {
        label: "SimulationDaySnapshot",
        model: m.SimulationDaySnapshot,
        buildFilter: (c) => ({ runUid: c.runUid }),
        onReset: "delete",
      },
      {
        label: "SimulationRun",
        model: m.SimulationRun,
        buildFilter: (c) => ({ runUid: c.runUid }),
        onReset: "reset_run_doc",
      },
    ],
  },
  {
    manifestIndex: 25,
    name: "PersonalMemory / MemorySourceRecord / MemoryEntity / MemoryEdge",
    ownershipField: "userId: ObjectId | String",
    models: (m) => [
      {
        label: "PersonalMemory",
        model: m.PersonalMemory,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "MemorySourceRecord",
        model: m.MemorySourceRecord,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "MemoryEntity",
        model: m.MemoryEntity,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "MemoryEdge",
        model: m.MemoryEdge,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 26,
    name: "PendingApproval / ExecutionTraceRecord / ActionAuditRecord / ReplaySnapshot",
    ownershipField: "userId: String",
    models: (m) => [
      {
        label: "PendingApproval",
        model: m.PendingApproval,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "ExecutionTraceRecord",
        model: m.ExecutionTraceRecord,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "ActionAuditRecord",
        model: m.ActionAuditRecord,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
      {
        label: "ReplaySnapshot",
        model: m.ReplaySnapshot,
        buildFilter: (c) => ({ userId: c.uidMatch }),
      },
    ],
  },
  {
    manifestIndex: 1,
    name: "User",
    ownershipField: "_id: ObjectId, simulationRunId: String",
    models: (m) => [
      {
        label: "User",
        model: m.User,
        buildFilter: (c) =>
          c.virtualUserObjId
            ? { $or: [{ _id: c.virtualUserObjId }, { simulationRunId: c.runUid }] }
            : { simulationRunId: c.runUid },
      },
    ],
  },
];

export interface SimCleanupResult {
  mode: "reset" | "delete";
  runUid: string;
  virtualUserId: string;
  deletedCounts: Record<string, number>;
  verifiedZeroResiduals: true;
}

/**
 * Executes isolated, manifest-driven cleanup for a single simulation run on `simConn` ONLY,
 * followed by a mandatory post-cleanup `countDocuments` sweep across all 24 manifest entries.
 */
export async function cleanupSimulationRun(
  simConn: mongoose.Connection,
  params: {
    runUid: string;
    virtualUserId: string;
    mode: "reset" | "delete";
  }
): Promise<SimCleanupResult> {
  assertSafeSimWriteContext(simConn);
  const models = bindSimModels(simConn);

  const virtualUserIdStr = String(params.virtualUserId);
  const virtualUserObjId = mongoose.isValidObjectId(virtualUserIdStr)
    ? new mongoose.Types.ObjectId(virtualUserIdStr)
    : null;
  const uidMatch: string | { $in: Array<string | mongoose.Types.ObjectId> } = virtualUserObjId
    ? { $in: [virtualUserIdStr, virtualUserObjId] }
    : virtualUserIdStr;

  const [goalDocs, outboxDocs] = await Promise.all([
    models.Goal.find({ userId: uidMatch }).select("_id").lean(),
    models.OutboxEvent.find({ userId: uidMatch }).select("eventId").lean(),
  ]);

  const ctx: SimCleanupContext = {
    virtualUserIdStr,
    virtualUserObjId,
    uidMatch,
    runUid: params.runUid,
    runGoalIds: goalDocs.map((g: any) => String(g._id)),
    runEventIds: outboxDocs.map((e: any) => String(e.eventId)).filter(Boolean),
  };

  const deletedCounts: Record<string, number> = {};

  for (const entry of SIM_CLEANUP_MANIFEST) {
    for (const target of entry.models(models)) {
      const filter = target.buildFilter(ctx);
      if (params.mode === "reset" && target.onReset === "reset_run_doc") {
        await target.model.updateOne(filter, {
          $set: {
            status: "CREATED",
            tick: 0,
            currentDay: 0,
            runHash: null,
            completedAt: null,
            error: null,
          },
        });
        deletedCounts[target.label] = 0;
      } else {
        const res = await target.model.deleteMany(filter);
        deletedCounts[target.label] = res?.deletedCount ?? 0;
      }
    }
  }

  // Mandatory Post-Cleanup Verification Sweep across all 24 manifest entries
  const residuals: Array<{ collection: string; remainingCount: number }> = [];
  for (const entry of SIM_CLEANUP_MANIFEST) {
    for (const target of entry.models(models)) {
      if (params.mode === "reset" && target.onReset === "reset_run_doc") {
        continue; // Run record itself is intentionally preserved on reset
      }
      const remainingCount = await target.model.countDocuments(target.buildFilter(ctx));
      if (remainingCount > 0) {
        residuals.push({ collection: target.label, remainingCount });
      }
    }
  }

  if (residuals.length > 0) {
    throw new SimulationCleanupIncompleteError(params.runUid, residuals);
  }

  return {
    mode: params.mode,
    runUid: params.runUid,
    virtualUserId: virtualUserIdStr,
    deletedCounts,
    verifiedZeroResiduals: true,
  };
}
