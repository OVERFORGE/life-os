/**
 * DemandAggregator.ts
 * Phase 2 — Unified deduplicated pending workload & Capacity-normalized Demand score.
 */

import { DEMAND_CONSTANTS } from "../pipeline/PipelineConstants";
import {
  CapacitySnapshot,
  DemandSnapshot,
  clamp01,
  coerceCanonicalTaskEnergyScale,
  computeTaskEffortPoints,
} from "../pipeline/CanonicalPipelineContracts";

export interface DemandTaskItem {
  id: string;
  status?: string;
  dueDate?: string | Date | null;
  energyCost?: unknown;
  estimatedDuration?: number | null;
}

const MS_PER_DAY = 86_400_000;

export class DemandAggregator {
  public compute(
    tasks: DemandTaskItem[],
    capacity: CapacitySnapshot,
    referenceDateIso: string
  ): DemandSnapshot {
    const dedup = new Map<string, DemandTaskItem>();
    for (const t of tasks) {
      if (!t.id) continue;
      if (!dedup.has(t.id)) dedup.set(t.id, t);
    }

    const refMs = Date.parse(`${referenceDateIso.slice(0, 10)}T12:00:00Z`);
    let uniquePendingTaskCount = 0;
    let immediateTaskCount = 0;
    let immediateEffortPts = 0;
    let nearHorizonEffortPts = 0;

    for (const task of dedup.values()) {
      const status = (task.status || "pending").toLowerCase();
      if (status === "completed" || status === "skipped") continue;

      uniquePendingTaskCount++;
      const cost = coerceCanonicalTaskEnergyScale(task.energyCost) ?? 3;
      const duration = task.estimatedDuration ?? 30;
      const pts = computeTaskEffortPoints(cost, duration);

      let dayDelta = 0;
      if (task.dueDate) {
        const dueStr =
          task.dueDate instanceof Date
            ? task.dueDate.toISOString().slice(0, 10)
            : String(task.dueDate).slice(0, 10);
        const dueMs = Date.parse(`${dueStr}T12:00:00Z`);
        if (Number.isFinite(dueMs) && Number.isFinite(refMs)) {
          dayDelta = Math.round((dueMs - refMs) / MS_PER_DAY);
        }
      }

      if (dayDelta <= 0) {
        immediateEffortPts += pts;
        immediateTaskCount++;
      } else if (dayDelta <= DEMAND_CONSTANTS.NEAR_HORIZON_MAX_DAYS) {
        nearHorizonEffortPts += DEMAND_CONSTANTS.NEAR_HORIZON_WEIGHT * pts;
      }
    }

    const scheduleDensityFactor = Number(
      (1 + DEMAND_CONSTANTS.SCHEDULE_DENSITY_GAIN * clamp01((immediateTaskCount - 3) / 6)).toFixed(4)
    );

    const totalWeightedPts = (immediateEffortPts + nearHorizonEffortPts) * scheduleDensityFactor;
    const budgetPts = Math.max(1, capacity.effortBudgetPts);
    const demandToCapacityRatio = Number((totalWeightedPts / budgetPts).toFixed(4));

    const demandScore = Number(
      clamp01(
        Math.log1p(demandToCapacityRatio) / Math.log1p(DEMAND_CONSTANTS.LOG_RATIO_CAP_MULTIPLIER)
      ).toFixed(4)
    );

    return {
      uniquePendingTaskCount,
      immediateEffortPts: Number(immediateEffortPts.toFixed(3)),
      nearHorizonEffortPts: Number(nearHorizonEffortPts.toFixed(3)),
      scheduleDensityFactor,
      demandToCapacityRatio,
      demandScore,
    };
  }
}

export const demandAggregator = new DemandAggregator();
