import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clamp01,
  coerceCanonicalTaskEnergyScale,
  computeTaskEffortPoints,
  normalizeRatingSignal,
  normalizeWearableScore,
  validateSleepDurationHours,
  weightedPresenceAverage,
  missingSignal,
} from "../pipeline/CanonicalPipelineContracts";
import {
  BASELINE_CONSTANTS,
  GLOBAL_PRESSURE_CONSTANTS,
  TELEMETRY_QUALITY_CONSTANTS,
} from "../pipeline/PipelineConstants";
import { calculateCanonicalTelemetryQuality, calculateTelemetryQuality } from "../telemetry/TelemetryQuality";
import { unifiedGlobalGoalPressureEngine } from "../worldv2/UnifiedGlobalGoalPressureEngine";
import { demandAggregator } from "../worldv2/DemandAggregator";
import { capacityEstimator } from "../worldv2/CapacityEstimator";

describe("Phase 0: Frozen Canonical Pipeline Contracts & Reference Formulas", () => {
  it("normalizes 1-5, legacy 1-10, wearable 0-100, sleep bounds, and flags INVALID without zero coercion", () => {
    const r5 = normalizeRatingSignal(4, 5, "DIRECT_USER", 1000);
    assert.equal(r5.status, "OBSERVED");
    assert.equal(r5.value, 0.75);

    const r10 = normalizeRatingSignal(7, 10, "DIRECT_USER", 1000);
    assert.equal(r10.status, "OBSERVED");
    assert.ok(Math.abs((r10.value ?? 0) - 0.6667) < 1e-3);

    const outOfRange = normalizeRatingSignal(99, 5, "DIRECT_USER", 1000);
    assert.equal(outOfRange.status, "INVALID");
    assert.equal(outOfRange.value, null);

    const wearableValid = normalizeWearableScore(82, 1000);
    assert.equal(wearableValid.value, 0.82);

    const badSleep = validateSleepDurationHours(22.0, "WEARABLE", 1000);
    assert.equal(badSleep.status, "INVALID");
    assert.equal(badSleep.value, null);

    assert.equal(coerceCanonicalTaskEnergyScale(9), 5);
    assert.equal(coerceCanonicalTaskEnergyScale(1), 1);
    assert.equal(coerceCanonicalTaskEnergyScale(99), null);
  });

  it("redistributes weights cleanly in weightedPresenceAverage and returns MISSING when all inputs absent", () => {
    const allMissing = weightedPresenceAverage([
      { signal: missingSignal(), weight: 0.45 },
      { signal: missingSignal(), weight: 0.35 },
      { signal: missingSignal(), weight: 0.20 },
    ]);
    assert.equal(allMissing.status, "MISSING");
    assert.equal(allMissing.value, null);
    assert.equal(allMissing.confidence, 0);

    const partial = weightedPresenceAverage([
      { signal: normalizeRatingSignal(4, 5, "DIRECT_USER", 100), weight: 0.50 }, // 0.75
      { signal: missingSignal(), weight: 0.50 },
    ]);
    assert.equal(partial.status, "OBSERVED");
    assert.equal(partial.value, 0.75);
    assert.ok(partial.confidence > 0.7 && partial.confidence < 1.0);
  });

  it("computes orthogonal TelemetryQuality without double-penalizing missed days", () => {
    const refTs = Date.UTC(2026, 10, 20, 12, 0, 0);
    const logDates = Array.from({ length: 7 }, (_, i) => new Date(refTs - i * 86_400_000));
    const report = calculateCanonicalTelemetryQuality({
      logDates,
      fieldCompletenessRatio: 3 / TELEMETRY_QUALITY_CONSTANTS.CORE_FIELDS_PER_DAY,
      referenceTimestamp: refTs,
      requiredWindowDays: TELEMETRY_QUALITY_CONSTANTS.WINDOW_DAYS,
      provenanceWeights: [1.0],
    });
    assert.ok(Math.abs(report.overallConfidence - 0.44375) < 1e-4);

    // Parity check on legacy wrapper calculateTelemetryQuality (rounded to 2dp)
    const legacy = calculateTelemetryQuality(
      logDates,
      TELEMETRY_QUALITY_CONSTANTS.WINDOW_DAYS,
      3 / TELEMETRY_QUALITY_CONSTANTS.CORE_FIELDS_PER_DAY,
      refTs
    );
    assert.ok(Math.abs(legacy.overallConfidence - 0.44) < 1e-6);

    // 1/14 days @ 4/4 fields must NOT inflate to ~0.49; multiplicative formula yields 1/14 * 1.0 = 0.0714
    const sparse = calculateCanonicalTelemetryQuality({
      logDates: [new Date(refTs)],
      fieldCompletenessRatio: 1.0,
      referenceTimestamp: refTs,
      requiredWindowDays: TELEMETRY_QUALITY_CONSTANTS.WINDOW_DAYS,
      provenanceWeights: [1.0],
    });
    assert.ok(Math.abs(sparse.overallConfidence - 1 / 14) < 1e-4);
  });

  it("verifies Personal Baseline shrinkage maturity curve at n=21 and n=60", () => {
    const prior = 7.5;
    const emp = 6.7;
    const a21 = 21 / (21 + BASELINE_CONSTANTS.SHRINKAGE_K);
    assert.equal(a21, 0.5);
    assert.ok(Math.abs(((1 - a21) * prior + a21 * emp) - 7.1) < 1e-4);

    const a60 = 60 / (60 + BASELINE_CONSTANTS.SHRINKAGE_K);
    assert.ok(Math.abs(a60 - 0.7407) < 1e-3);
    assert.ok(Math.abs(((1 - a60) * prior + a60 * emp) - 6.9074) < 1e-3);
  });

  it("computes convex Task Effort Points distinguishing trivial from deep work", () => {
    const trivial = computeTaskEffortPoints(1, 10); // Boil milk
    const deep = computeTaskEffortPoints(5, 90);    // Deep refactor
    assert.ok(Math.abs(trivial - 0.117) < 1e-2);
    assert.ok(Math.abs(deep - 8.55) < 1e-2);
    assert.ok(deep > trivial * 50);
  });

  it("verifies Global Goal Pressure RMS + Peak concentration prevents hiding 1 toxic goal under 4 calm goals", () => {
    const s1 = 1.46;
    const p1 = 0.90;
    const sLow = 0.35; // x4 = 1.40
    const pLow = 0.12;
    const sumS = s1 + 4 * sLow;
    const wMean = (s1 * p1 + 4 * sLow * pLow) / sumS;
    const rms = Math.sqrt((s1 * p1 * p1 + 4 * sLow * pLow * pLow) / sumS);
    const peak = 0.90;
    const gGoals =
      GLOBAL_PRESSURE_CONSTANTS.GOAL_WEIGHTED_MEAN_WEIGHT * wMean +
      GLOBAL_PRESSURE_CONSTANTS.GOAL_RMS_WEIGHT * rms +
      GLOBAL_PRESSURE_CONSTANTS.GOAL_PEAK_WEIGHT * peak;

    assert.ok(Math.abs(gGoals - 0.627) < 0.01);

    // Verify real UnifiedGlobalGoalPressureEngine preserves toxic goal signal
    const cap = capacityEstimator.compute({ referenceTimestampMs: Date.UTC(2026, 10, 20, 12, 0, 0) });
    const dem = demandAggregator.compute([], cap, "2026-11-20");
    const engineRes = unifiedGlobalGoalPressureEngine.compute(
      [
        {
          goalId: "toxic",
          goalTitle: "Toxic Goal",
          nature: "finite_deliverable",
          priority: "critical",
          eligibility: "ACTIVE",
          pressureScore: 90,
          normalizedPressure: 0.9,
          status: "strained",
          trend: "rising",
          remainingEffortPoints: 20,
          progressPercent: 10,
          confidence: 0.9,
          axes: { urgencyOrCadence: 0.9, frictionOrSignalStrain: 0.8, capacityMismatch: 0.8, demandLoad: 0.5, strategicConflict: 0, momentum: 0.2 },
          factors: [],
          adaptations: [],
          explanation: "",
        },
        ...Array.from({ length: 4 }, (_, i) => ({
          goalId: `calm-${i}`,
          goalTitle: `Calm Goal ${i}`,
          nature: "habitual_cadence" as const,
          priority: "low" as const,
          eligibility: "ACTIVE" as const,
          pressureScore: 12,
          normalizedPressure: 0.12,
          status: "aligned" as const,
          trend: "stable" as const,
          remainingEffortPoints: 0,
          progressPercent: 80,
          confidence: 0.9,
          axes: { urgencyOrCadence: 0.1, frictionOrSignalStrain: 0.1, capacityMismatch: 0.1, demandLoad: 0.2, strategicConflict: 0, momentum: 0.8 },
          factors: [],
          adaptations: [],
          explanation: "",
        })),
      ],
      dem
    );
    assert.equal(engineRes.highPressureGoalCount, 1);
    assert.equal(engineRes.peakPressure, 0.9);
    assert.ok(engineRes.normalizedGlobalPressure > 0.35);
  });
});
