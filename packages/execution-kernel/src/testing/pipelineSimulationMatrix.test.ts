import test from "node:test";
import assert from "node:assert/strict";
import { WorldModelV2 } from "../worldv2/WorldModelV2";
import { capacityEstimator } from "../worldv2/CapacityEstimator";
import { demandAggregator } from "../worldv2/DemandAggregator";
import { taskEnergyEstimator } from "../worldv2/TaskEnergyEstimator";
import { habitGoalPressureEngine } from "../worldv2/HabitGoalPressureEngine";
import { unifiedGlobalGoalPressureEngine } from "../worldv2/UnifiedGlobalGoalPressureEngine";
import { sleepRecoveryEngine } from "../worldv2/SleepRecoveryEngine";
import { stateHistoryEngine, DailyStateEvaluationInput } from "../worldv2/StateHistoryEngine";
import { lifeEraEngine } from "../worldv2/LifeEraEngine";
import { dailyCheckinScheduler } from "../worldv2/DailyCheckinScheduler";
import { checkinSuppressionEngine } from "../worldv2/CheckinSuppressionEngine";
import { createFrozenObservation } from "../telemetry/Observation";
import { SignalValue } from "../pipeline/CanonicalPipelineContracts";
import { parseLocalToUTC } from "../automation/timeUtils";

const REF_TS = Date.UTC(2026, 10, 20, 14, 0, 0);
const DAY_MS = 86_400_000;

function sig(value: number): SignalValue {
  return {
    value,
    status: "OBSERVED",
    provenance: "DIRECT_USER",
    confidence: 0.9,
    observedAtMs: REF_TS,
  };
}

function makeObs(type: any, val: number, hoursAgo = 1) {
  return createFrozenObservation({
    id: `sim-${type}-${hoursAgo}-${val}`,
    type,
    userId: "sim-user",
    timestamp: REF_TS - hoursAgo * 3600_000,
    generatedAt: REF_TS,
    generatedBy: "simulation",
    confidence: 0.9,
    normalizedValue: val,
    rawValue: val,
    unit: "ratio",
    metadata: {},
    ownership: { sourceCollection: "test", sourceEntityId: `sim-${type}`, originatingSubsystem: "simulation", createdAt: REF_TS },
  });
}

test("Phase 6: 16-Scenario Pipeline Simulation Matrix & 90-Day Replay Determinism", async (t) => {
  await t.test("Scenarios 1-4: New user, missing days, short sleep, high energy + high load", () => {
    const wm = WorldModelV2.getInstance();

    // 1. New user (0 observations) -> InsufficientData, no fake 0s
    const s1 = wm.computeKernelSnapshot({
      userId: "s1",
      observations: [],
      quality: { coverage: 0, completeness: 0, freshnessDays: 14, consistencyScore: 0, overallConfidence: 0.1, defects: { missingLogsCount: 14, hasSkippedDays: true, isStale: true, isSparse: true } } as any,
      generationTimestamp: REF_TS,
    });
    assert.equal(s1.subsystems.lifeState.state, "InsufficientData");

    // 2. Missing days (low coverage) -> InsufficientData (canonical MorningEnergy observation)
    const s2 = wm.computeKernelSnapshot({
      userId: "s2",
      observations: [makeObs("MorningEnergy", 0.7)],
      quality: { coverage: 1 / 14, completeness: 0.25, freshnessDays: 0, consistencyScore: 0.2, overallConfidence: 0.12, defects: { missingLogsCount: 13, hasSkippedDays: true, isStale: false, isSparse: true } } as any,
      generationTimestamp: REF_TS,
    });
    assert.equal(s2.subsystems.lifeState.state, "InsufficientData");

    // 3. Short sleep (4.5h) lowers SleepRecovery adequacy
    const sleepShort = sleepRecoveryEngine.compute(
      [
        { date: "2026-11-18", observedAtMs: REF_TS - 2 * DAY_MS, hours: 4.5, qualityRaw: 2, qualityScale: 5, sleepTime: "23:20", wakeTime: "05:50" },
        { date: "2026-11-19", observedAtMs: REF_TS - 1 * DAY_MS, hours: 4.5, qualityRaw: 2, qualityScale: 5, sleepTime: "23:20", wakeTime: "05:50" },
        { date: "2026-11-20", observedAtMs: REF_TS, hours: 4.5, qualityRaw: 2, qualityScale: 5, sleepTime: "23:20", wakeTime: "05:50" },
      ],
      REF_TS
    );
    assert.ok(sleepShort.recoveryScore.value !== null && sleepShort.recoveryScore.value < 0.6);

    // 4. High energy + high load stays bounded and deterministic
    const capHigh = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
      latestEnergySignal: sig(0.9),
      latestStrainSignal: sig(0.3),
      completedTasksToday: [{ effortPoints: 4.0, completedAtMs: REF_TS - 3600_000 }],
    });
    assert.ok(capHigh.rawCapacity !== null && capHigh.rawCapacity > 0.65 && capHigh.effortBudgetPts > 0);
  });

  await t.test("Scenarios 5-10: Low energy+pressure, habits, 15 trivial vs 3 deep tasks, blocked DAG, irregular sleep", () => {
    // 5. Low energy + high strain
    const capLow = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
      latestEnergySignal: sig(0.2),
      latestStrainSignal: sig(0.85),
      completedTasksToday: [{ effortPoints: 2.0, completedAtMs: REF_TS - 3600_000 }],
    });
    assert.ok(capLow.rawCapacity !== null && capLow.rawCapacity < 0.4);

    // 6. Recurring habit goal pressure
    const habitLogs = [
      { userId: "sim", date: "2026-11-18", habits: { reading: false }, mental: { stress: 4, scaleVersion: 5 as const } },
      { userId: "sim", date: "2026-11-19", habits: { reading: false }, mental: { stress: 4, scaleVersion: 5 as const } },
      { userId: "sim", date: "2026-11-20", habits: { reading: false }, mental: { stress: 5, scaleVersion: 5 as const } },
    ];
    const habitRes = habitGoalPressureEngine.evaluate(
      { goalId: "h1", title: "Daily Reading", linkedHabitKey: "reading", cadence: { frequency: "daily", targetPerWeek: 7 } },
      habitLogs,
      capLow,
      REF_TS
    );
    assert.ok(habitRes.pressureScore >= 50);

    // 7-8. 15 trivial tasks vs 3 deep tasks
    const trivialTasks = Array.from({ length: 15 }, (_, i) => ({
      id: `triv-${i}`,
      energyCost: 1,
      estimatedDuration: 5,
      status: "pending",
      dueDate: "2026-11-20",
    }));
    const deepTasks = Array.from({ length: 3 }, (_, i) => ({
      id: `deep-${i}`,
      energyCost: 5,
      estimatedDuration: 90,
      status: "pending",
      dueDate: "2026-11-20",
    }));
    const demTrivial = demandAggregator.compute(trivialTasks, capLow, "2026-11-20");
    const demDeep = demandAggregator.compute(deepTasks, capLow, "2026-11-20");
    assert.ok(demDeep.immediateEffortPts > demTrivial.immediateEffortPts);

    // 8. Blocked DAG / Dependency Pressure via ExecutionGraphSnapshot
    const blockedGraph: any = {
      userId: "sim-dag",
      timestamp: REF_TS,
      readyNodes: [
        {
          id: "t-ready",
          entityType: "task",
          title: "Ready Prerequisite",
          status: "pending",
          priority: "high",
          metadata: { energyCost: 4, estimatedDuration: 60, dueDate: "2026-11-20" },
        },
      ],
      blockedNodes: [
        {
          node: {
            id: "t-blocked",
            entityType: "task",
            title: "Blocked Milestone",
            status: "pending",
            priority: "high",
            metadata: { energyCost: 5, estimatedDuration: 90, dueDate: "2026-11-20" },
          },
          blockedBy: ["t-ready"],
          reason: "Waiting on prerequisite",
        },
      ],
      edges: [],
      criticalPath: [],
      bottlenecks: [],
      pressures: [
        {
          goalId: "g-dag",
          goalTitle: "Ship DAG Feature",
          pressureScore: 76,
          urgency: 0.8,
          friction: 0.7,
          capacityMatch: 0.4,
          momentum: 0.3,
          factors: ["Blocked milestone"],
        },
      ],
    };
    const wm = WorldModelV2.getInstance();
    const dagSnap = wm.computeKernelSnapshot({
      userId: "sim-dag",
      observations: [makeObs("MorningEnergy", 0.65), makeObs("HighPhysiologicalStress", 0.45)],
      graphSnapshot: blockedGraph,
      generationTimestamp: REF_TS,
    });
    assert.equal(dagSnap.executionGraphSummary.readyCount, 1);
    assert.equal(dagSnap.executionGraphSummary.blockedCount, 1);
    assert.ok((dagSnap.subsystems.demand?.uniquePendingTaskCount ?? 0) >= 2);
    // 9. Unified global pressure deduplication
    const globalP = unifiedGlobalGoalPressureEngine.compute([habitRes], demDeep);
    assert.ok(globalP.globalPressureScore > 0 && globalP.globalPressureScore <= 100);

    // 10. Irregular sleep timing (5+ nights) lowers regularity score
    const irreg = sleepRecoveryEngine.compute(
      [
        { date: "2026-11-16", observedAtMs: REF_TS - 4 * DAY_MS, hours: 7.5, qualityRaw: 3.5, qualityScale: 5, sleepTime: "23:00", wakeTime: "06:30" },
        { date: "2026-11-17", observedAtMs: REF_TS - 3 * DAY_MS, hours: 7.5, qualityRaw: 3.5, qualityScale: 5, sleepTime: "02:30", wakeTime: "10:00" },
        { date: "2026-11-18", observedAtMs: REF_TS - 2 * DAY_MS, hours: 7.5, qualityRaw: 3.5, qualityScale: 5, sleepTime: "22:30", wakeTime: "06:00" },
        { date: "2026-11-19", observedAtMs: REF_TS - 1 * DAY_MS, hours: 7.5, qualityRaw: 3.5, qualityScale: 5, sleepTime: "03:00", wakeTime: "10:30" },
        { date: "2026-11-20", observedAtMs: REF_TS, hours: 7.5, qualityRaw: 3.5, qualityScale: 5, sleepTime: "22:00", wakeTime: "05:30" },
      ],
      REF_TS
    );
    assert.ok(irreg.sleepRegularity.value !== null && irreg.sleepRegularity.value < 0.75);
  });

  await t.test("Scenarios 11-16: Sanctuary recovery, mid-day sleep shift, task feedback suppression, archetype learning, burnout bypass", () => {
    // 11 & 16. Extended recovery -> LifeEra + Acute Burnout Bypass
    const evals: DailyStateEvaluationInput[] = [];
    for (let d = 1; d <= 10; d++) {
      const dd = String(d).padStart(2, "0");
      evals.push({
        date: `2026-11-${dd}`,
        candidateState: "Recovery",
        candidateScore: 0.78,
        confidence: 0.85,
        capacityScore: 0.75,
        strainScore: 0.2,
        sleepRecoveryScore: 0.85,
        executionVelocity: 0.5,
        moodScore: 0.8,
        reason: "Recovery",
      });
    }
    evals.push({
      date: "2026-11-11",
      candidateState: "Burnout",
      candidateScore: 0.90,
      confidence: 0.80,
      capacityScore: 0.15,
      strainScore: 0.92,
      sleepRecoveryScore: 0.25,
      executionVelocity: 0.1,
      moodScore: 0.2,
      reason: "Acute burnout",
    });
    const blocks = stateHistoryEngine.compressSequence(evals);
    assert.equal(blocks[0].state, "Recovery");
    assert.equal(blocks[blocks.length - 1].state, "Burnout");
    const eras = lifeEraEngine.segment(blocks);
    assert.ok(eras.length >= 1);

    // 12. Mid-day sleep shift & reschedule preserves completed Slot 0 and respects bedtime ceiling
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    const sched = dailyCheckinScheduler.computeSchedule({
      userId: "sim",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    sched.slots[0] = {
      ...sched.slots[0],
      status: "COMPLETED",
      completedAtUtc: wake + 10 * 60_000,
    };
    const rescheduled = dailyCheckinScheduler.rescheduleMidDay(
      sched,
      parseLocalToUTC("2026-11-20", "13:00", "UTC").getTime(),
      "23:00",
      3,
      "UTC"
    );
    assert.equal(rescheduled.slots[0].status, "COMPLETED");
    assert.equal(rescheduled.configuredCount, 3);
    assert.ok(
      rescheduled.slots
        .filter((s) => s.status === "PENDING")
        .every((s) => s.scheduledAtUtc < rescheduled.targetSleepTimestampUtc)
    );

    // 13. Pre-checkin task feedback suppression suppresses at most 1 nearby slot
    const suppressed = checkinSuppressionEngine.suppressForTaskFeedback(
      sched,
      "evt-fb",
      parseLocalToUTC("2026-11-20", "16:30", "UTC").getTime(),
      true
    );
    assert.equal(suppressed.slots[2].status, "SUPPRESSED");

    // 14-15. Repeated coding task cost learning + single-outlier dampening
    let learnedStat: any = null;
    for (let k = 0; k < 5; k++) {
      learnedStat = taskEnergyEstimator.updateArchetypeFromFeedback(
        learnedStat,
        4,
        "coding",
        90,
        REF_TS + k * 60_000
      );
    }
    const estLearned = taskEnergyEstimator.estimate({
      categoryKey: "coding",
      estimatedDuration: 90,
      learnedProfile: { learnedTaskArchetypes: [learnedStat] },
    });
    assert.equal(estLearned.source, "LEARNED_PERSONAL");
    assert.equal(estLearned.energyCost, 4);

    // Single outlier (1) should be dampened and flagged as pendingOutlierValue without collapsing learnedCost
    const afterOutlier = taskEnergyEstimator.updateArchetypeFromFeedback(
      learnedStat,
      1,
      "coding",
      90,
      REF_TS + 6 * 60_000
    )!;
    assert.equal(afterOutlier.pendingOutlierValue, 1);
    assert.ok(afterOutlier.learnedCost >= 3.5);
  });

  await t.test("90-Day Replay Determinism: identical inputs produce bit-identical outputs", () => {
    const evals: DailyStateEvaluationInput[] = Array.from({ length: 90 }, (_, i) => {
      const dt = new Date(Date.UTC(2026, 7, 1 + i));
      const dateStr = dt.toISOString().slice(0, 10);
      const cycle = i < 30 ? "FocusedExecution" : i < 60 ? "Stable" : "Recovery";
      return {
        date: dateStr,
        candidateState: cycle,
        candidateScore: 0.78,
        confidence: 0.85,
        capacityScore: cycle === "FocusedExecution" ? 0.82 : 0.65,
        strainScore: cycle === "FocusedExecution" ? 0.55 : 0.30,
        sleepRecoveryScore: 0.78,
        executionVelocity: 0.75,
        moodScore: 0.72,
        reason: `Day ${i + 1}`,
      };
    });

    const blocksA = stateHistoryEngine.compressSequence(evals);
    const erasA = lifeEraEngine.segment(blocksA);

    const blocksB = stateHistoryEngine.compressSequence(evals);
    const erasB = lifeEraEngine.segment(blocksB);

    assert.deepEqual(blocksA, blocksB);
    assert.deepEqual(erasA, erasB);
  });
});
