import test from "node:test";
import assert from "node:assert/strict";
import { personalBaselineEngine } from "../worldv2/PersonalBaselineEngine";
import {
  computeSleepMidpointMinutes,
  sleepRecoveryEngine,
} from "../worldv2/SleepRecoveryEngine";
import { calculateCanonicalTelemetryQuality } from "../telemetry/TelemetryQuality";
import { ObservationMapper, getLatestObservation } from "../telemetry/ObservationMapper";

const REF_TS = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY_MS = 86_400_000;

test("Phase 1: Telemetry Quality, Personal Baseline & Sleep Recovery", async (t) => {
  await t.test("TelemetryQuality is orthogonal and deduplicates same-day logs", () => {
    const dates = [
      new Date(REF_TS - 1 * DAY_MS),
      new Date(REF_TS - 1 * DAY_MS), // duplicate day
      new Date(REF_TS - 2 * DAY_MS),
      new Date(REF_TS - 3 * DAY_MS),
    ];
    const q = calculateCanonicalTelemetryQuality({
      logDates: dates,
      fieldCompletenessRatio: 0.75,
      referenceTimestamp: REF_TS,
      requiredWindowDays: 14,
      provenanceWeights: [1.0, 0.95],
    });
    assert.equal(q.defects.observedDaysCount, 3);
    assert.equal(q.defects.missingDaysCount, 11);
    assert.equal(q.freshnessRetention, 1.0); // 1 day <= grace 1
    assert.equal(q.defects.isSparse, true);
    assert.ok(q.overallConfidence > 0.15 && q.overallConfidence < 0.25);
  });

  await t.test("PersonalBaseline blends prior with shrinkage k=21 and uses circular sleep midpoint", () => {
    const empty = personalBaselineEngine.compute("u1", {}, REF_TS);
    assert.equal(empty.dimensions.sleepHours.maturity, "NEW_USER_PRIOR");
    assert.equal(empty.dimensions.sleepHours.blendedBaseline, 7.5);
    assert.equal(empty.dimensions.sleepHours.confidence, 0.2);

    // 21 nights of 6.5h sleep -> alpha = 0.5 -> blended ~7.0h
    const sleepSeries = Array.from({ length: 21 }, (_, idx) => ({
      value: 6.5,
      observedAtMs: REF_TS - (idx + 1) * DAY_MS,
    }));
    // Circular midpoint around midnight: 23:45 (1425m) and 00:15 (15m) -> empirical midpoint ~00:00 (0m)
    const midpoints = Array.from({ length: 21 }, (_, idx) => ({
      value: idx % 2 === 0 ? 1425 : 15,
      observedAtMs: REF_TS - (idx + 1) * DAY_MS,
    }));

    const snap = personalBaselineEngine.compute(
      "u1",
      { sleepHours: sleepSeries, sleepMidpointMin: midpoints },
      REF_TS
    );
    assert.equal(snap.dimensions.sleepHours.maturity, "ESTABLISHED");
    assert.equal(snap.dimensions.sleepHours.alpha, 0.5);
    assert.ok(Math.abs(snap.dimensions.sleepHours.blendedBaseline - 7.0) < 0.05);
    // Circular empirical mean near 0/1440 (NOT noon 720!)
    const empMid = snap.dimensions.sleepMidpointMin.empiricalMean!;
    assert.ok(empMid < 30 || empMid > 1410, `Expected near midnight, got ${empMid}`);
  });

  await t.test("SleepRecovery uses U-shaped duration adequacy with catch-up recovery protection", () => {
    const normal = sleepRecoveryEngine.computeDurationAdequacyForNight(7.5, 7.5, 7.5);
    assert.equal(normal.adequacy, 1.0);

    const short = sleepRecoveryEngine.computeDurationAdequacyForNight(5.0, 7.5, 7.5);
    assert.ok(short.adequacy > 0.25 && short.adequacy < 0.5);

    // Unprompted chronic oversleep (10.5h after normal 7.5h) is penalized
    const chronicOversleep = sleepRecoveryEngine.computeDurationAdequacyForNight(10.5, 7.5, 7.5);
    assert.equal(chronicOversleep.isCatchupNight, false);
    assert.ok(chronicOversleep.adequacy < 0.7);

    // Catch-up night (10.0h right after 5.0h deficit) is protected at 0.90
    const catchup = sleepRecoveryEngine.computeDurationAdequacyForNight(10.0, 7.5, 5.0);
    assert.equal(catchup.isCatchupNight, true);
    assert.equal(catchup.adequacy, 0.9);
  });

  await t.test("SleepRecovery computes circular regularity and omits missing channels cleanly", () => {
    assert.equal(computeSleepMidpointMinutes("23:30", "07:30"), 210); // 03:30 AM

    const snap = sleepRecoveryEngine.compute(
      [
        { date: "2026-11-17", observedAtMs: REF_TS - 3 * DAY_MS, hours: 7.5, sleepTime: "23:30", wakeTime: "07:00" },
        { date: "2026-11-18", observedAtMs: REF_TS - 2 * DAY_MS, hours: 7.5, sleepTime: "23:40", wakeTime: "07:10" },
        { date: "2026-11-19", observedAtMs: REF_TS - 1 * DAY_MS, hours: 7.5, sleepTime: "23:30", wakeTime: "07:00" },
      ],
      REF_TS
    );
    assert.equal(snap.sleepQuality.status, "MISSING");
    assert.equal(snap.sleepRegularity.status, "OBSERVED");
    assert.ok((snap.sleepRegularity.value ?? 0) > 0.9);
    assert.ok((snap.recoveryScore.value ?? 0) > 0.95);
  });

  await t.test("ObservationMapper normalizes 1-5 & 1-10 without zero-imputation and getLatestObservation returns newest", () => {
    const obs = ObservationMapper.toObservations({
      userId: "u1",
      generationTimestamp: REF_TS,
      dailyLogs: [
        { userId: "u1", date: "2026-11-18", mental: { energy: 1, stress: 5, scaleVersion: 5 } },
        { userId: "u1", date: "2026-11-19", mental: { energy: 5, stress: 1, scaleVersion: 5 }, habits: {} },
      ],
      tasks: [],
      goals: [],
    });

    const latestEnergy = getLatestObservation(obs, "MorningEnergy");
    assert.equal(latestEnergy?.normalizedValue, 1.0);
    const latestStress = getLatestObservation(obs, "HighPhysiologicalStress");
    assert.equal(latestStress?.normalizedValue, 0.0);
    // Empty habits object must NOT emit fake HabitDecay = 0
    assert.equal(getLatestObservation(obs, "HabitDecay"), undefined);
  });
});
