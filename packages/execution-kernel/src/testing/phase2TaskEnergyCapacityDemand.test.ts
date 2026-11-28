import test from "node:test";
import assert from "node:assert/strict";
import { taskEnergyEstimator } from "../worldv2/TaskEnergyEstimator";
import { capacityEstimator } from "../worldv2/CapacityEstimator";
import { demandAggregator } from "../worldv2/DemandAggregator";
import { LearnedArchetypeStats, SignalValue } from "../pipeline/CanonicalPipelineContracts";

const REF_TS = Date.UTC(2026, 10, 20, 14, 0, 0);

test("Phase 2: Task Energy Estimation, Learning, Capacity & Demand", async (t) => {
  await t.test("TaskEnergyEstimator respects USER_EXPLICIT > LEARNED_PERSONAL > LLM_PREDICTED > RESEARCH_HEURISTIC", () => {
    const learned: LearnedArchetypeStats = {
      archetypeKey: "coding:deep",
      categoryKey: "coding",
      durationBucket: "deep",
      learnedCost: 4.8,
      observationCount: 5,
      m2VarianceAccum: 0.4,
      standardDeviation: 0.3,
      confidence: 0.72,
      manualOverride: false,
      pendingOutlierValue: null,
      lastObservedAtMs: REF_TS - 86_400_000,
    };

    const explicit = taskEnergyEstimator.estimate({
      explicitEnergyCost: 2,
      llmSuggestedEnergyCost: 4,
      estimatedDuration: 90,
      categoryKey: "coding",
      learnedProfile: { learnedTaskArchetypes: [learned] },
    });
    assert.equal(explicit.source, "USER_EXPLICIT");
    assert.equal(explicit.energyCost, 2);

    const learnedEst = taskEnergyEstimator.estimate({
      llmSuggestedEnergyCost: 3,
      estimatedDuration: 90,
      categoryKey: "coding",
      learnedProfile: { learnedTaskArchetypes: [learned] },
    });
    assert.equal(learnedEst.source, "LEARNED_PERSONAL");
    assert.equal(learnedEst.energyCost, 5);

    const heuristic = taskEnergyEstimator.estimate({
      estimatedDuration: 15,
      categoryKey: "chores",
    });
    assert.equal(heuristic.source, "RESEARCH_HEURISTIC");
    assert.equal(heuristic.energyCost, 2);
  });

  await t.test("TaskEnergyEstimator dampens single outlier and adapts on 2nd consecutive confirmation", () => {
    let stats: LearnedArchetypeStats | null = null;
    for (let i = 0; i < 4; i++) {
      stats = taskEnergyEstimator.updateArchetypeFromFeedback(
        stats,
        2,
        "writing",
        45,
        REF_TS - (4 - i) * 86_400_000
      );
    }
    assert.ok(stats && stats.observationCount === 4);
    assert.equal(stats!.learnedCost, 2);

    // First outlier (5 vs learned 2 -> delta 3) uses dampened lr = 0.05
    const afterFirstOutlier = taskEnergyEstimator.updateArchetypeFromFeedback(
      stats,
      5,
      "writing",
      45,
      REF_TS - 1000
    )!;
    assert.equal(afterFirstOutlier.pendingOutlierValue, 5);
    assert.ok(afterFirstOutlier.learnedCost < 2.2);

    // Second consecutive 5 confirms real shift and lifts dampening
    const afterConfirm = taskEnergyEstimator.updateArchetypeFromFeedback(
      afterFirstOutlier,
      5,
      "writing",
      45,
      REF_TS
    )!;
    assert.equal(afterConfirm.pendingOutlierValue, null);
    assert.ok(afterConfirm.learnedCost > 2.5);
  });

  await t.test("CapacityEstimator decays acute energy, drains completed tasks, and returns MISSING when all channels absent", () => {
    const missingCap = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
    });
    assert.equal(missingCap.rawCapacity, null);
    assert.equal(missingCap.status, "MISSING");
    assert.equal(missingCap.safeDivisor, 0.55);

    const morningEnergy: SignalValue = {
      value: 1.0,
      status: "OBSERVED",
      provenance: "DIRECT_USER",
      confidence: 1.0,
      observedAtMs: REF_TS - 3.5 * 3_600_000, // 1 half-life ago -> decays halfway toward 0.60 prior = 0.80
    };
    const strain: SignalValue = {
      value: 0.25,
      status: "OBSERVED",
      provenance: "DIRECT_USER",
      confidence: 1.0,
      observedAtMs: REF_TS - 3_600_000,
    };

    const cap = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
      latestEnergySignal: morningEnergy,
      latestStrainSignal: strain,
      completedTasksToday: [{ effortPoints: 4.0, completedAtMs: REF_TS - 60_000 }],
    });
    assert.ok(cap.rawCapacity !== null && cap.rawCapacity > 0.6 && cap.rawCapacity < 0.85);
    assert.ok(cap.intraDayDrain > 0);
  });

  await t.test("DemandAggregator deduplicates tasks and normalizes effort against Capacity budget", () => {
    const cap = capacityEstimator.compute({ referenceTimestampMs: REF_TS });
    const demand = demandAggregator.compute(
      [
        { id: "t1", status: "pending", dueDate: "2026-11-20", energyCost: 5, estimatedDuration: 90 },
        { id: "t1", status: "pending", dueDate: "2026-11-20", energyCost: 5, estimatedDuration: 90 }, // duplicate
        { id: "t2", status: "completed", dueDate: "2026-11-20", energyCost: 4, estimatedDuration: 60 },
        { id: "t3", status: "pending", dueDate: "2026-11-23", energyCost: 3, estimatedDuration: 30 },
      ],
      cap,
      "2026-11-20"
    );
    assert.equal(demand.uniquePendingTaskCount, 2);
    assert.ok(demand.immediateEffortPts > 8);
    assert.ok(demand.nearHorizonEffortPts > 0);
    assert.ok(demand.demandScore > 0.5 && demand.demandScore <= 1.0);
  });
});
