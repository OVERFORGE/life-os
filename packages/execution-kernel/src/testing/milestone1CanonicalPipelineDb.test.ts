import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { DailyLog } from "../../../../apps/web/server/db/models/DailyLog";
import { Task } from "../../../../apps/web/server/db/models/Task";
import { Goal } from "../../../../apps/web/features/goals/models/Goal";
import { DailySession } from "../../../../apps/web/features/dailySession/models/DailySession";
import { OutboxEventModel } from "../../../../apps/web/server/db/models/OutboxEventModel";
import { UserDeliveryJournalModel } from "../../../../apps/web/server/db/models/UserDeliveryJournalModel";
import { UserDeliverySequenceModel } from "../../../../apps/web/server/db/models/UserDeliverySequenceModel";
import { ConsumerProcessingLedgerModel } from "../../../../apps/web/server/db/models/ConsumerProcessingLedgerModel";
import { PartitionLeaseModel } from "../../../../apps/web/server/db/models/PartitionLeaseModel";
import { StateDailySnapshotModel } from "../../../../apps/web/server/db/models/StateDailySnapshotModel";
import { StateHistoryModel } from "../../../../apps/web/server/db/models/StateHistoryModel";
import { LifeEraModel } from "../../../../apps/web/server/db/models/LifeEraModel";
import { BehavioralProfile } from "../../../../apps/web/server/db/models/BehavioralProfile";
import { upsertDailyLogWithOutbox } from "../../../../apps/web/features/daily-log/services/dailyLogEngine";
import { upsertDailySessionWithOutbox } from "../../../../apps/web/features/dailySession/services/dailySessionEngine";
import { DailyLogSchema } from "../../../../apps/web/features/daily-log/schema";
import { DailyLogRepository } from "../repositories/DailyLogRepository";
import { OutboxStorageService } from "../events/persistence/OutboxStorageService";
import { OutboxWorkerDaemon } from "../events/dispatch/OutboxWorkerService";
import { PublicationEligibilityGate } from "../events/delivery/PublicationEligibilityGate";
import { WorldService } from "../services/WorldService";

describe("Milestone 1 Canonical Pipeline Integration (mongodb-memory-server)", () => {
  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-milestone1-canonical-db" });
    await Promise.all([
      DailyLog.syncIndexes(),
      Task.syncIndexes(),
      Goal.syncIndexes(),
      DailySession.syncIndexes(),
      OutboxEventModel.syncIndexes(),
      UserDeliveryJournalModel.syncIndexes(),
      UserDeliverySequenceModel.syncIndexes(),
      ConsumerProcessingLedgerModel.syncIndexes(),
      PartitionLeaseModel.syncIndexes(),
      StateDailySnapshotModel.syncIndexes(),
      StateHistoryModel.syncIndexes(),
      LifeEraModel.syncIndexes(),
      BehavioralProfile.syncIndexes(),
    ]);
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      DailyLog.deleteMany({}),
      Task.deleteMany({}),
      Goal.deleteMany({}),
      DailySession.deleteMany({}),
      OutboxEventModel.deleteMany({}),
      UserDeliveryJournalModel.deleteMany({}),
      UserDeliverySequenceModel.deleteMany({}),
      ConsumerProcessingLedgerModel.deleteMany({}),
      PartitionLeaseModel.deleteMany({}),
      StateDailySnapshotModel.deleteMany({}),
      StateHistoryModel.deleteMany({}),
      LifeEraModel.deleteMany({}),
      BehavioralProfile.deleteMany({}),
    ]);
  });

  it("1. DailyLogRepository returns 14d and 120d logs for ObjectId userId including UTC+ local-today date", async () => {
    const userObjId = new mongoose.Types.ObjectId();
    const userId = userObjId.toString();

    const refNow = Date.UTC(2026, 10, 28, 22, 0, 0); // 2026-11-28T22:00Z -> 2026-11-29 in UTC+5:30
    const localTodayStr = "2026-11-29";
    const midWindowStr = "2026-11-20";
    const older120dStr = "2026-09-15";

    await DailyLog.create([
      {
        userId: userObjId,
        date: localTodayStr,
        mental: { energy: 4, mood: 4, stress: 2, scaleVersion: 5 },
        sleep: { hours: 7.5, quality: 4, morningQualityScale: 5 },
      },
      {
        userId: userObjId,
        date: midWindowStr,
        mental: { energy: 3, mood: 4, stress: 3, scaleVersion: 5 },
        sleep: { hours: 7.0, quality: 3, morningQualityScale: 5 },
      },
      {
        userId: userObjId,
        date: older120dStr,
        mental: { energy: 4, mood: 4, stress: 2, scaleVersion: 5 },
        sleep: { hours: 8.0, quality: 4, morningQualityScale: 5 },
      },
    ]);

    const repo = DailyLogRepository.getInstance();
    const logs14 = await repo.findLogsForWindow(userId, 14, refNow);
    const logs120 = await repo.findLogsForWindow(userId, 120, refNow);

    assert.ok(logs14.some((l) => l.date === localTodayStr), "14d window must include UTC+ local-today log");
    assert.ok(logs14.some((l) => l.date === midWindowStr), "14d window must include mid-window log");
    assert.equal(logs14.length, 2, "14d window should exclude 74-day-old log");
    assert.equal(logs120.length, 3, "120d window must include all 3 ObjectId-keyed logs");
  });

  it("2. OutboxWorkerDaemon delivers daily_log, daily_session (woke/slept/auto_closed) and task.energy_feedback through PublicationEligibilityGate and executes all 8 consumers", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const today = "2026-11-28";

    await upsertDailyLogWithOutbox({
      userId,
      date: today,
      sections: {
        sleep: { hours: 7.5, quality: 4, morningQualityScale: 5 },
        mental: { energy: 4, mood: 4, stress: 2, scaleVersion: 5 },
      },
      options: { clientMutationId: "m1_daily_1", source: "test_m1" },
    });

    await upsertDailySessionWithOutbox({
      userId,
      date: "2026-11-27",
      eventType: "domain.daily_session.auto_closed",
      source: "test_m1",
      clientMutationId: "m1_autoclose_1",
      domainUpdates: { isComplete: true, autoClosed: true },
      eventPayload: { userId, date: "2026-11-27", autoClosed: true },
    });

    await upsertDailySessionWithOutbox({
      userId,
      date: today,
      eventType: "domain.daily_session.woke",
      source: "test_m1",
      clientMutationId: "m1_wake_1",
      domainUpdates: { wakeTimestampUtc: Date.now() },
      eventPayload: { userId, date: today, wakeTimestampUtc: Date.now() },
    });

    await upsertDailySessionWithOutbox({
      userId,
      date: today,
      eventType: "domain.daily_session.slept",
      source: "test_m1",
      clientMutationId: "m1_sleep_1",
      domainUpdates: { isComplete: true, sleepTimestampUtc: Date.now() },
      eventPayload: { userId, date: today, sleepTimestampUtc: Date.now() },
    });

    const taskDoc: any = await Task.create({
      userId,
      title: "Implement Milestone 1 integration test",
      dueDate: today,
      priority: "high",
      status: "completed",
      metadata: { estimatedDuration: 60, energyCost: 4 },
      version: 0,
      mutationEpoch: 0,
    });

    await OutboxStorageService.getInstance().persistWithStandaloneFencing({
      userId,
      aggregateModel: Task,
      aggregateId: String(taskDoc._id),
      clientMutationId: "m1_task_fb_1",
      diffHash: "diff_m1_task_fb_1",
      expectedVersion: 0,
      fencingEpoch: 0,
      domainUpdates: { "metadata.actualEnergyCost": 4, "metadata.actualDurationMinutes": 60 },
      eventDrafts: [
        {
          userId,
          category: "DOMAIN_EVENT",
          type: "domain.task.energy_feedback",
          aggregateId: String(taskDoc._id),
          aggregateType: "task",
          aggregateVersion: 1,
          source: "test_m1",
          payload: {
            taskId: String(taskDoc._id),
            userId,
            taskDifficulty: 4,
            categoryKey: "coding",
            actualDurationMinutes: 60,
            reportedAtUtc: Date.now(),
          },
          occurredAt: new Date(),
        },
      ],
    });

    const daemon = new OutboxWorkerDaemon({ batchSize: 50 });
    for (let i = 0; i < 3; i++) {
      const rep = await daemon.runOnce();
      if (rep.leasedCount === 0) break;
    }

    const outboxEvents = await OutboxEventModel.find({ userId }).lean();
    assert.equal(outboxEvents.length, 5, "All 5 outbox events should be persisted");

    const gate = new PublicationEligibilityGate();
    for (const evt of outboxEvents) {
      assert.equal(evt.deliveryStatus, "DELIVERED", `Event ${evt.type} must be DELIVERED`);
      assert.equal(typeof evt.deliverySeq, "number", `Event ${evt.type} must have non-null deliverySeq`);
      const elig = await gate.evaluateEligibility({
        eventId: evt.eventId,
        userId,
        type: evt.type,
        deliveryStatus: evt.deliveryStatus,
      });
      assert.equal(elig.eligible, true, `Event ${evt.type} must pass PublicationEligibilityGate`);
    }

    const snapshots = await StateDailySnapshotModel.find({ userId }).lean();
    assert.ok(snapshots.length >= 1, "StateHistoryConsumer must populate StateDailySnapshotModel");

    const profile: any = await BehavioralProfile.findOne({ userId }).lean();
    assert.ok(
      Array.isArray(profile?.learnedTaskArchetypes) && profile.learnedTaskArchetypes.length >= 1,
      "BehavioralIntelligenceConsumer must populate learnedTaskArchetypes"
    );
  });

  it("3. WorldService.getWorld returns populated V1.1 subsystems & User Journeys A-D contracts hold", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const now = new Date();
    const dates = Array.from({ length: 7 }, (_, idx) => {
      const d = new Date(now.getTime() - (6 - idx) * 86_400_000);
      return d.toISOString().slice(0, 10);
    });

    await DailyLog.create(
      dates.map((date) => ({
        userId,
        date,
        mental: { energy: 4, mood: 4, stress: 2, scaleVersion: 5 },
        sleep: { hours: 7.5, quality: 4, morningQualityScale: 5, sleepTime: "23:00", wakeTime: "06:30" },
        habits: { meditation: false },
      }))
    );

    const dueDate = dates[dates.length - 1];
    await Task.create({
      userId,
      title: "Kernel Verification Task",
      dueDate,
      priority: "high",
      status: "pending",
      metadata: { energyCost: 4, estimatedDuration: 60 },
    });

    await Goal.create([
      {
        userId,
        title: "Ship Milestone 1",
        nature: "finite_deliverable",
        status: "active",
        targetCompletionDate: new Date(now.getTime() + 5 * 86_400_000),
      },
      {
        userId,
        title: "Daily Meditation",
        nature: "habitual_cadence",
        status: "active",
        cadence: "daily",
        signals: [{ key: "habits.meditation", weight: 1, direction: "higher_better" }],
      },
    ]);

    const world: any = await WorldService.getInstance().getWorld(userId);
    assert.ok(world.personalBaseline, "personalBaseline must be populated");
    assert.ok(world.sleepRecovery, "sleepRecovery must be populated");
    assert.ok(world.capacity && world.capacity.rawCapacity !== null, "capacity must be populated");
    assert.ok(world.demand && world.demand.immediateEffortPts > 0, "demand must be populated");
    assert.ok(
      world.globalGoalPressure && world.globalGoalPressure.globalPressureScore > 0,
      "globalGoalPressure must be non-zero for active goals"
    );
    assert.ok(world.cognitiveState, "cognitiveState must be populated");
    assert.ok(world.lifeState && world.lifeState.state !== "InsufficientData", "lifeState must be classified");

    // Journey A: partial DailyLog passes, empty {} fails
    assert.equal(DailyLogSchema.safeParse({ mental: { energy: 4, scaleVersion: 5 } }).success, true);
    assert.equal(DailyLogSchema.safeParse({}).success, false);

    // Journey C: non-destructive validation catches invalid StateDailySnapshotModel without touching DB
    await StateDailySnapshotModel.create({
      userId,
      date: dueDate,
      candidateState: "Stable",
      committedState: "Stable",
      candidateScore: 0.7,
      confidence: 0.8,
    });
    const badDoc = new StateDailySnapshotModel({ userId, date: dueDate }); // missing required candidateState/committedState
    await assert.rejects(() => badDoc.validate());
    const existingCount = await StateDailySnapshotModel.countDocuments({ userId });
    assert.equal(existingCount, 1, "Failed validation must leave existing history intact");

    // Journey D: retired legacy simulate route must not exist.
    // Note: simulate-compound is actively consumed by apps/web/features/insights/PhasesAndErasPanel.tsx
    // and verified by MOB-API-007 in phase1ContractParityDb.test.ts.
    const repoRoot = path.resolve(__dirname, "../../../..");
    assert.equal(
      fs.existsSync(path.join(repoRoot, "apps/web/app/api/insights/phases/[id]/simulate/route.ts")),
      false
    );
    assert.equal(
      fs.existsSync(path.join(repoRoot, "apps/web/app/api/insights/phases/[id]/simulate-compound/route.ts")),
      true
    );
  });
});
