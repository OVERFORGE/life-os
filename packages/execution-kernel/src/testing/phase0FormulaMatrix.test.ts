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
    const cDays = 7 / TELEMETRY_QUALITY_CONSTANTS.WINDOW_DAYS; // 0.50
    const cFields = 3 / TELEMETRY_QUALITY_CONSTANTS.CORE_FIELDS_PER_DAY; // 0.75
    const rFresh = 1.0; // deltaDays = 1 <= grace
    const rProv = 1.0;
    const q = clamp01(
      cDays *
        (TELEMETRY_QUALITY_CONSTANTS.DAY_COVERAGE_BASE_WEIGHT +
          TELEMETRY_QUALITY_CONSTANTS.FIELD_COMPLETENESS_WEIGHT * cFields) *
        rFresh *
        rProv
    );
    assert.ok(Math.abs(q - 0.44375) < 1e-4);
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
  });
});
