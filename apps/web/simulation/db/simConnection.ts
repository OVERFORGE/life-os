import mongoose, { Model } from "mongoose";
import {
  assertSimConnectionTarget,
  assertSafeSimWriteContext,
  assertValidSimMongoUri,
  connectSimDB,
  disconnectSimDB,
  ensureSimInitialCollections,
  extractSimDbNameFromUri,
  FORBIDDEN_SIM_DB_NAMES,
  getSimConnection,
  INITIAL_SIM_COLLECTIONS,
  REQUIRED_SIM_DB_NAME,
  sanitizeMongoUri,
} from "../../server/db/simConnection";

import { User } from "../../server/db/models/User";
import { DailyLog } from "../../server/db/models/DailyLog";
import { DailySession } from "../../features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "../../server/db/models/DailyCheckinScheduleModel";
import { Task } from "../../server/db/models/Task";
import { Goal } from "../../features/goals/models/Goal";
import { GoalStatsModel } from "../../server/db/models/GoalStatsModel";
import { ExecutionGraphDerivedModel } from "../../server/db/models/ExecutionGraphDerivedModel";
import { BehavioralProfile } from "../../server/db/models/BehavioralProfile";
import { BehavioralObservationModel } from "../../server/db/models/BehavioralObservationModel";
import { ObservationModel } from "../../../../packages/execution-kernel/src/server/db/models/ObservationModel";
import { CognitiveStateHistoryModel } from "../../../../packages/execution-kernel/src/server/db/models/CognitiveStateHistoryModel";
import { WorkoutSession } from "../../server/db/models/WorkoutSession";
import { StateDailySnapshotModel } from "../../server/db/models/StateDailySnapshotModel";
import { StateHistoryModel } from "../../server/db/models/StateHistoryModel";
import { LifeEraModel } from "../../server/db/models/LifeEraModel";
import { LearningParameterEventModel } from "../../server/db/models/LearningParameterEventModel";
import { CadenceProfile } from "../../server/db/models/CadenceProfile";
import { TemporalOccurrence } from "../../server/db/models/TemporalOccurrence";
import { ScheduleConflictReportModel } from "../../server/db/models/ScheduleConflictReportModel";
import { TemporalPartitionRevisionModel } from "../../server/db/models/TemporalPartitionRevisionModel";
import { OutboxEventModel } from "../../server/db/models/OutboxEventModel";
import { MutationReceiptModel } from "../../server/db/models/MutationReceiptModel";
import { ConsumerProcessingLedgerModel } from "../../server/db/models/ConsumerProcessingLedgerModel";
import { UserDeliveryJournalModel } from "../../server/db/models/UserDeliveryJournalModel";
import { UserDeliverySequenceModel } from "../../server/db/models/UserDeliverySequenceModel";
import { UserGraphRevisionModel } from "../../server/db/models/UserGraphRevisionModel";
import { PartitionLeaseModel } from "../../server/db/models/PartitionLeaseModel";
import { SimulationPersona } from "../../server/db/models/SimulationPersona";
import { SimulationRun } from "../../server/db/models/SimulationRun";
import { SimulationDaySnapshotModel } from "../../server/db/models/SimulationDaySnapshotModel";
import { PersonalMemory } from "../../../../packages/execution-kernel/src/server/db/models/PersonalMemory";
import { MemorySourceRecord } from "../../../../packages/execution-kernel/src/server/db/models/MemorySourceRecord";
import { MemoryEntityModel } from "../../../../packages/execution-kernel/src/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "../../../../packages/execution-kernel/src/server/db/models/MemoryEdgeModel";
import { PendingApprovalModel } from "../../../../packages/execution-kernel/src/server/db/models/PendingApprovalModel";
import { ExecutionTraceRecordModel } from "../../../../packages/execution-kernel/src/server/db/models/ExecutionTraceRecordModel";
import { ActionAuditRecordModel } from "../../../../packages/execution-kernel/src/server/db/models/ActionAuditRecordModel";
import { ReplaySnapshotModel } from "../../../../packages/execution-kernel/src/server/db/models/ReplaySnapshotModel";

export {
  assertSimConnectionTarget,
  assertSafeSimWriteContext,
  assertValidSimMongoUri,
  connectSimDB,
  disconnectSimDB,
  ensureSimInitialCollections,
  extractSimDbNameFromUri,
  FORBIDDEN_SIM_DB_NAMES,
  getSimConnection,
  INITIAL_SIM_COLLECTIONS,
  REQUIRED_SIM_DB_NAME,
  sanitizeMongoUri,
};

export interface SimBoundModels {
  User: Model<any>;
  DailyLog: Model<any>;
  DailySession: Model<any>;
  DailyCheckinSchedule: Model<any>;
  Task: Model<any>;
  Goal: Model<any>;
  GoalStats: Model<any>;
  ExecutionGraphDerived: Model<any>;
  BehavioralProfile: Model<any>;
  BehavioralObservation: Model<any>;
  Observation: Model<any>;
  CognitiveStateHistory: Model<any>;
  WorkoutSession: Model<any>;
  StateDailySnapshot: Model<any>;
  StateHistory: Model<any>;
  LifeEra: Model<any>;
  LearningParameterEvent: Model<any>;
  CadenceProfile: Model<any>;
  TemporalOccurrence: Model<any>;
  ScheduleConflictReport: Model<any>;
  TemporalPartitionRevision: Model<any>;
  OutboxEvent: Model<any>;
  MutationReceipt: Model<any>;
  ConsumerProcessingLedger: Model<any>;
  UserDeliveryJournal: Model<any>;
  UserDeliverySequence: Model<any>;
  UserGraphRevision: Model<any>;
  PartitionLease: Model<any>;
  SimulationPersona: Model<any>;
  SimulationRun: Model<any>;
  SimulationDaySnapshot: Model<any>;
  PersonalMemory: Model<any>;
  MemorySourceRecord: Model<any>;
  MemoryEntity: Model<any>;
  MemoryEdge: Model<any>;
  PendingApproval: Model<any>;
  ExecutionTraceRecord: Model<any>;
  ActionAuditRecord: Model<any>;
  ReplaySnapshot: Model<any>;
}

function bindModelOnConn<T extends Model<any>>(
  simConn: mongoose.Connection,
  sourceModel: T
): Model<any> {
  const modelName = sourceModel.modelName;
  return simConn.models[modelName] || simConn.model(modelName, sourceModel.schema);
}

/**
 * Binds all 24 manifest entries (all concrete pipeline + simulation models) onto `simConn`.
 * Fails closed if `simConn` is not a dedicated connection to `lifeos_simulation`.
 */
export function bindSimModels(simConn: mongoose.Connection): SimBoundModels {
  assertSimConnectionTarget(simConn);

  return {
    User: bindModelOnConn(simConn, User),
    DailyLog: bindModelOnConn(simConn, DailyLog),
    DailySession: bindModelOnConn(simConn, DailySession),
    DailyCheckinSchedule: bindModelOnConn(simConn, DailyCheckinScheduleModel),
    Task: bindModelOnConn(simConn, Task),
    Goal: bindModelOnConn(simConn, Goal),
    GoalStats: bindModelOnConn(simConn, GoalStatsModel),
    ExecutionGraphDerived: bindModelOnConn(simConn, ExecutionGraphDerivedModel),
    BehavioralProfile: bindModelOnConn(simConn, BehavioralProfile),
    BehavioralObservation: bindModelOnConn(simConn, BehavioralObservationModel),
    Observation: bindModelOnConn(simConn, ObservationModel),
    CognitiveStateHistory: bindModelOnConn(simConn, CognitiveStateHistoryModel),
    WorkoutSession: bindModelOnConn(simConn, WorkoutSession),
    StateDailySnapshot: bindModelOnConn(simConn, StateDailySnapshotModel),
    StateHistory: bindModelOnConn(simConn, StateHistoryModel),
    LifeEra: bindModelOnConn(simConn, LifeEraModel),
    LearningParameterEvent: bindModelOnConn(simConn, LearningParameterEventModel),
    CadenceProfile: bindModelOnConn(simConn, CadenceProfile),
    TemporalOccurrence: bindModelOnConn(simConn, TemporalOccurrence),
    ScheduleConflictReport: bindModelOnConn(simConn, ScheduleConflictReportModel),
    TemporalPartitionRevision: bindModelOnConn(simConn, TemporalPartitionRevisionModel),
    OutboxEvent: bindModelOnConn(simConn, OutboxEventModel),
    MutationReceipt: bindModelOnConn(simConn, MutationReceiptModel),
    ConsumerProcessingLedger: bindModelOnConn(simConn, ConsumerProcessingLedgerModel),
    UserDeliveryJournal: bindModelOnConn(simConn, UserDeliveryJournalModel),
    UserDeliverySequence: bindModelOnConn(simConn, UserDeliverySequenceModel),
    UserGraphRevision: bindModelOnConn(simConn, UserGraphRevisionModel),
    PartitionLease: bindModelOnConn(simConn, PartitionLeaseModel),
    SimulationPersona: bindModelOnConn(simConn, SimulationPersona),
    SimulationRun: bindModelOnConn(simConn, SimulationRun),
    SimulationDaySnapshot: bindModelOnConn(simConn, SimulationDaySnapshotModel),
    PersonalMemory: bindModelOnConn(simConn, PersonalMemory),
    MemorySourceRecord: bindModelOnConn(simConn, MemorySourceRecord),
    MemoryEntity: bindModelOnConn(simConn, MemoryEntityModel),
    MemoryEdge: bindModelOnConn(simConn, MemoryEdgeModel),
    PendingApproval: bindModelOnConn(simConn, PendingApprovalModel),
    ExecutionTraceRecord: bindModelOnConn(simConn, ExecutionTraceRecordModel),
    ActionAuditRecord: bindModelOnConn(simConn, ActionAuditRecordModel),
    ReplaySnapshot: bindModelOnConn(simConn, ReplaySnapshotModel),
  };
}
