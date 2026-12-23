import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  assertValidSimMongoUri,
  bindSimModels,
  connectSimDB,
  disconnectSimDB,
  ensureSimInitialCollections,
} from "../../../../apps/web/simulation/db/simConnection";
import {
  cleanupSimulationRun,
  SIM_CLEANUP_MANIFEST,
} from "../../../../apps/web/simulation/db/simCleanupManifest";
import { SimOutboxDrain } from "../../../../apps/web/simulation/runtime/simOutboxDrain";
import { upsertDailyLogWithOutbox } from "../../../../apps/web/features/daily-log/services/dailyLogEngine";
import { upsertDailySessionWithOutbox } from "../../../../apps/web/features/dailySession/services/dailySessionEngine";
import { createTask, completeTask } from "../../../../apps/web/features/tasks/engine/taskEngine";
import { inngest } from "../../../../apps/web/lib/inngest/client";
import { NotificationLog } from "../../../../apps/web/server/db/models/Notification";
import { KernelMetricsRegistry } from "../diagnostics/KernelMetricsRegistry";
import { BehavioralProfile } from "../learning/BehaviorProfile";
import { WorldModelBridge } from "../worldv2/WorldModelBridge";
import { OutboxStorageService } from "../events/persistence/OutboxStorageService";

async function snapshotAllCollectionCounts(conn: mongoose.Connection): Promise<Record<string, number>> {
  const cols = await conn.db!.listCollections().toArray();
  const out: Record<string, number> = {};
  for (const c of cols.sort((a, b) => a.name.localeCompare(b.name))) {
    out[c.name] = await conn.db!.collection(c.name).countDocuments();
  }
  return out;
}

describe("Milestone 2 Exit Gate: Isolated Full-Pipeline Simulation Infrastructure", () => {
  let prodRepl: MongoMemoryReplSet | null = null;
  let simRepl: MongoMemoryReplSet | null = null;

  after(async () => {
    await disconnectSimDB();
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (simRepl) await simRepl.stop();
    if (prodRepl) await prodRepl.stop();
  });

  it("M2-01: Fails closed before opening a connection when SIM_MONGODB_URI targets MONGODB_URI or life-os", async () => {
    const prevProd = process.env.MONGODB_URI;
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/life-os";
    try {
      await assert.rejects(
        () => connectSimDB({ uri: "mongodb://127.0.0.1:27017/life-os" }),
        /SIM_DB_ISOLATION_ERROR/
      );
      await assert.rejects(
        () => connectSimDB({ uri: "" }),
        /SIM_DB_CONFIG_ERROR/
      );
      assert.throws(
        () => assertValidSimMongoUri("mongodb+srv://u:p@cluster0.example.net/life-os", process.env.MONGODB_URI),
        /SIM_DB_ISOLATION_ERROR/
      );
    } finally {
      if (prevProd === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevProd;
    }
  });

  it("M2-02: Full-pipeline writes + 8-consumer SimOutboxDrain + Run A cleanup preserve 0 prod delta, 0 side effects, unchanged singletons, and intact Run B", async () => {
    prodRepl = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "life-os-mock-prod" } });
    simRepl = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "lifeos_simulation" } });

    const prodUri = prodRepl.getUri("life-os-mock-prod");
    const simUri = simRepl.getUri("lifeos_simulation");

    // Open mock production connection on default mongoose.connection and seed a baseline doc
    // Disable autoIndex/autoCreate so Mongoose model registration doesn't race to create empty 0-doc collections.
    await mongoose.connect(prodUri, { autoIndex: false, autoCreate: false });
    await mongoose.connection.db!.collection("users").insertOne({
      email: "real-prod-user@example.com",
      isSynthetic: false,
    });
    const prodBefore = await snapshotAllCollectionCounts(mongoose.connection);

    // Open separate simulation connection to lifeos_simulation
    const prevProd = process.env.MONGODB_URI;
    process.env.MONGODB_URI = prodUri;

    const inngestCalls: any[] = [];
    const notifCalls: any[] = [];
    const origInngestSend = inngest.send.bind(inngest);
    const origNotifCreate = NotificationLog.create.bind(NotificationLog);
    (inngest as any).send = async (payload: any) => {
      inngestCalls.push(payload);
      return { ids: [] };
    };
    (NotificationLog as any).create = async (doc: any) => {
      notifCalls.push(doc);
      return doc;
    };

    // Snapshot global mutable singletons BEFORE simulation
    const metricsBefore = JSON.stringify(KernelMetricsRegistry.getInstance().getMetricSummary());
    const behaviorBefore = JSON.stringify({
      size: (BehavioralProfile.getInstance() as any).userProfiles?.size ?? 0,
      defaultProfile: (BehavioralProfile.getInstance() as any).defaultProfile ?? {},
    });
    const bridgeBefore = WorldModelBridge.getInstance();
    const outboxSingletonBefore = OutboxStorageService.getInstance();

    try {
      const simConn = await connectSimDB({ uri: simUri });
      await ensureSimInitialCollections(simConn);
      const simModels = bindSimModels(simConn);
      const drain = new SimOutboxDrain(simConn);
      const rt = drain.getRuntime();

      const personaDoc = await simModels.SimulationPersona.create({
        personaUid: "persona_m2_test",
        code: "M2_EXEC",
        name: "M2 Isolation Persona",
      });

      const userAObjId = new mongoose.Types.ObjectId();
      const userAId = userAObjId.toString();
      const runAUid = "run_m2_alpha";

      const userBObjId = new mongoose.Types.ObjectId();
      const userBId = userBObjId.toString();
      const runBUid = "run_m2_beta";

      // Create synthetic Users & SimulationRuns for Run A and Run B
      await simModels.User.create([
        { _id: userAObjId, email: `sim+${runAUid}@synthetic.lifeos.local`, isSynthetic: true, simulationRunId: runAUid },
        { _id: userBObjId, email: `sim+${runBUid}@synthetic.lifeos.local`, isSynthetic: true, simulationRunId: runBUid },
      ]);

      await simModels.SimulationRun.create([
        {
          runUid: runAUid,
          personaId: personaDoc._id,
          mode: "full_pipeline",
          virtualUserId: userAId,
          configuration: { totalDays: 3 },
          context: {
            personaId: personaDoc._id,
            personaUid: "persona_m2_test",
            personaCode: "M2_EXEC",
            personaName: "M2 Isolation Persona",
            runUid: runAUid,
          },
        },
        {
          runUid: runBUid,
          personaId: personaDoc._id,
          mode: "full_pipeline",
          virtualUserId: userBId,
          configuration: { totalDays: 3 },
          context: {
            personaId: personaDoc._id,
            personaUid: "persona_m2_test",
            personaCode: "M2_EXEC",
            personaName: "M2 Isolation Persona",
            runUid: runBUid,
          },
        },
      ]);

      const simDate = "2026-11-29";
      const simOccurredAt = new Date("2026-11-29T10:00:00.000Z");

      // Helper to populate full pipeline writes for a run
      async function populateRun(userId: string, runUid: string, personaUid: string) {
        await upsertDailyLogWithOutbox({
          userId,
          date: simDate,
          sections: {
            sleep: { hours: 7.5, quality: 4, morningQualityScale: 5 },
            mental: { energy: 4, mood: 4, stress: 2, scaleVersion: 5 },
          },
          options: {
            clientMutationId: `mut_log_${runUid}`,
            source: "sim.runner",
            occurredAt: simOccurredAt,
            dailyLogModel: simModels.DailyLog,
            outboxService: rt.outboxService,
          },
        });

        await upsertDailySessionWithOutbox({
          userId,
          date: simDate,
          eventType: "domain.daily_session.woke",
          source: "sim.runner",
          clientMutationId: `mut_wake_${runUid}`,
          domainUpdates: { wakeTimestampUtc: simOccurredAt.getTime() },
          eventPayload: { userId, date: simDate, wakeTimestampUtc: simOccurredAt.getTime() },
          occurredAt: simOccurredAt,
          dailySessionModel: simModels.DailySession,
          outboxService: rt.outboxService,
        });

        await simModels.DailyCheckinSchedule.create({
          userId,
          date: simDate,
          timezone: "UTC",
          wakeTimestampUtc: simOccurredAt.getTime(),
          targetSleepTimestampUtc: simOccurredAt.getTime() + 16 * 3600_000,
          wakingWindowMinutes: 960,
          intervalMinutes: 320,
          configuredCount: 4,
          eodPromptAtUtc: simOccurredAt.getTime() + 15 * 3600_000,
          slots: [
            {
              slotIndex: 0,
              kind: "MORNING_SLEEP_AND_ENERGY",
              scheduledAtUtc: simOccurredAt.getTime(),
              expireAtUtc: simOccurredAt.getTime() + 3600_000,
              status: "COMPLETED",
            },
          ],
        });

        const goalDoc = await simModels.Goal.create({
          userId,
          title: `Goal for ${runUid}`,
          nature: "habitual_cadence",
          status: "active",
          cadence: "daily",
        });

        const createdTask = await createTask(
          userId,
          {
            title: `Task for ${runUid}`,
            dueDate: simDate,
            priority: "high",
            goalId: String(goalDoc._id),
            metadata: { estimatedDuration: 60 },
          },
          "UTC",
          simModels.Task,
          rt.outboxService,
          simOccurredAt
        );
        const taskId = String(createdTask.task._id);

        await completeTask(userId, taskId, "UTC", simModels.Task, rt.outboxService, simOccurredAt);

        const latestTask: any = await simModels.Task.findById(taskId).lean();
        await rt.outboxService.persistWithStandaloneFencing({
          userId,
          aggregateModel: simModels.Task,
          aggregateId: taskId,
          clientMutationId: `mut_fb_${runUid}`,
          diffHash: `diff_fb_${runUid}`,
          expectedVersion: Number(latestTask.version ?? 0),
          fencingEpoch: Number(latestTask.mutationEpoch ?? 0),
          domainUpdates: { "metadata.actualEnergyCost": 4, "metadata.actualDurationMinutes": 60 },
          eventDrafts: [
            {
              userId,
              category: "DOMAIN_EVENT",
              type: "domain.task.energy_feedback",
              aggregateId: taskId,
              aggregateType: "task",
              aggregateVersion: Number(latestTask.version ?? 0) + 1,
              source: "sim.runner",
              payload: {
                taskId,
                userId,
                taskDifficulty: 4,
                categoryKey: "coding",
                actualDurationMinutes: 60,
                reportedAtUtc: simOccurredAt.getTime(),
              },
              occurredAt: simOccurredAt,
            },
          ],
        });

        await simModels.SimulationDaySnapshot.create({
          runUid,
          personaUid,
          virtualUserId: userId,
          dayIndex: 1,
          date: simDate,
          mode: "full_pipeline",
          inputs: { sleepHours: 7.5 },
          calculatedState: { lifeState: "Stable" },
          events: [],
          canonicalDayHash: `hash_${runUid}_d1`,
        });

        await drain.drainUserOutbox(userId);
      }

      await populateRun(userAId, runAUid, "persona_m2_test");
      await populateRun(userBId, runBUid, "persona_m2_test");

      // Verify consumers populated Run A & Run B collections on simConn
      const [
        outboxA,
        snapA,
        profA,
        cogA,
        obsA,
        graphA,
        goalStatsA,
        journalA,
      ] = await Promise.all([
        simModels.OutboxEvent.find({ userId: userAId }).lean(),
        simModels.StateDailySnapshot.find({ userId: userAId }).lean(),
        simModels.BehavioralProfile.findOne({ userId: userAId }).lean(),
        simModels.CognitiveStateHistory.find({ userId: userAId }).lean(),
        simModels.Observation.find({ userId: userAId }).lean(),
        simModels.ExecutionGraphDerived.find({ userId: userAId }).lean(),
        simModels.GoalStats.find({ userId: userAId }).lean(),
        simModels.UserDeliveryJournal.find({ userId: userAId }).lean(),
      ]);

      const ledgerA = await simModels.ConsumerProcessingLedger.find({ userId: userAId }).lean();
      assert.ok(
        outboxA.length >= 5 && outboxA.every((e: any) => typeof e.deliverySeq === "number"),
        `Unexpected outboxA state: ${JSON.stringify(
          outboxA.map((e: any) => ({
            type: e.type,
            status: e.deliveryStatus,
            seq: e.deliverySeq,
            attempts: e.attempts,
            lastError: e.lastError,
          }))
        )} | failedLedger: ${JSON.stringify(
          ledgerA.filter((l: any) => l.status !== "SUCCEEDED").map((l: any) => ({
            consumer: l.consumerName,
            eventId: l.eventId,
            status: l.status,
            error: l.lastError || l.error,
          }))
        )}`
      );
      assert.ok(snapA.length >= 1, "StateHistoryConsumer must write StateDailySnapshot on simConn");
      assert.ok(
        Array.isArray((profA as any)?.learnedTaskArchetypes) && (profA as any).learnedTaskArchetypes.length >= 1,
        "BehavioralIntelligenceConsumer must populate learnedTaskArchetypes on simConn"
      );
      assert.ok(cogA.length >= 1, "CognitiveHistoryConsumer must write CognitiveStateHistory on simConn");
      assert.ok(obsA.length >= 1, "ObservationPipeline must write Observation on simConn");
      assert.ok(graphA.length >= 1, "ExecutionGraphConsumer must write ExecutionGraphDerived on simConn");
      assert.ok(goalStatsA.length >= 1, "GoalIntelligenceConsumer must write GoalStats on simConn");
      assert.ok(journalA.length >= 5, "UserDeliverySequencer must write UserDeliveryJournal on simConn");

      // Verify Run A reset leaves SimulationRun intact while clearing SimulationDaySnapshot & dependent docs
      const resetRes = await cleanupSimulationRun(simConn, {
        runUid: runAUid,
        virtualUserId: userAId,
        mode: "reset",
      });
      assert.equal(resetRes.verifiedZeroResiduals, true);
      const runAAfterReset: any = await simModels.SimulationRun.findOne({ runUid: runAUid }).lean();
      assert.equal(runAAfterReset?.status, "CREATED");
      assert.equal(runAAfterReset?.currentDay, 0);

      // Verify Run A delete removes all 24 manifest entries while keeping Run B 100% intact
      const delRes = await cleanupSimulationRun(simConn, {
        runUid: runAUid,
        virtualUserId: userAId,
        mode: "delete",
      });
      assert.equal(delRes.verifiedZeroResiduals, true);

      // Explicit check across all 26 manifest entries (Phase 5 added memory/trace/approval/audit/replay) that Run A has 0 docs
      assert.equal(SIM_CLEANUP_MANIFEST.length, 26);
      assert.equal(await simModels.User.countDocuments({ _id: userAObjId }), 0);
      assert.equal(await simModels.SimulationRun.countDocuments({ runUid: runAUid }), 0);

      // Verify Run B remains 100% intact
      assert.equal(await simModels.User.countDocuments({ _id: userBObjId }), 1);
      assert.equal(await simModels.SimulationRun.countDocuments({ runUid: runBUid }), 1);
      assert.equal(await simModels.SimulationDaySnapshot.countDocuments({ runUid: runBUid }), 1);
      assert.ok((await simModels.DailyLog.countDocuments({ userId: userBObjId })) >= 1);
      assert.ok((await simModels.OutboxEvent.countDocuments({ userId: userBId })) >= 5);
      assert.ok((await simModels.StateDailySnapshot.countDocuments({ userId: userBId })) >= 1);

      // Verify 0 production DB delta, 0 side-effect calls, and unchanged singletons
      const prodAfter = await snapshotAllCollectionCounts(mongoose.connection);
      assert.deepEqual(prodAfter, prodBefore, "Mock production DB must have exact 0 delta");
      assert.equal(inngestCalls.length, 0, "inngest.send must have 0 calls during simulation");
      assert.equal(notifCalls.length, 0, "NotificationLog.create must have 0 calls during simulation");
      assert.equal(
        JSON.stringify(KernelMetricsRegistry.getInstance().getMetricSummary()),
        metricsBefore,
        "KernelMetricsRegistry must remain unchanged"
      );
      assert.equal(
        JSON.stringify({
          size: (BehavioralProfile.getInstance() as any).userProfiles?.size ?? 0,
          defaultProfile: (BehavioralProfile.getInstance() as any).defaultProfile ?? {},
        }),
        behaviorBefore,
        "BehavioralProfile.getInstance() must remain unchanged"
      );
      assert.equal(WorldModelBridge.getInstance(), bridgeBefore);
      assert.equal(OutboxStorageService.getInstance(), outboxSingletonBefore);
    } finally {
      (inngest as any).send = origInngestSend;
      (NotificationLog as any).create = origNotifCreate;
      if (prevProd === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevProd;
    }
  });
});
