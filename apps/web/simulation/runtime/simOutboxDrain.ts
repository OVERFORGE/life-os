import mongoose from "mongoose";
import {
  assertSafeSimWriteContext,
  bindSimModels,
  SimBoundModels,
} from "../db/simConnection";

import { OutboxStorageService } from "../../../../packages/execution-kernel/src/events/persistence/OutboxStorageService";
import { DurableOutboxDispatcher } from "../../../../packages/execution-kernel/src/events/dispatch/DurableOutboxDispatcher";
import { WorkerLeaseManager } from "../../../../packages/execution-kernel/src/events/dispatch/WorkerLeaseManager";
import { ConsumerRegistry } from "../../../../packages/execution-kernel/src/events/consumers/ConsumerRegistry";
import { PublicationEligibilityGate } from "../../../../packages/execution-kernel/src/events/delivery/PublicationEligibilityGate";
import { UserDeliverySequencer } from "../../../../packages/execution-kernel/src/events/delivery/UserDeliverySequencer";

import { GoalIntelligenceConsumer } from "../../../../packages/execution-kernel/src/events/consumers/GoalIntelligenceConsumer";
import { ExecutionGraphConsumer } from "../../../../packages/execution-kernel/src/events/consumers/ExecutionGraphConsumer";
import { TemporalConflictConsumer } from "../../../../packages/execution-kernel/src/events/consumers/TemporalConflictConsumer";
import { PhysicalReadinessConsumer } from "../../../../packages/execution-kernel/src/events/consumers/PhysicalReadinessConsumer";
import { CadenceLearningConsumer } from "../../../../packages/execution-kernel/src/events/consumers/CadenceLearningConsumer";
import { BehavioralIntelligenceConsumer } from "../../../../packages/execution-kernel/src/events/consumers/BehavioralIntelligenceConsumer";
import { CognitiveHistoryConsumer } from "../../../../packages/execution-kernel/src/events/consumers/CognitiveHistoryConsumer";
import { StateHistoryConsumer } from "../../../../packages/execution-kernel/src/events/consumers/StateHistoryConsumer";
import { MemoryEvidenceConsumer } from "../../../../packages/execution-kernel/src/events/consumers/MemoryEvidenceConsumer";

import { DailyLogRepository } from "../../../../packages/execution-kernel/src/repositories/DailyLogRepository";
import { TaskRepository } from "../../../../packages/execution-kernel/src/repositories/TaskRepository";
import { GoalRepository } from "../../../../packages/execution-kernel/src/repositories/GoalRepository";
import { EraRepository } from "../../../../packages/execution-kernel/src/repositories/EraRepository";
import { ObservationPipeline } from "../../../../packages/execution-kernel/src/telemetry/pipeline/ObservationPipeline";
import { TelemetryIngestionService } from "../../../../packages/execution-kernel/src/telemetry/TelemetryIngestionService";
import { BehavioralProfileRepository } from "../../../../packages/execution-kernel/src/learning/BehavioralProfileRepository";
import { CadenceProfileRepository } from "../../../../packages/execution-kernel/src/temporal/cadence/CadenceProfileRepository";
import { CadenceLearningEngine } from "../../../../packages/execution-kernel/src/temporal/cadence/CadenceLearningEngine";
import { CognitiveStateEngine } from "../../../../packages/execution-kernel/src/worldv2/CognitiveStateEngine";
import { WorldModelV2 } from "../../../../packages/execution-kernel/src/worldv2/WorldModelV2";

export interface SimPipelineRuntime {
  simConn: mongoose.Connection;
  models: SimBoundModels;
  outboxService: OutboxStorageService;
  dailyLogRepo: DailyLogRepository;
  taskRepo: TaskRepository;
  goalRepo: GoalRepository;
  eraRepo: EraRepository;
  observationPipeline: ObservationPipeline;
  telemetryIngestionService: TelemetryIngestionService;
  behavioralProfileRepo: BehavioralProfileRepository;
  cadenceProfileRepo: CadenceProfileRepository;
  worldModel: WorldModelV2;
  consumerRegistry: ConsumerRegistry;
  leaseManager: WorkerLeaseManager;
  dispatcher: DurableOutboxDispatcher;
  eligibilityGate: PublicationEligibilityGate;
  deliverySequencer: UserDeliverySequencer;
}

export interface SimDrainReport {
  cycles: number;
  totalDispatched: number;
  totalSucceeded: number;
  totalFailed: number;
  totalDeadLetter: number;
  sequencedCount: number;
}

/**
 * Instantiates a completely isolated, per-run simulation pipeline runtime bound ONLY to `simConn`.
 * Zero `.getInstance()` singletons, zero `postCommitHook`/Inngest, zero `SSEConnectionManager`, zero `NotificationLog`.
 */
export function createSimPipelineRuntime(
  simConn: mongoose.Connection,
  options?: { batchSize?: number }
): SimPipelineRuntime {
  assertSafeSimWriteContext(simConn);
  const models = bindSimModels(simConn);

  const outboxService = new OutboxStorageService({
    outboxModel: models.OutboxEvent,
    receiptModel: models.MutationReceipt,
    userGraphRevisionModel: models.UserGraphRevision,
    postCommitHook: undefined,
  });

  const dailyLogRepo = new DailyLogRepository({ dailyLogModel: models.DailyLog });
  const taskRepo = new TaskRepository({ taskModel: models.Task });
  const goalRepo = new GoalRepository({
    goalModel: models.Goal,
    goalStatsModel: models.GoalStats,
  });
  const eraRepo = new EraRepository({ eraModel: models.LifeEra });
  const observationPipeline = new ObservationPipeline({
    observationModel: models.Observation,
  });

  const telemetryIngestionService = new TelemetryIngestionService({
    dailyLogRepo,
    taskRepo,
    goalRepo,
    eraRepo,
    observationPipeline,
  });

  const behavioralProfileRepo = new BehavioralProfileRepository({
    observationModel: models.BehavioralObservation,
    profileModel: models.BehavioralProfile,
  });

  const cadenceProfileRepo = new CadenceProfileRepository({
    cadenceProfileModel: models.CadenceProfile,
  });

  const cadenceLearningEngine = new CadenceLearningEngine();
  const cognitiveStateEngine = new CognitiveStateEngine();
  const worldModel = new WorldModelV2();

  const consumerRegistry = new ConsumerRegistry({
    ledgerModel: models.ConsumerProcessingLedger,
  });

  consumerRegistry.register(
    new GoalIntelligenceConsumer({
      goalStatsModel: models.GoalStats,
      goalModel: models.Goal,
      taskModel: models.Task,
    })
  );
  consumerRegistry.register(
    new ExecutionGraphConsumer({
      graphDerivedModel: models.ExecutionGraphDerived,
      taskModel: models.Task,
    })
  );
  consumerRegistry.register(
    new TemporalConflictConsumer({
      conflictReportModel: models.ScheduleConflictReport,
      occurrenceModel: models.TemporalOccurrence,
    })
  );
  consumerRegistry.register(
    new PhysicalReadinessConsumer({
      dailyLogModel: models.DailyLog,
      workoutSessionModel: models.WorkoutSession,
      observationPipeline,
    })
  );
  consumerRegistry.register(
    new CadenceLearningConsumer({
      learningEngine: cadenceLearningEngine,
      cadenceRepository: cadenceProfileRepo,
    })
  );
  consumerRegistry.register(
    new BehavioralIntelligenceConsumer({
      profileRepository: behavioralProfileRepo,
      profileModel: models.BehavioralProfile,
    })
  );
  consumerRegistry.register(
    new CognitiveHistoryConsumer({
      cognitiveHistoryModel: models.CognitiveStateHistory,
      dailyLogModel: models.DailyLog,
      cognitiveStateEngine,
      observationPipeline,
    })
  );
  consumerRegistry.register(
    new StateHistoryConsumer({
      dailySnapshotModel: models.StateDailySnapshot,
      stateHistoryModel: models.StateHistory,
      lifeEraModel: models.LifeEra,
      telemetryIngestionService,
      worldModel,
    })
  );
  consumerRegistry.register(
    new MemoryEvidenceConsumer({
      sourceRecordModel: models.MemorySourceRecord,
      personalMemoryModel: models.PersonalMemory,
      entityModel: models.MemoryEntity,
      edgeModel: models.MemoryEdge,
    })
  );

  const leaseManager = new WorkerLeaseManager({
    outboxModel: models.OutboxEvent,
    partitionModel: models.PartitionLease,
    ledgerModel: models.ConsumerProcessingLedger,
  });

  const dispatcher = new DurableOutboxDispatcher({
    batchSize: options?.batchSize ?? 50,
    leaseManager,
    consumerHandler: consumerRegistry.createDispatchHandler(),
  });

  const eligibilityGate = new PublicationEligibilityGate({
    ledgerModel: models.ConsumerProcessingLedger,
    outboxModel: models.OutboxEvent,
  });

  const deliverySequencer = new UserDeliverySequencer({
    leaseManager,
    sequenceModel: models.UserDeliverySequence,
    journalModel: models.UserDeliveryJournal,
    outboxModel: models.OutboxEvent,
    gate: eligibilityGate,
  });

  return {
    simConn,
    models,
    outboxService,
    dailyLogRepo,
    taskRepo,
    goalRepo,
    eraRepo,
    observationPipeline,
    telemetryIngestionService,
    behavioralProfileRepo,
    cadenceProfileRepo,
    worldModel,
    consumerRegistry,
    leaseManager,
    dispatcher,
    eligibilityGate,
    deliverySequencer,
  };
}

export class SimOutboxDrain {
  private readonly runtime: SimPipelineRuntime;

  constructor(simConn: mongoose.Connection, options?: { batchSize?: number }) {
    this.runtime = createSimPipelineRuntime(simConn, options);
  }

  public getRuntime(): SimPipelineRuntime {
    return this.runtime;
  }

  /**
   * Drains all pending outbox events for `userId` through all 9 canonical consumers
   * and sequences delivery journals strictly on `simConn` (zero SSE/Inngest/notifications).
   */
  public async drainUserOutbox(
    userId: string,
    options?: { maxCycles?: number; legacyCutoffAt?: Date }
  ): Promise<SimDrainReport> {
    assertSafeSimWriteContext(this.runtime.simConn);

    const maxCycles = options?.maxCycles ?? 10;
    const legacyCutoffAt = options?.legacyCutoffAt ?? new Date(0);

    let cycles = 0;
    let totalDispatched = 0;
    let totalSucceeded = 0;
    let totalFailed = 0;
    let totalDeadLetter = 0;

    for (let i = 0; i < maxCycles; i++) {
      const report = await this.runtime.dispatcher.executeCycle();
      cycles++;
      totalDispatched += report.leasedCount;
      totalSucceeded += report.succeededCount;
      totalFailed += report.failedCount;
      totalDeadLetter += report.deadLetterCount;
      if (report.leasedCount === 0) {
        break;
      }
    }

    const seqReport = await this.runtime.deliverySequencer.sequenceAndPublishUserBatch(
      userId,
      this.runtime.dispatcher.getWorkerId(),
      { minOccurredAt: legacyCutoffAt }
    );

    return {
      cycles,
      totalDispatched,
      totalSucceeded,
      totalFailed,
      totalDeadLetter,
      sequencedCount: seqReport.sequencedCount,
    };
  }
}
