/**
 * UnifiedGlobalGoalPressureEngine.ts
 * Phase 3 — Combines habit goals and finite deliverable goals into one canonical
 * Global Goal Pressure score (Weighted Mean 0.55 + RMS 0.25 + Peak 0.20 + OverloadExcess 0.20).
 */

import { GLOBAL_PRESSURE_CONSTANTS } from "../pipeline/PipelineConstants";
import {
  CanonicalGoalPressure,
  DemandSnapshot,
  GlobalGoalPressureResult,
  clamp01,
} from "../pipeline/CanonicalPipelineContracts";

const PRIORITY_WEIGHTS: Record<CanonicalGoalPressure["priority"], number> = {
  low: 0.75,
  medium: 1.0,
  high: 1.25,
  critical: 1.5,
};

// Q3 Option A: Supporting habits softly inform cadence drift (0.35x) so they never
// push overall LifeState into Burnout on their own relative to finite deliverables (1.0x).
const NATURE_WEIGHTS: Record<CanonicalGoalPressure["nature"], number> = {
  finite_deliverable: 1.0,
  habitual_cadence: 0.35,
};

export class UnifiedGlobalGoalPressureEngine {
  public compute(
    perGoal: CanonicalGoalPressure[],
    demand?: DemandSnapshot | null
  ): GlobalGoalPressureResult {
    const activeGoals = perGoal.filter((g) => g.eligibility === "ACTIVE");
    const activeGoalCount = activeGoals.length;

    const overloadExcess = demand
      ? clamp01(
          Math.max(
            0,
            demand.demandToCapacityRatio - GLOBAL_PRESSURE_CONSTANTS.OVERLOAD_THRESHOLD_RATIO
          ) / GLOBAL_PRESSURE_CONSTANTS.OVERLOAD_SCALE_DENOMINATOR
        )
      : 0;

    if (activeGoalCount === 0) {
      const norm = Number(
        clamp01(GLOBAL_PRESSURE_CONSTANTS.OVERLOAD_EXCESS_SHARE * overloadExcess).toFixed(4)
      );
      return {
        globalPressureScore: Math.round(norm * 100),
        normalizedGlobalPressure: norm,
        weightedMeanPressure: 0,
        rmsPressure: 0,
        peakPressure: 0,
        overloadExcess: Number(overloadExcess.toFixed(4)),
        mode: "idle",
        activeGoalCount: 0,
        highPressureGoalCount: 0,
        perGoal,
      };
    }

    let weightSum = 0;
    let weightedSum = 0;
    let sqSum = 0;
    let peak = 0;
    let highPressureGoalCount = 0;

    for (const g of activeGoals) {
      const p = clamp01(g.normalizedPressure);
      const w = (PRIORITY_WEIGHTS[g.priority] ?? 1.0) * (NATURE_WEIGHTS[g.nature] ?? 1.0);
      weightSum += w;
      weightedSum += w * p;
      sqSum += (p * (NATURE_WEIGHTS[g.nature] ?? 1.0)) ** 2;
      const effectiveP = p * (NATURE_WEIGHTS[g.nature] ?? 1.0);
      if (effectiveP > peak) peak = effectiveP;
      if (g.nature === "finite_deliverable" && g.pressureScore >= 65) highPressureGoalCount++;
    }

    const weightedMean = weightSum > 0 ? weightedSum / weightSum : 0;
    const rms = Math.sqrt(sqSum / activeGoalCount);

    const goalAggregate =
      GLOBAL_PRESSURE_CONSTANTS.GOAL_WEIGHTED_MEAN_WEIGHT * weightedMean +
      GLOBAL_PRESSURE_CONSTANTS.GOAL_RMS_WEIGHT * rms +
      GLOBAL_PRESSURE_CONSTANTS.GOAL_PEAK_WEIGHT * peak;

    const normalizedGlobalPressure = Number(
      clamp01(
        GLOBAL_PRESSURE_CONSTANTS.GOALS_SHARE * goalAggregate +
          GLOBAL_PRESSURE_CONSTANTS.OVERLOAD_EXCESS_SHARE * overloadExcess
      ).toFixed(4)
    );

    const mode: GlobalGoalPressureResult["mode"] =
      normalizedGlobalPressure >= GLOBAL_PRESSURE_CONSTANTS.MODE_OVERLOADED_THRESHOLD
        ? "overloaded"
        : normalizedGlobalPressure <= GLOBAL_PRESSURE_CONSTANTS.MODE_UNDERUTILIZED_THRESHOLD
        ? "underutilized"
        : "stable";

    return {
      globalPressureScore: Math.round(normalizedGlobalPressure * 100),
      normalizedGlobalPressure,
      weightedMeanPressure: Number(weightedMean.toFixed(4)),
      rmsPressure: Number(rms.toFixed(4)),
      peakPressure: Number(peak.toFixed(4)),
      overloadExcess: Number(overloadExcess.toFixed(4)),
      mode,
      activeGoalCount,
      highPressureGoalCount,
      perGoal,
    };
  }
}

export const unifiedGlobalGoalPressureEngine = new UnifiedGlobalGoalPressureEngine();
