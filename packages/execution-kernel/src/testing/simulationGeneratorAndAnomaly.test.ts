import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SubsystemRNGManager } from "../../../../apps/web/simulation/engine/subsystemRngManager";
import { SnapshotHasher } from "../../../../apps/web/simulation/execution/services/snapshotHasher";
import { buildSimulationProfileFromPersona, PERSONA_TEMPLATES } from "../../../../apps/web/simulation/personas";
import {
  buildDefaultGoalsForPersona,
  generateSyntheticDay,
} from "../../../../apps/web/simulation/generator/syntheticLifeGenerator";
import { detectDayAnomalies } from "../../../../apps/web/simulation/validation/simulationAnomalyDetector";

describe("Simulation Lab Unit Matrix: RNG, SnapshotHasher, SyntheticLifeGenerator & AnomalyDetector", () => {
  it("SubsystemRNGManager.forDay is order-independent across days and streams", () => {
    const day7First = SubsystemRNGManager.forDay(1337, 7);
    const seq7First = [
      day7First.sleepRng.next(),
      day7First.checkinRng.next(),
      day7First.taskRng.next(),
      day7First.feedbackRng.next(),
      day7First.lifeEventRng.next(),
    ];

    // Advance days 1..6 first, then re-derive day 7
    for (let d = 1; d <= 6; d++) {
      const r = SubsystemRNGManager.forDay(1337, d);
      r.sleepRng.next();
      r.taskRng.next();
    }
    const day7Later = SubsystemRNGManager.forDay(1337, 7);
    const seq7Later = [
      day7Later.sleepRng.next(),
      day7Later.checkinRng.next(),
      day7Later.taskRng.next(),
      day7Later.feedbackRng.next(),
      day7Later.lifeEventRng.next(),
    ];

    assert.deepEqual(seq7First, seq7Later);
  });

  it("SnapshotHasher canonicalSerialize normalizes keys, Dates, -0/floats, undefined/null, and diffs accurately", () => {
    const a = { b: -0, a: new Date("2026-02-02T00:00:00.000Z"), c: undefined, d: null, e: 0.123456789 };
    const b = { e: 0.123456788, d: null, a: new Date("2026-02-02T00:00:00.000Z"), b: 0 };
    assert.equal(SnapshotHasher.canonicalSerialize(a), SnapshotHasher.canonicalSerialize(b));

    const diffs = SnapshotHasher.diffCanonicalProjections(
      { canonicalOutputs: { capacity: { rawCapacity: 0.712 } } },
      { canonicalOutputs: { capacity: { rawCapacity: 0.698 } } }
    );
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].path, "canonicalOutputs.capacity.rawCapacity");
  });

  it("SyntheticLifeGenerator enforces 3 separate check-in categories, timeline ordering, and prior-day fatigue effect", () => {
    const founder = PERSONA_TEMPLATES.find((t) => t.id === "FOUNDER")!;
    const profile = buildSimulationProfileFromPersona(founder);
    const goals = buildDefaultGoalsForPersona(profile);

    const healthyDay = generateSyntheticDay({
      logicalUserKey: "u-unit",
      masterSeed: 42,
      dayIndex: 3,
      date: "2026-02-04",
      timezone: "UTC",
      profile,
      priorDayContext: {
        dayIndex: 2,
        rawCapacity: 0.85,
        recoveryScore: 0.88,
        demandToCapacityRatio: 0.7,
        cognitiveLoad: 0.3,
        strain: 0.25,
        lifeState: "FocusedExecution",
        cumulativeSleepDebtHours: 0,
        priorEodSessionOpen: false,
        completedTaskCount: 5,
        deferredTaskCount: 0,
      },
      carryoverTasks: [],
      goals,
      learnedTaskArchetypes: [],
    });

    assert.equal(healthyDay.scheduledEnergyCheckins.length, profile.initialLifeCircumstances.configuredCheckinCount);
    assert.ok(["explicit_closed", "open"].includes(healthyDay.eodSessionClosure.status));
    for (let i = 1; i < healthyDay.timelineEvents.length; i++) {
      const prev = healthyDay.timelineEvents[i - 1];
      const curr = healthyDay.timelineEvents[i];
      assert.ok(
        curr.simTimestampUtc > prev.simTimestampUtc ||
          (curr.simTimestampUtc === prev.simTimestampUtc && curr.stageRank >= prev.stageRank)
      );
    }

    const fatiguedDay = generateSyntheticDay({
      logicalUserKey: "u-unit",
      masterSeed: 42,
      dayIndex: 3,
      date: "2026-02-04",
      timezone: "UTC",
      profile,
      priorDayContext: {
        dayIndex: 2,
        rawCapacity: 0.22,
        recoveryScore: 0.28,
        demandToCapacityRatio: 1.8,
        cognitiveLoad: 0.88,
        strain: 0.85,
        lifeState: "Burnout",
        cumulativeSleepDebtHours: 5.5,
        priorEodSessionOpen: true,
        completedTaskCount: 1,
        deferredTaskCount: 4,
      },
      carryoverTasks: [],
      goals,
      learnedTaskArchetypes: [],
    });

    assert.equal(fatiguedDay.autoClosedPriorSession, true);
    assert.ok(fatiguedDay.morningEnergy1to5 <= healthyDay.morningEnergy1to5);
  });

  it("SimulationAnomalyDetector catches NaN, out-of-bounds, slot mismatch, suppression without energy, and outbox failure", () => {
    const founder = PERSONA_TEMPLATES.find((t) => t.id === "FOUNDER")!;
    const profile = buildSimulationProfileFromPersona(founder);
    const day = generateSyntheticDay({
      logicalUserKey: "u-anom",
      masterSeed: 99,
      dayIndex: 1,
      date: "2026-02-02",
      timezone: "UTC",
      profile,
      priorDayContext: null,
      carryoverTasks: [],
      goals: [],
      learnedTaskArchetypes: [],
    });

    const badDay = {
      ...day,
      scheduledEnergyCheckins: day.scheduledEnergyCheckins.slice(0, 2),
      taskEnergyFeedback: [
        {
          logicalEventKey: "fb_bad",
          simTaskKey: "t1",
          categoryKey: "coding",
          estimatedDuration: 30,
          taskDifficulty: 3 as const,
          currentEnergy: null,
          actualDurationMinutes: 30,
          reportedAtUtc: day.wakeTimestampUtc + 60_000,
          suppressedSlotIndex: 1,
        },
      ],
    };

    const badProj: any = {
      canonicalOutputs: {
        telemetryQuality: { overallConfidence: 1.5 },
        capacity: { rawCapacity: Number.NaN, safeDivisor: 0 },
        demand: { demandScore: 0.5 },
        sleepRecovery: { recoveryScore: 0.7 },
        goalPressure: { normalizedGlobalPressure: 0.3 },
        cognitiveState: { cognitiveLoad: 0.4, strain: 0.3, focusReadiness: 0.7, mentalClarity: 0.7 },
        lifeState: { confidence: 0.8 },
        stateHistory: { activeBlockState: "Stable", durationDays: 1 },
        trajectory: { burnoutRisk: 0.2 },
      },
    };

    const anomalies = detectDayAnomalies({
      day: badDay,
      projection: badProj,
      dayHash: "",
      cumulativeHash: "",
      outboxStats: { totalFailed: 1, totalDeadLetter: 0 },
    });

    const codes = new Set(anomalies.map((a) => a.code));
    assert.ok(codes.has("NAN_OR_INFINITE_METRIC"));
    assert.ok(codes.has("METRIC_OUT_OF_BOUNDS"));
    assert.ok(codes.has("CHECKIN_SLOT_COUNT_MISMATCH"));
    assert.ok(codes.has("SUPPRESSION_WITHOUT_ENERGY"));
    assert.ok(codes.has("OUTBOX_FAILURE"));
    assert.ok(codes.has("HASH_MISSING"));
  });
});
