import test from "node:test";
import assert from "node:assert/strict";
import { CognitiveStateEngine } from "../worldv2/CognitiveStateEngine";
import { LifeStateEngine } from "../worldv2/LifeStateEngine";
import { WorldTrendEngine } from "../worldv2/WorldTrendEngine";
import { WorldModelV2 } from "../worldv2/WorldModelV2";
import { capacityEstimator } from "../worldv2/CapacityEstimator";
import { demandAggregator } from "../worldv2/DemandAggregator";
import { stateHistoryEngine, DailyStateEvaluationInput } from "../worldv2/StateHistoryEngine";
import { lifeEraEngine } from "../worldv2/LifeEraEngine";
import { trajectoryForecaster } from "../worldv2/TrajectoryForecaster";
import { createFrozenObservation } from "../telemetry/Observation";

const REF_TS = Date.UTC(2026, 10, 20, 14, 0, 0);

test("Phase 4: CognitiveState, LifeState V3, StateHistory, LifeEra & WorldModelV2 DAG", async (t) => {
  await t.test("CognitiveStateEngine picks newest observation in 24h window and reads Capacity directly", () => {
    const olderObs = createFrozenObservation({
      id: "obs-old",
      type: "ScheduleDensity",
      userId: "u1",
      timestamp: REF_TS - 10 * 3600_000,
      generatedAt: REF_TS,
      generatedBy: "test",
      confidence: 0.9,
      normalizedValue: 0.95, // high density 10h ago
      rawValue: 0.95,
      unit: "ratio",
      metadata: {},
      ownership: { sourceCollection: "test", sourceEntityId: "obs-old", originatingSubsystem: "test", createdAt: REF_TS },
    });
    const newerObs = createFrozenObservation({
      id: "obs-new",
      type: "ScheduleDensity",
      userId: "u1",
      timestamp: REF_TS - 1 * 3600_000,
      generatedAt: REF_TS,
      generatedBy: "test",
      confidence: 0.9,
      normalizedValue: 0.20, // low density 1h ago
      rawValue: 0.20,
      unit: "ratio",
      metadata: {},
      ownership: { sourceCollection: "test", sourceEntityId: "obs-new", originatingSubsystem: "test", createdAt: REF_TS },
    });
    const focusObs = createFrozenObservation({
      id: "obs-focus",
      type: "FocusLevel",
      userId: "u1",
      timestamp: REF_TS - 30 * 60_000,
      generatedAt: REF_TS,
      generatedBy: "test",
      confidence: 1.0,
      normalizedValue: 0.85,
      rawValue: 4.4,
      unit: "points",
      metadata: {},
      ownership: { sourceCollection: "test", sourceEntityId: "obs-focus", originatingSubsystem: "test", createdAt: REF_TS },
    });

    const cap = capacityEstimator.compute({
      referenceTimestampMs: REF_TS,
      latestEnergySignal: {
        value: 0.78,
        status: "OBSERVED",
        provenance: "DIRECT_USER",
        confidence: 1.0,
        observedAtMs: REF_TS - 1800_000,
      },
    });

    const cog = CognitiveStateEngine.getInstance().evaluate({
      userId: "u1",
      observations: [olderObs, newerObs, focusObs],
      currentTime: REF_TS,
      capacity: cap,
    });

    assert.ok(cap.rawCapacity !== null);
    assert.equal(cog.energy.estimate, Number(cap.rawCapacity.toFixed(3)));
    assert.equal(cog.capacityReference, cap.rawCapacity);
    assert.ok(cog.cognitiveLoad.estimate < 0.5, `Expected low cognitiveLoad from newest obs, got ${cog.cognitiveLoad.estimate}`);
    assert.ok((cog.mentalClarity?.estimate ?? 0) >= 0.7, "FocusLevel observation should boost mentalClarity");
  });

  await t.test("LifeStateEngine returns InsufficientData on low quality/missing evidence and WorldTrendEngine guards null", () => {
    const lsEmpty = LifeStateEngine.getInstance().evaluate({
      observations: [],
      telemetryQuality: {
        coverage: 0,
        completeness: 0,
        freshnessDays: 14,
        consistencyScore: 0,
        overallConfidence: 0.1,
        defects: { missingLogsCount: 14, hasSkippedDays: true, isStale: true, isSparse: true },
      },
    });
    assert.equal(lsEmpty.state, "InsufficientData");
    assert.equal(lsEmpty.skipStateHistoryCommit, true);

    const trends = WorldTrendEngine.getInstance().detectTrends({
      profile: {
        taskCompletionRate: null as any,
        executionConsistency: null as any,
      } as any,
      graphSnapshot: null,
    });
    assert.equal(trends.length, 0, "Null profile metrics must not emit fake Declining trends");
  });

  await t.test("StateHistoryEngine enforces hysteresis, Acute Burnout bypass, and skips InsufficientData", () => {
    const days: DailyStateEvaluationInput[] = [
      { date: "2026-11-01", candidateState: "Stable", candidateScore: 0.68, confidence: 0.85, capacityScore: 0.7, moodScore: 0.7 },
      // Marginal shift (< 0.08) on Day 2 -> must hold Stable
      { date: "2026-11-02", candidateState: "FocusedExecution", candidateScore: 0.72, confidence: 0.85, capacityScore: 0.72, moodScore: 0.72 },
      // InsufficientData on Day 3 -> must NOT switch or break block
      { date: "2026-11-03", candidateState: "InsufficientData", candidateScore: 0, confidence: 0.15, skipStateHistoryCommit: true },
      // Decisive FocusedExecution Day 1 & Day 2 -> switches on Day 5
      { date: "2026-11-04", candidateState: "FocusedExecution", candidateScore: 0.80, confidence: 0.9, capacityScore: 0.78, moodScore: 0.78 },
      { date: "2026-11-05", candidateState: "FocusedExecution", candidateScore: 0.82, confidence: 0.9, capacityScore: 0.80, moodScore: 0.80 },
      // Acute Burnout bypass (>= 0.82, conf >= 0.65) -> immediate switch
      { date: "2026-11-06", candidateState: "Burnout", candidateScore: 0.86, confidence: 0.80, capacityScore: 0.25, moodScore: 0.30 },
    ];

    const blocks = stateHistoryEngine.compressSequence(days);
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0].state, "Stable");
    assert.equal(blocks[0].durationDays, 2); // 11-01, 11-02 (11-03 skipped, switches on 11-04 at pendingDays=2)
    assert.equal(blocks[1].state, "FocusedExecution");
    assert.equal(blocks[1].durationDays, 2); // 11-04, 11-05
    assert.equal(blocks[2].state, "Burnout");
  });

  await t.test("LifeEraEngine segments blocks cleanly and TrajectoryForecaster projects 7-day outlook", () => {
    const blocks = stateHistoryEngine.compressSequence([
      { date: "2026-10-01", candidateState: "FocusedExecution", candidateScore: 0.80, confidence: 0.9, capacityScore: 0.78, moodScore: 0.75 },
      { date: "2026-10-02", candidateState: "FocusedExecution", candidateScore: 0.82, confidence: 0.9, capacityScore: 0.80, moodScore: 0.78 },
      { date: "2026-10-03", candidateState: "Burnout", candidateScore: 0.88, confidence: 0.85, capacityScore: 0.22, moodScore: 0.25 },
    ]);

    const eras = lifeEraEngine.segment(blocks);
    assert.equal(eras.length, 2, "FocusedExecution -> Burnout must trigger hard regime break");
    assert.equal(eras[1].narrative.title, "The Burnout Cycle");

    const cap = capacityEstimator.compute({ referenceTimestampMs: REF_TS });
    const dem = demandAggregator.compute([], cap, "2026-11-20");
    const forecast = trajectoryForecaster.forecast({ capacity: cap, demand: dem });
    assert.equal(forecast.horizonDays, 7);
    assert.ok(forecast.projectedCapacity >= 0 && forecast.projectedCapacity <= 1);
  });

  await t.test("WorldModelV2 computeKernelSnapshot is 100% deterministic under identical inputs", () => {
    const obs = [
      createFrozenObservation({
        id: "obs-e1",
        type: "MorningEnergy",
        userId: "u1",
        timestamp: REF_TS - 3600_000,
        generatedAt: REF_TS,
        generatedBy: "test",
        confidence: 1.0,
        normalizedValue: 0.75,
        rawValue: 4,
        unit: "points",
        metadata: {},
        ownership: { sourceCollection: "test", sourceEntityId: "obs-e1", originatingSubsystem: "test", createdAt: REF_TS },
      }),
    ];
    const snapA = WorldModelV2.getInstance().computeKernelSnapshot({
      userId: "u1",
      generationTimestamp: REF_TS,
      observations: obs,
    });
    const snapB = WorldModelV2.getInstance().computeKernelSnapshot({
      userId: "u1",
      generationTimestamp: REF_TS,
      observations: obs,
    });

    assert.equal(snapA.metadata.pipelineSignature, snapB.metadata.pipelineSignature);
    assert.equal(snapA.subsystems.lifeState.state, snapB.subsystems.lifeState.state);
  });
});
