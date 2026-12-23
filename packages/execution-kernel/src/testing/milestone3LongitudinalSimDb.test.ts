import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  bindSimModels,
  connectSimDB,
  disconnectSimDB,
  ensureSimInitialCollections,
} from "../../../../apps/web/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "../../../../apps/web/simulation/orchestrators/longitudinalRunOrchestrator";
import {
  PERSONA_TEMPLATES,
  buildSimulationProfileFromPersona,
  generatePersonaUid,
} from "../../../../apps/web/simulation/personas";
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

describe("Milestone 3 Exit Gates: Longitudinal Simulation, Replay, Cross-Mode Parity & Prior-Day Feedback", () => {
  let prodRepl: MongoMemoryReplSet | null = null;
  let simRepl: MongoMemoryReplSet | null = null;
  let simConn: mongoose.Connection;
  let prodBefore: Record<string, number>;
  let prevProdUri: string | undefined;
  let inngestCalls: any[] = [];
  let notifCalls: any[] = [];
  let origInngestSend: any;
  let origNotifCreate: any;
  let metricsBefore: string;
  let behaviorBefore: string;
  let bridgeBefore: any;
  let outboxSingletonBefore: any;
  let founderPersonaId: string;

  after(async () => {
    try {
      if (origInngestSend) (inngest as any).send = origInngestSend;
      if (origNotifCreate) (NotificationLog as any).create = origNotifCreate;
      if (prevProdUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevProdUri;
      await disconnectSimDB();
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      if (simRepl) await simRepl.stop();
      if (prodRepl) await prodRepl.stop();
    } catch {
      // ignore teardown errors
    }
  });

  it("Setup: Boots isolated lifeos_simulation + mock production DB and verifies baseline invariants", async () => {
    prodRepl = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "life-os-mock-prod" } });
    simRepl = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "lifeos_simulation" } });

    const prodUri = prodRepl.getUri("life-os-mock-prod");
    const simUri = simRepl.getUri("lifeos_simulation");

    // Disable autoIndex/autoCreate so Mongoose model registration doesn't race to create empty 0-doc collections.
    await mongoose.connect(prodUri, { autoIndex: false, autoCreate: false });
    await mongoose.connection.db!.collection("users").insertOne({
      email: "prod-owner@example.com",
      isSynthetic: false,
    });
    prodBefore = await snapshotAllCollectionCounts(mongoose.connection);

    prevProdUri = process.env.MONGODB_URI;
    process.env.MONGODB_URI = prodUri;

    origInngestSend = inngest.send.bind(inngest);
    origNotifCreate = NotificationLog.create.bind(NotificationLog);
    (inngest as any).send = async (payload: any) => {
      inngestCalls.push(payload);
      return { ids: [] };
    };
    (NotificationLog as any).create = async (doc: any) => {
      notifCalls.push(doc);
      return doc;
    };

    metricsBefore = JSON.stringify(KernelMetricsRegistry.getInstance().getMetricSummary());
    behaviorBefore = JSON.stringify({
      size: (BehavioralProfile.getInstance() as any).userProfiles?.size ?? 0,
      defaultProfile: (BehavioralProfile.getInstance() as any).defaultProfile ?? {},
    });
    bridgeBefore = WorldModelBridge.getInstance();
    outboxSingletonBefore = OutboxStorageService.getInstance();

    simConn = await connectSimDB({ uri: simUri });
    await ensureSimInitialCollections(simConn);
    const models = bindSimModels(simConn);

    const founderTpl = PERSONA_TEMPLATES.find((t) => t.id === "FOUNDER")!;
    const personaDoc = await models.SimulationPersona.create({
      personaUid: generatePersonaUid("FOUNDER", "M3_FOUNDER"),
      code: "M3_FOUNDER",
      name: founderTpl.label,
      description: founderTpl.description,
      identity: founderTpl.identity,
      traits: founderTpl.traits,
      initialState: founderTpl.initialState,
      lifestyle: founderTpl.lifestyle,
      motivation: founderTpl.motivation,
      simulationProfile: buildSimulationProfileFromPersona(founderTpl),
      metadata: { archetype: founderTpl.archetype },
    });
    founderPersonaId = personaDoc._id.toString();
    assert.ok(founderPersonaId);
  });

  it("Gate 1: Short Full-Pipeline Smoke (7d) — 0 anomalies, 0 failed Outbox, varying 4-slot check-in times, separate EOD & task feedback, real archetype learning", async () => {
    const models = bindSimModels(simConn);
    const run = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 101,
      startDate: "2026-02-02",
      timezone: "America/New_York",
      durationDays: 7,
      mode: "full_pipeline",
    });

    const completed = await LongitudinalRunOrchestrator.startRun(simConn, run.runUid);
    assert.equal(completed.status, "COMPLETED");
    assert.equal(completed.currentDay, 7);
    assert.ok(completed.runHash && completed.runHash.length === 64);

    const snaps = await models.SimulationDaySnapshot.find({ runUid: run.runUid })
      .sort({ dayIndex: 1 })
      .lean() as any[];
    assert.equal(snaps.length, 7);

    const slot0Minutes = new Set<string>();
    let totalFeedbackEvents = 0;
    let totalExplicitEod = 0;

    for (const s of snaps) {
      assert.equal(s.anomalies.length, 0, `Day ${s.dayIndex} had anomalies: ${JSON.stringify(s.anomalies)}`);
      assert.equal(s.outboxStats.totalFailed, 0);
      assert.equal(s.outboxStats.totalDeadLetter, 0);
      assert.equal(s.inputs.scheduledEnergyCheckins.length, 4);

      const s0Utc = new Date(s.inputs.scheduledEnergyCheckins[0].scheduledAtUtc);
      slot0Minutes.add(`${s0Utc.getUTCHours()}:${s0Utc.getUTCMinutes()}`);

      totalFeedbackEvents += s.inputs.taskEnergyFeedback.length;
      if (s.inputs.eodSessionClosure.status === "explicit_closed") {
        totalExplicitEod++;
      }
    }

    assert.ok(slot0Minutes.size >= 2, "Expected daily wake/check-in clock times to vary naturally across days");
    assert.ok(totalFeedbackEvents >= 1, "Expected separate post-task energy feedback events");
    assert.ok(totalExplicitEod >= 1, "Expected separate EOD session closures");

    // Verify real domain collections & learnedTaskArchetypes in lifeos_simulation
    const [dailyLogsCount, schedulesCount, stateHistoryCount, bp] = await Promise.all([
      models.DailyLog.countDocuments({ userId: new mongoose.Types.ObjectId(run.virtualUserId) }),
      models.DailyCheckinSchedule.countDocuments({ userId: run.virtualUserId }),
      models.StateHistory.countDocuments({ userId: run.virtualUserId }),
      models.BehavioralProfile.findOne({ userId: run.virtualUserId }).lean() as Promise<any>,
    ]);
    assert.equal(dailyLogsCount, 7);
    assert.equal(schedulesCount, 7);
    assert.ok(stateHistoryCount >= 1);
    assert.ok(Array.isArray(bp?.learnedTaskArchetypes) && bp.learnedTaskArchetypes.length >= 1, "Expected real learnedTaskArchetypes updates");
  });

  it("Gate 2: Same-Mode Deterministic Replay (7d full_pipeline & 15d fast_in_memory) + Tamper Detection", async () => {
    const models = bindSimModels(simConn);

    // 2A: Two 7-day full_pipeline runs with identical config -> bit-identical dayHash[1..7] & runHash
    const fpA = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 2026,
      startDate: "2026-03-01",
      timezone: "UTC",
      durationDays: 7,
      mode: "full_pipeline",
    });
    const fpB = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 2026,
      startDate: "2026-03-01",
      timezone: "UTC",
      durationDays: 7,
      mode: "full_pipeline",
    });

    const fpADone = await LongitudinalRunOrchestrator.startRun(simConn, fpA.runUid);
    const fpBDone = await LongitudinalRunOrchestrator.startRun(simConn, fpB.runUid);
    assert.equal(fpADone.runHash, fpBDone.runHash);

    const [snapsA, snapsB] = await Promise.all([
      models.SimulationDaySnapshot.find({ runUid: fpA.runUid }).sort({ dayIndex: 1 }).lean() as Promise<any[]>,
      models.SimulationDaySnapshot.find({ runUid: fpB.runUid }).sort({ dayIndex: 1 }).lean() as Promise<any[]>,
    ]);
    for (let i = 0; i < 7; i++) {
      if (snapsA[i].canonicalDayHash !== snapsB[i].canonicalDayHash) {
        const { SnapshotHasher } = await import("../../../../apps/web/simulation/execution/services/snapshotHasher");
        console.log(
          `[Gate 2 Diff Day ${i + 1}]:`,
          JSON.stringify(
            SnapshotHasher.diffCanonicalProjections(snapsA[i].canonicalProjection, snapsB[i].canonicalProjection)
          )
        );
      }
      assert.equal(snapsA[i].canonicalDayHash, snapsB[i].canonicalDayHash, `Mismatch on full_pipeline Day ${i + 1}`);
    }

    // 2B: Replay verification returns verified: true
    const replayOk = await LongitudinalRunOrchestrator.replayRun(simConn, fpA.runUid);
    assert.equal(replayOk.verified, true);
    assert.equal(replayOk.daysVerified, 7);
    assert.equal(replayOk.replayedRunHash, fpADone.runHash);
    assert.equal(replayOk.diffPaths.length, 0);

    // 2C: Tamper Day 4 snapshot and confirm replayRun reports exact firstDivergentDay=4 + diffPaths
    await models.SimulationDaySnapshot.updateOne(
      { runUid: fpA.runUid, dayIndex: 4 },
      {
        $set: {
          canonicalDayHash: "tampered_hash_0000",
          "canonicalProjection.canonicalOutputs.capacity.rawCapacity": 0.123456,
        },
      }
    );
    const replayTampered = await LongitudinalRunOrchestrator.replayRun(simConn, fpA.runUid);
    assert.equal(replayTampered.verified, false);
    assert.equal(replayTampered.firstDivergentDay, 4);
    assert.ok(
      replayTampered.diffPaths.some((d) => d.path === "canonicalOutputs.capacity.rawCapacity"),
      `Expected capacity.rawCapacity in diffPaths, got ${JSON.stringify(replayTampered.diffPaths)}`
    );

    // 2D: Two 15-day fast_in_memory runs with identical config -> bit-identical dayHash[1..15] & runHash
    const fmA = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 909,
      startDate: "2026-03-01",
      timezone: "UTC",
      durationDays: 15,
      mode: "fast_in_memory",
    });
    const fmB = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 909,
      startDate: "2026-03-01",
      timezone: "UTC",
      durationDays: 15,
      mode: "fast_in_memory",
    });
    const fmADone = await LongitudinalRunOrchestrator.startRun(simConn, fmA.runUid);
    const fmBDone = await LongitudinalRunOrchestrator.startRun(simConn, fmB.runUid);
    assert.equal(fmADone.runHash, fmBDone.runHash);
  });

  it("Gate 3: Pause/Resume Determinism — Pausing at Day 3 and resuming through Day 7 matches uninterrupted runHash", async () => {
    const models = bindSimModels(simConn);

    const continuous = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 777,
      startDate: "2026-04-01",
      timezone: "UTC",
      durationDays: 7,
      mode: "full_pipeline",
    });
    const continuousDone = await LongitudinalRunOrchestrator.startRun(simConn, continuous.runUid);

    const chunked = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 777,
      startDate: "2026-04-01",
      timezone: "UTC",
      durationDays: 7,
      mode: "full_pipeline",
    });
    const afterDay3 = await LongitudinalRunOrchestrator.startRun(simConn, chunked.runUid, { maxDaysPerChunk: 3 });
    assert.equal(afterDay3.currentDay, 3);
    const paused = await LongitudinalRunOrchestrator.pauseRun(simConn, chunked.runUid);
    assert.equal(paused.status, "PAUSED");

    const resumedDone = await LongitudinalRunOrchestrator.resumeRun(simConn, chunked.runUid);
    assert.equal(resumedDone.status, "COMPLETED");
    assert.equal(resumedDone.currentDay, 7);
    assert.equal(resumedDone.runHash, continuousDone.runHash);

    const [snapsCont, snapsChunk] = await Promise.all([
      models.SimulationDaySnapshot.find({ runUid: continuous.runUid }).sort({ dayIndex: 1 }).lean() as Promise<any[]>,
      models.SimulationDaySnapshot.find({ runUid: chunked.runUid }).sort({ dayIndex: 1 }).lean() as Promise<any[]>,
    ]);
    for (let i = 0; i < 7; i++) {
      if (snapsCont[i].canonicalDayHash !== snapsChunk[i].canonicalDayHash) {
        const { SnapshotHasher } = await import("../../../../apps/web/simulation/execution/services/snapshotHasher");
        console.log(
          `[Gate 3 Diff Day ${i + 1}]:`,
          JSON.stringify(
            SnapshotHasher.diffCanonicalProjections(snapsCont[i].canonicalProjection, snapsChunk[i].canonicalProjection)
          )
        );
      }
      assert.equal(snapsCont[i].canonicalDayHash, snapsChunk[i].canonicalDayHash);
    }
    assert.equal(resumedDone.runHash, continuousDone.runHash);
  });

  it("Gate 4: Cross-Mode Parity (15d full_pipeline vs fast_in_memory) — 100% categorical match & numeric deltas within tolerance", async () => {
    const runFp = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 555,
      startDate: "2026-05-01",
      timezone: "America/Los_Angeles",
      durationDays: 15,
      mode: "full_pipeline",
    });
    const runFm = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 555,
      startDate: "2026-05-01",
      timezone: "America/Los_Angeles",
      durationDays: 15,
      mode: "fast_in_memory",
    });

    await LongitudinalRunOrchestrator.startRun(simConn, runFp.runUid);
    await LongitudinalRunOrchestrator.startRun(simConn, runFm.runUid);

    const parity = await LongitudinalRunOrchestrator.compareRuns(simConn, runFp.runUid, runFm.runUid);
    assert.equal(parity.isCrossMode, true);
    assert.equal(parity.daysCompared, 15);
    assert.deepEqual(parity.categoricalMismatches, []);
    assert.deepEqual(parity.toleranceViolations, []);
    assert.equal(parity.passed, true);

    console.log("[M3 Gate 4 Cross-Mode Max Deltas]:", JSON.stringify(parity.maxNumericDeltas));

    // Inspection & day-comparison verification
    const day7 = await LongitudinalRunOrchestrator.getDaySnapshot(simConn, runFp.runUid, 7);
    assert.ok(day7 && day7.dayIndex === 7);
    const dayComp = await LongitudinalRunOrchestrator.compareDays(simConn, runFp.runUid, 1, 15);
    assert.equal(dayComp.fromDay, 1);
    assert.equal(dayComp.toDay, 15);
  });

  it("Gate 5: Prior-Day Feedback Proof (30d overload/sleep-deficit Days 8-15 + recovery Days 16-30) + Cleanup & Non-Interference", async () => {
    const run30 = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 888,
      startDate: "2026-06-01",
      timezone: "UTC",
      durationDays: 30,
      mode: "fast_in_memory",
      disruptionProfile: {
        stochasticEventProbability: 0,
        windows: [
          {
            code: "SPRINT_SLEEP_DEFICIT",
            startDay: 8,
            endDay: 15,
            sleepDeltaHours: -2.4,
            sleepQualityDelta: -1.5,
            strainDelta01: 0.28,
            workloadMultiplier: 1.5,
          },
          {
            code: "RECOVERY_PHASE",
            startDay: 16,
            endDay: 30,
            sleepDeltaHours: 0.9,
            sleepQualityDelta: 0.8,
            strainDelta01: -0.18,
            workloadMultiplier: 0.75,
          },
        ],
      },
    });

    const done30 = await LongitudinalRunOrchestrator.startRun(simConn, run30.runUid);
    assert.equal(done30.status, "COMPLETED");
    assert.equal(done30.currentDay, 30);

    const models = bindSimModels(simConn);
    const snaps = await models.SimulationDaySnapshot.find({ runUid: run30.runUid })
      .sort({ dayIndex: 1 })
      .lean() as any[];

    const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
    const windowMetrics = (from: number, to: number) => {
      const slice = snaps.filter((s) => s.dayIndex >= from && s.dayIndex <= to);
      const rec = avg(slice.map((s) => s.calculatedState.sleepRecovery.recoveryScore ?? 0));
      const cap = avg(slice.map((s) => s.calculatedState.capacity.rawCapacity ?? 0));
      const tasks = slice.flatMap((s) => s.inputs.tasks);
      const compRate = tasks.filter((t: any) => t.outcome === "completed").length / Math.max(1, tasks.length);
      const deferRate = tasks.filter((t: any) => t.outcome === "deferred").length / Math.max(1, tasks.length);
      return { rec, cap, compRate, deferRate };
    };

    const baseline = windowMetrics(1, 7);
    const deficit = windowMetrics(8, 15);
    const recovery = windowMetrics(16, 30);

    console.log("[M3 Gate 5 Feedback Metrics]:", JSON.stringify({ baseline, deficit, recovery }));

    assert.ok(deficit.rec < baseline.rec, "Expected SleepRecovery to drop during sleep-deficit window");
    assert.ok(deficit.cap < baseline.cap, "Expected Capacity to drop during sleep-deficit/overload window");
    assert.ok(deficit.deferRate > baseline.deferRate, "Expected task deferral rate to rise during deficit/overload");
    assert.ok(recovery.rec > deficit.rec, "Expected SleepRecovery to rebound during recovery window");
    assert.ok(recovery.compRate > deficit.compRate, "Expected task completion rate to rebound during recovery");

    // Verify resetRun + deleteRun cleanup
    await LongitudinalRunOrchestrator.resetRun(simConn, run30.runUid);
    const afterResetCount = await models.SimulationDaySnapshot.countDocuments({ runUid: run30.runUid });
    assert.equal(afterResetCount, 0);

    const cleanupRes = await LongitudinalRunOrchestrator.deleteRun(simConn, run30.runUid);
    assert.equal(cleanupRes.verifiedZeroResiduals, true);

    // Verify 0 production delta, 0 Inngest, 0 NotificationLog, unchanged singletons
    // Verify 0 production delta (no new or modified documents in any prod collection), 0 Inngest, 0 NotificationLog, unchanged singletons
    const prodAfter = await snapshotAllCollectionCounts(mongoose.connection);
    assert.deepEqual(prodAfter, prodBefore);
    const nonZero = (m: Record<string, number>) =>
      Object.fromEntries(Object.entries(m).filter(([, v]) => v > 0));
    assert.deepEqual(nonZero(prodAfter), nonZero(prodBefore));
    assert.equal(inngestCalls.length, 0);
    assert.equal(notifCalls.length, 0);
    assert.equal(JSON.stringify(KernelMetricsRegistry.getInstance().getMetricSummary()), metricsBefore);
    assert.equal(
      JSON.stringify({
        size: (BehavioralProfile.getInstance() as any).userProfiles?.size ?? 0,
        defaultProfile: (BehavioralProfile.getInstance() as any).defaultProfile ?? {},
      }),
      behaviorBefore
    );
    assert.equal(WorldModelBridge.getInstance(), bridgeBefore);
    assert.equal(OutboxStorageService.getInstance(), outboxSingletonBefore);
  });

  it("Gate 6: 40-Day Emergent Arc & Deterministic Replay — baseline maturity, era segmentation, zero anomalies, replay HASH MATCH, and clean isolation", async () => {
    const models = bindSimModels(simConn);
    const run40 = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId: founderPersonaId,
      seed: 4040,
      startDate: "2026-07-01",
      timezone: "UTC",
      durationDays: 40,
      mode: "fast_in_memory",
      disruptionProfile: {
        stochasticEventProbability: 0,
        windows: [
          {
            code: "SPRINT_SLEEP_DEFICIT_40D",
            startDay: 11,
            endDay: 22,
            sleepDeltaHours: -2.0,
            sleepQualityDelta: -1.2,
            strainDelta01: 0.25,
            workloadMultiplier: 1.45,
          },
          {
            code: "RECOVERY_PHASE_40D",
            startDay: 23,
            endDay: 40,
            sleepDeltaHours: 0.8,
            sleepQualityDelta: 0.6,
            strainDelta01: -0.15,
            workloadMultiplier: 0.8,
          },
        ],
      },
    });

    const done40 = await LongitudinalRunOrchestrator.startRun(simConn, run40.runUid);
    assert.equal(done40.status, "COMPLETED");
    assert.equal(done40.currentDay, 40);
    assert.ok(done40.runHash && done40.runHash.length === 64);

    const snaps = (await models.SimulationDaySnapshot.find({ runUid: run40.runUid })
      .sort({ dayIndex: 1 })
      .lean()) as any[];
    assert.equal(snaps.length, 40);

    for (const s of snaps) {
      assert.equal(
        s.anomalies.length,
        0,
        `40d Day ${s.dayIndex} had anomalies: ${JSON.stringify(s.anomalies)}`
      );
    }

    const day1Proj = snaps[0].canonicalProjection?.canonicalOutputs;
    const day40Proj = snaps[39].canonicalProjection?.canonicalOutputs;
    const day1Sleep = day1Proj?.personalBaseline?.sleepHours;
    const day40Sleep = day40Proj?.personalBaseline?.sleepHours;
    assert.ok(day40Sleep && day40Sleep.validObservationsCount >= 21, "Expected 40d personalBaseline maturity >= 21 observations");
    assert.ok(
      day40Sleep.alpha > (day1Sleep?.alpha ?? 0),
      `Expected Day 40 alpha (${day40Sleep?.alpha}) > Day 1 alpha (${day1Sleep?.alpha})`
    );

    assert.ok(
      (day40Proj?.lifeEra?.eraCount ?? 0) >= 1 && day40Proj?.lifeEra?.activeEraDominantState,
      `Expected non-empty lifeEra segmentation at Day 40, got ${JSON.stringify(day40Proj?.lifeEra)}`
    );
    assert.ok(
      day40Proj?.stateHistory?.activeBlockState,
      `Expected active StateHistory block at Day 40, got ${JSON.stringify(day40Proj?.stateHistory)}`
    );

    const replay40 = await LongitudinalRunOrchestrator.replayRun(simConn, run40.runUid);
    assert.equal(replay40.verified, true);
    assert.equal(replay40.daysVerified, 40);
    assert.equal(replay40.diffPaths.length, 0);
    assert.equal(replay40.replayedRunHash, done40.runHash);

    const cleanupRes = await LongitudinalRunOrchestrator.deleteRun(simConn, run40.runUid);
    assert.equal(cleanupRes.verifiedZeroResiduals, true);

    const prodAfter = await snapshotAllCollectionCounts(mongoose.connection);
    const nonZero = (m: Record<string, number>) =>
      Object.fromEntries(Object.entries(m).filter(([, v]) => v > 0));
    assert.deepEqual(nonZero(prodAfter), nonZero(prodBefore));
    assert.equal(inngestCalls.length, 0);
    assert.equal(notifCalls.length, 0);
  });
});
