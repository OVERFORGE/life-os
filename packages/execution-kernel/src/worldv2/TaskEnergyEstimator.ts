/**
 * TaskEnergyEstimator.ts
 * Phase 2 — Canonical 1-5 task energy estimation, convex effort points,
 * and damped Welford personal archetype learning.
 */

import { TASK_LEARNING_CONSTANTS } from "../pipeline/PipelineConstants";
import {
  EnergyCostSource,
  LearnedArchetypeStats,
  TaskEnergyEstimate,
  clampRange,
  coerceCanonicalTaskEnergyScale,
  computeTaskEffortPoints,
} from "../pipeline/CanonicalPipelineContracts";

export interface TaskEnergyEstimateInput {
  explicitEnergyCost?: unknown;
  llmSuggestedEnergyCost?: unknown;
  estimatedDuration?: unknown;
  categoryKey?: string | null;
  learnedProfile?: {
    learnedTaskArchetypes?: LearnedArchetypeStats[];
  } | null;
}

export function deriveDurationBucket(minutes: number): "short" | "medium" | "deep" {
  if (minutes <= TASK_LEARNING_CONSTANTS.DURATION_BUCKET_SHORT_MAX) return "short";
  if (minutes <= TASK_LEARNING_CONSTANTS.DURATION_BUCKET_MEDIUM_MAX) return "medium";
  return "deep";
}

export function deriveArchetypeKey(
  categoryKey: string | null | undefined,
  durationBucket: "short" | "medium" | "deep"
): string {
  const cleanCat = (categoryKey || "general")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_") || "general";
  return `${cleanCat}:${durationBucket}`;
}

export class TaskEnergyEstimator {
  public estimate(input: TaskEnergyEstimateInput): TaskEnergyEstimate {
    const rawDuration = Number(input.estimatedDuration);
    const estimatedDuration = Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.round(
          clampRange(
            rawDuration,
            TASK_LEARNING_CONSTANTS.MIN_DURATION_MINUTES,
            TASK_LEARNING_CONSTANTS.MAX_DURATION_MINUTES
          )
        )
      : TASK_LEARNING_CONSTANTS.DEFAULT_DURATION_MINUTES;

    const durationBucket = deriveDurationBucket(estimatedDuration);
    const archetypeKey = deriveArchetypeKey(input.categoryKey, durationBucket);

    let energyCost: 1 | 2 | 3 | 4 | 5;
    let source: EnergyCostSource;
    let confidence: number;
    let learnedObservationCount: number | undefined;

    const explicit = coerceCanonicalTaskEnergyScale(input.explicitEnergyCost);
    const learnedMatch = input.learnedProfile?.learnedTaskArchetypes?.find(
      (a) => a.archetypeKey === archetypeKey
    );

    if (explicit !== null) {
      energyCost = explicit;
      source = "USER_EXPLICIT";
      confidence = 1.0;
    } else if (
      learnedMatch &&
      !learnedMatch.manualOverride &&
      learnedMatch.observationCount >= TASK_LEARNING_CONSTANTS.MIN_OBSERVATIONS_FOR_LEARNED &&
      learnedMatch.confidence >= TASK_LEARNING_CONSTANTS.MIN_CONFIDENCE_FOR_LEARNED
    ) {
      energyCost = clampRange(Math.round(learnedMatch.learnedCost), 1, 5) as 1 | 2 | 3 | 4 | 5;
      source = "LEARNED_PERSONAL";
      confidence = Number(learnedMatch.confidence.toFixed(4));
      learnedObservationCount = learnedMatch.observationCount;
    } else {
      const llmSuggested = coerceCanonicalTaskEnergyScale(input.llmSuggestedEnergyCost);
      if (llmSuggested !== null) {
        energyCost = llmSuggested;
        source = "LLM_PREDICTED";
        confidence = 0.7;
      } else {
        energyCost = durationBucket === "short" ? 2 : durationBucket === "medium" ? 3 : 4;
        source = "RESEARCH_HEURISTIC";
        confidence = 0.55;
      }
    }

    const normalizedCost = Number(((energyCost - 1) / 4).toFixed(4));
    const effortPoints = computeTaskEffortPoints(energyCost, estimatedDuration);

    return {
      energyCost,
      normalizedCost,
      estimatedDuration,
      effortPoints,
      source,
      archetypeKey,
      confidence,
      learnedObservationCount,
    };
  }

  public updateArchetypeFromFeedback(
    existing: LearnedArchetypeStats | null | undefined,
    observedActualCostRaw: unknown,
    categoryKey: string | null | undefined,
    durationMinutes: number,
    observedAtMs: number,
    manualOverride: boolean = false
  ): LearnedArchetypeStats | null {
    const observedActualCost = coerceCanonicalTaskEnergyScale(observedActualCostRaw);
    if (observedActualCost === null) return null;

    const durationBucket = deriveDurationBucket(durationMinutes);
    const cleanCat = (categoryKey || "general")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_") || "general";
    const archetypeKey = `${cleanCat}:${durationBucket}`;

    if (!existing) {
      return {
        archetypeKey,
        categoryKey: cleanCat,
        durationBucket,
        learnedCost: observedActualCost,
        observationCount: 1,
        m2VarianceAccum: 0,
        standardDeviation: 0,
        confidence: Number(clampRange(1 / (1 + 3), 0.2, 0.95).toFixed(4)),
        manualOverride,
        pendingOutlierValue: null,
        lastObservedAtMs: observedAtMs,
      };
    }

    const n = existing.observationCount + 1;
    const isOutlier =
      existing.observationCount >= TASK_LEARNING_CONSTANTS.MIN_OBSERVATIONS_FOR_LEARNED &&
      Math.abs(observedActualCost - existing.learnedCost) >=
        TASK_LEARNING_CONSTANTS.OUTLIER_DELTA_THRESHOLD;
    const confirmedOutlier = isOutlier && existing.pendingOutlierValue === observedActualCost;

    const lr =
      isOutlier && !confirmedOutlier
        ? TASK_LEARNING_CONSTANTS.OUTLIER_DAMPENED_LR
        : clampRange(
            1 / (existing.observationCount + 2),
            TASK_LEARNING_CONSTANTS.MIN_LR,
            TASK_LEARNING_CONSTANTS.MAX_LR
          );

    const nextLearnedCost = clampRange(
      existing.learnedCost + lr * (observedActualCost - existing.learnedCost),
      1,
      5
    );

    const delta1 = observedActualCost - existing.learnedCost;
    const welfordMean = existing.learnedCost + delta1 / n;
    const delta2 = observedActualCost - welfordMean;
    const m2 = existing.m2VarianceAccum + delta1 * delta2;
    const sd = n > 1 ? Math.sqrt(Math.max(0, m2) / (n - 1)) : 0;

    const confidence = clampRange(
      (n / (n + 3)) * (1 - Math.min(0.4, sd / 4)),
      0.2,
      0.95
    );

    return {
      archetypeKey,
      categoryKey: cleanCat,
      durationBucket,
      learnedCost: Number(nextLearnedCost.toFixed(4)),
      observationCount: n,
      m2VarianceAccum: Number(m2.toFixed(4)),
      standardDeviation: Number(sd.toFixed(4)),
      confidence: Number(confidence.toFixed(4)),
      manualOverride: manualOverride || existing.manualOverride,
      pendingOutlierValue: isOutlier && !confirmedOutlier ? observedActualCost : null,
      lastObservedAtMs: observedAtMs,
    };
  }
}

export const taskEnergyEstimator = new TaskEnergyEstimator();
