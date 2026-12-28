/**
 * CapacityEstimator.ts
 * Phase 2 — Canonical present-moment Capacity estimator.
 *
 * Combines:
 * - Acute Energy (exponentially decayed toward personal baseline with 3.5h half-life)
 * - Sleep Recovery (from SleepRecoveryEngine)
 * - Strain Reserve (1 - normalized strain)
 * - Bounded 14d baseline delta offset [-0.08, +0.08]
 * - Intra-day task drain (3h half-life over today's completed effort points)
 *
 * Strictly uses W(...) so missing channels never coerce to 0.
 */

import { CAPACITY_CONSTANTS, POPULATION_PRIORS } from "../pipeline/PipelineConstants";
import {
  CapacitySnapshot,
  PersonalBaselineSnapshot,
  SignalValue,
  SleepRecoverySnapshot,
  clamp01,
  clampRange,
  missingSignal,
  weightedPresenceAverage,
} from "../pipeline/CanonicalPipelineContracts";

export interface CapacityInput {
  referenceTimestampMs: number;
  sleepRecovery?: SleepRecoverySnapshot | null;
  personalBaseline?: PersonalBaselineSnapshot | null;
  latestEnergySignal?: SignalValue | null;
  latestStrainSignal?: SignalValue | null;
  completedTasksToday?: Array<{ effortPoints: number; completedAtMs: number }>;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_MINUTE = 60_000;

export class CapacityEstimator {
  public compute(input: CapacityInput): CapacitySnapshot {
    const {
      referenceTimestampMs,
      sleepRecovery,
      personalBaseline,
      latestEnergySignal,
      latestStrainSignal,
      completedTasksToday = [],
    } = input;

    const baselineEnergy =
      personalBaseline?.dimensions.energy.blendedBaseline ?? POPULATION_PRIORS.energy;
    const baselineLoadPts =
      personalBaseline?.dimensions.dailyTaskLoadPts.blendedBaseline ??
      POPULATION_PRIORS.dailyTaskLoadPts;

    // 1. Acute Energy with 3.5h decay toward personal baseline
    let acuteEnergy: SignalValue = missingSignal("DIRECT_USER");
    if (
      latestEnergySignal &&
      latestEnergySignal.value !== null &&
      latestEnergySignal.status !== "MISSING" &&
      latestEnergySignal.status !== "INVALID"
    ) {
      const obsMs = latestEnergySignal.observedAtMs ?? referenceTimestampMs;
      const ageHours = Math.max(0, (referenceTimestampMs - obsMs) / MS_PER_HOUR);
      const decay = Math.exp((-Math.LN2 * ageHours) / CAPACITY_CONSTANTS.ACUTE_ENERGY_HALF_LIFE_HOURS);
      const decayedVal = clamp01(baselineEnergy + (latestEnergySignal.value - baselineEnergy) * decay);
      acuteEnergy = {
        ...latestEnergySignal,
        value: Number(decayedVal.toFixed(4)),
        confidence: Number(
          clamp01(latestEnergySignal.confidence * Math.max(0.45, decay)).toFixed(4)
        ),
      };
    }

    // 2. Sleep Recovery channel
    const recovery: SignalValue = sleepRecovery?.recoveryScore ?? missingSignal("SYSTEM");

    // 3. Strain Reserve = 1 - strain
    let strainReserve: SignalValue = missingSignal("DIRECT_USER");
    if (
      latestStrainSignal &&
      latestStrainSignal.value !== null &&
      latestStrainSignal.status !== "MISSING" &&
      latestStrainSignal.status !== "INVALID"
    ) {
      strainReserve = {
        ...latestStrainSignal,
        value: Number(clamp01(1 - latestStrainSignal.value).toFixed(4)),
      };
    }

    // Dynamic acute-energy weighting: fresh direct user check-ins (< 2h old) carry higher immediate weight
    let wAcute: number = CAPACITY_CONSTANTS.BASE_WEIGHTS.ACUTE_ENERGY;
    let wRec: number = CAPACITY_CONSTANTS.BASE_WEIGHTS.RECOVERY;
    let wStrain: number = CAPACITY_CONSTANTS.BASE_WEIGHTS.STRAIN_RESERVE;
    if (
      latestEnergySignal &&
      latestEnergySignal.value !== null &&
      (latestEnergySignal.provenance === "DIRECT_USER" ||
        latestEnergySignal.provenance === "CONVERSATION_EXPLICIT")
    ) {
      const obsMs = latestEnergySignal.observedAtMs ?? referenceTimestampMs;
      const ageHours = Math.max(0, (referenceTimestampMs - obsMs) / MS_PER_HOUR);
      if (ageHours <= 2.0) {
        const freshness = Math.max(0, 1 - ageHours / 2.0);
        wAcute = Number((0.45 + 0.15 * freshness).toFixed(3));
        wRec = Number((0.35 - 0.10 * freshness).toFixed(3));
        wStrain = Number((0.20 - 0.05 * freshness).toFixed(3));
      }
    }

    const baseCapacity = weightedPresenceAverage(
      [
        { signal: acuteEnergy, weight: wAcute },
        { signal: recovery, weight: wRec },
        { signal: strainReserve, weight: wStrain },
      ],
      "HYBRID"
    );

    // 4. Bounded 14d baseline delta offset [-0.08, +0.08]
    const energyDim = personalBaseline?.dimensions.energy;
    const baselineOffset =
      energyDim &&
      energyDim.confidence >= CAPACITY_CONSTANTS.BASELINE_OFFSET_MIN_CONFIDENCE &&
      energyDim.deltaRecentVsBaseline !== null
        ? Number(
            clampRange(
              CAPACITY_CONSTANTS.BASELINE_OFFSET_GAIN * energyDim.deltaRecentVsBaseline,
              -CAPACITY_CONSTANTS.BASELINE_OFFSET_MAX,
              CAPACITY_CONSTANTS.BASELINE_OFFSET_MAX
            ).toFixed(4)
          )
        : 0;

    // 5. Intra-day task drain (half-life = 180m)
    let decayedEffortPts = 0;
    for (const done of completedTasksToday) {
      if (done.completedAtMs > referenceTimestampMs || done.effortPoints <= 0) continue;
      const ageMin = Math.max(0, (referenceTimestampMs - done.completedAtMs) / MS_PER_MINUTE);
      const decay = Math.exp((-Math.LN2 * ageMin) / CAPACITY_CONSTANTS.TASK_DRAIN_HALF_LIFE_MINUTES);
      decayedEffortPts += done.effortPoints * decay;
    }

    const intraDayDrain = Number(
      Math.min(
        CAPACITY_CONSTANTS.TASK_DRAIN_MAX,
        CAPACITY_CONSTANTS.TASK_DRAIN_SCALE * (decayedEffortPts / Math.max(4, baselineLoadPts))
      ).toFixed(4)
    );

    const rawCapacity =
      baseCapacity.value === null
        ? null
        : Number(clamp01(baseCapacity.value + baselineOffset - intraDayDrain).toFixed(4));

    const effectiveCap = rawCapacity ?? CAPACITY_CONSTANTS.NEUTRAL_MISSING_PRIOR;
    const safeDivisor = Number(
      Math.max(CAPACITY_CONSTANTS.DIVISOR_SAFE_FLOOR, effectiveCap).toFixed(4)
    );

    const effortBudgetPts = Number(
      (
        baselineLoadPts *
        (CAPACITY_CONSTANTS.BUDGET_BASE_FACTOR + CAPACITY_CONSTANTS.BUDGET_CAP_GAIN * effectiveCap)
      ).toFixed(3)
    );

    let status: CapacitySnapshot["status"] = "MISSING";
    if (rawCapacity !== null) {
      if (rawCapacity >= 0.8) status = "PEAK";
      else if (rawCapacity >= 0.6) status = "HEALTHY";
      else if (rawCapacity >= 0.4) status = "MODERATE";
      else if (rawCapacity >= 0.22) status = "LOW";
      else status = "DEPLETED";
    }

    return {
      acuteEnergy,
      recovery,
      strainReserve,
      baselineOffset,
      intraDayDrain,
      rawCapacity,
      safeDivisor,
      effortBudgetPts,
      status,
      confidence: baseCapacity.confidence,
    };
  }
}

export const capacityEstimator = new CapacityEstimator();
