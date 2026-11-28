/**
 * TrajectoryForecaster.ts
 * Phase 4 — Deterministic 7-Day Operational Trajectory Forecaster.
 */

import {
  CapacitySnapshot,
  DemandSnapshot,
  GlobalGoalPressureResult,
  PersonalBaselineSnapshot,
  SleepRecoverySnapshot,
  clamp01,
} from "../pipeline/CanonicalPipelineContracts";

export interface TrajectoryForecast {
  horizonDays: number;
  projectedCapacity: number;
  projectedDemandRatio: number;
  burnoutRisk: number;
  recoveryReadiness: number;
  trajectoryLabel: "compounding" | "steady" | "straining" | "overloading";
  summary: string;
}

export class TrajectoryForecaster {
  private static instance: TrajectoryForecaster;

  static getInstance(): TrajectoryForecaster {
    if (!TrajectoryForecaster.instance) {
      TrajectoryForecaster.instance = new TrajectoryForecaster();
    }
    return TrajectoryForecaster.instance;
  }

  public forecast(input: {
    capacity: CapacitySnapshot;
    demand: DemandSnapshot;
    sleepRecovery?: SleepRecoverySnapshot | null;
    baseline?: PersonalBaselineSnapshot | null;
    globalPressure?: GlobalGoalPressureResult | null;
    horizonDays?: number;
  }): TrajectoryForecast {
    const horizonDays = input.horizonDays ?? 7;
    const capRaw = input.capacity.rawCapacity ?? 0.55;
    const baselineEnergy = input.baseline?.dimensions?.energy?.blendedBaseline ?? 0.6;
    const sleepScore = input.sleepRecovery?.recoveryScore?.value ?? 0.65;
    const pressure = input.globalPressure?.normalizedGlobalPressure ?? 0.3;

    const projectedCapacity = Number(
      clamp01(
        0.50 * capRaw +
          0.30 * sleepScore +
          0.20 * baselineEnergy -
          0.10 * Math.max(0, input.demand.demandToCapacityRatio - 1.0)
      ).toFixed(4)
    );

    const projectedDemandRatio = Number(
      Math.max(
        0,
        input.demand.demandToCapacityRatio * (1 - 0.15 * (projectedCapacity - capRaw))
      ).toFixed(4)
    );

    const burnoutRisk = Number(
      clamp01(
        0.40 * (1 - projectedCapacity) +
          0.35 * pressure +
          0.25 * clamp01(Math.max(0, projectedDemandRatio - 0.85))
      ).toFixed(4)
    );

    const recoveryReadiness = Number(
      clamp01(0.55 * sleepScore + 0.45 * projectedCapacity).toFixed(4)
    );

    let trajectoryLabel: TrajectoryForecast["trajectoryLabel"] = "steady";
    if (burnoutRisk >= 0.65 || projectedDemandRatio >= 1.35) {
      trajectoryLabel = "overloading";
    } else if (burnoutRisk >= 0.45 || projectedDemandRatio >= 1.05) {
      trajectoryLabel = "straining";
    } else if (projectedCapacity >= 0.72 && projectedDemandRatio <= 0.85) {
      trajectoryLabel = "compounding";
    }

    return {
      horizonDays,
      projectedCapacity,
      projectedDemandRatio,
      burnoutRisk,
      recoveryReadiness,
      trajectoryLabel,
      summary: `${horizonDays}-day outlook is ${trajectoryLabel} (projected capacity ${Math.round(
        projectedCapacity * 100
      )}%, burnout risk ${Math.round(burnoutRisk * 100)}%).`,
    };
  }
}

export const trajectoryForecaster = TrajectoryForecaster.getInstance();
