import test from "node:test";
import assert from "node:assert/strict";
import { habitGoalPressureEngine } from "../worldv2/HabitGoalPressureEngine";
import { unifiedGlobalGoalPressureEngine } from "../worldv2/UnifiedGlobalGoalPressureEngine";
import { capacityEstimator } from "../worldv2/CapacityEstimator";
import { demandAggregator } from "../worldv2/DemandAggregator";
import { CanonicalGoalPressure } from "../pipeline/CanonicalPipelineContracts";

const REF_TS = Date.UTC(2026, 10, 20, 14, 0, 0);

test("Phase 3: Habit Goal Pressure & Unified Global Goal Pressure", async (t) => {
  await t.test("HabitGoalPressure returns 15/100 baseline for unlogged new habits and 0 for paused", () => {
    const unlogged = habitGoalPressureEngine.evaluate(
      { goalId: "g1", title: "Meditate", linkedHabitKey: "meditate" },
      [],
      null,
      REF_TS
    );
    assert.equal(unlogged.pressureScore, 15);
    assert.equal(unlogged.eligibility, "ACTIVE");

    const paused = habitGoalPressureEngine.evaluate(
      { goalId: "g2", title: "Run", status: "paused" },
      [],
      null,
      REF_TS
    );
    assert.equal(paused.pressureScore, 0);
    assert.equal(paused.eligibility, "PAUSED");
  });

  await t.test("HabitGoalPressure rises on missed cadence and low capacity", () => {
    const lowCap = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
      latestEnergySignal: {
        value: 0.15,
        status: "OBSERVED",
        provenance: "DIRECT_USER",
        confidence: 1.0,
        observedAtMs: REF_TS,
      },
    });
    const logs = [
      { userId: "u1", date: "2026-11-17", habits: { meditate: false }, mental: { stress: 4, scaleVersion: 5 as const } },
      { userId: "u1", date: "2026-11-18", habits: { meditate: false }, mental: { stress: 4, scaleVersion: 5 as const } },
      { userId: "u1", date: "2026-11-19", habits: { meditate: false }, mental: { stress: 5, scaleVersion: 5 as const } },
    ];
    const p = habitGoalPressureEngine.evaluate(
      { goalId: "g1", title: "Meditate", linkedHabitKey: "meditate", cadence: { frequency: "daily", targetPerWeek: 7 } },
      logs,
      lowCap,
      REF_TS
    );
    assert.ok(p.pressureScore >= 65, `Expected high pressure, got ${p.pressureScore}`);
    assert.equal(p.trend, "rising");
  });

  await t.test("UnifiedGlobalGoalPressure weights Mean + RMS + Peak + OverloadExcess", () => {
    const cap = capacityEstimator.compute({ referenceTimestampMs: REF_TS });
    const demand = demandAggregator.compute(
      [{ id: "t1", status: "pending", dueDate: "2026-11-20", energyCost: 5, estimatedDuration: 120 }],
      cap,
      "2026-11-20"
    );

    const goals: CanonicalGoalPressure[] = [
      {
        goalId: "g1",
        goalTitle: "Critical Launch",
        nature: "finite_deliverable",
        priority: "critical",
        eligibility: "ACTIVE",
        pressureScore: 90,
        normalizedPressure: 0.9,
        status: "toxic",
        trend: "rising",
        remainingEffortPoints: 12,
        progressPercent: 40,
        confidence: 0.9,
        axes: { urgencyOrCadence: 0.95, frictionOrSignalStrain: 0.7, capacityMismatch: 0.6, demandLoad: 0.8, strategicConflict: 0.1, momentum: 0.3 },
        factors: [],
        adaptations: [],
        explanation: "",
      },
      {
        goalId: "g2",
        goalTitle: "Calm Reading",
        nature: "habitual_cadence",
        priority: "low",
        eligibility: "ACTIVE",
        pressureScore: 10,
        normalizedPressure: 0.1,
        status: "aligned",
        trend: "falling",
        remainingEffortPoints: 1,
        progressPercent: 90,
        confidence: 0.9,
        axes: { urgencyOrCadence: 0.1, frictionOrSignalStrain: 0.1, capacityMismatch: 0.1, demandLoad: 0.1, strategicConflict: 0, momentum: 0.9 },
        factors: [],
        adaptations: [],
        explanation: "",
      },
    ];

    const res = unifiedGlobalGoalPressureEngine.compute(goals, demand);
    assert.equal(res.activeGoalCount, 2);
    assert.equal(res.highPressureGoalCount, 1);
    assert.ok(res.globalPressureScore >= 60);
    assert.equal(res.mode, "overloaded");
  });
});
