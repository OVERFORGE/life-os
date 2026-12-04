/**
 * SimulationAnomalyDetector — Day-Level Invariant & Integrity Verifier (V1.1)
 */

import { CanonicalDayProjection } from "../execution/services/snapshotHasher";
import { GeneratedSyntheticDay } from "../generator/syntheticLifeGenerator";

export interface SimulationAnomaly {
  code: string;
  severity: "ERROR" | "WARN";
  metric: string;
  message: string;
}

export interface AnomalyDetectionInput {
  day: GeneratedSyntheticDay;
  projection: CanonicalDayProjection;
  dayHash: string;
  cumulativeHash: string;
  outboxStats?: {
    totalFailed: number;
    totalDeadLetter: number;
  } | null;
  prevStateHistoryDurationDays?: number;
  prevStateHistoryState?: string | null;
}

function checkUnitInterval(
  anomalies: SimulationAnomaly[],
  metric: string,
  val: number | null | undefined
): void {
  if (val === null || val === undefined) return;
  if (!Number.isFinite(val)) {
    anomalies.push({
      code: "NAN_OR_INFINITE_METRIC",
      severity: "ERROR",
      metric,
      message: `${metric} is non-finite (${String(val)})`,
    });
    return;
  }
  if (val < -1e-6 || val > 1 + 1e-6) {
    anomalies.push({
      code: "METRIC_OUT_OF_BOUNDS",
      severity: "ERROR",
      metric,
      message: `${metric} (${val}) is outside [0, 1]`,
    });
  }
}

export function detectDayAnomalies(input: AnomalyDetectionInput): SimulationAnomaly[] {
  const anomalies: SimulationAnomaly[] = [];
  const { day, projection, dayHash, cumulativeHash, outboxStats } = input;
  const out = projection.canonicalOutputs;

  // 1. Finite & [0,1] bounds checks
  checkUnitInterval(anomalies, "telemetryQuality.overallConfidence", out.telemetryQuality.overallConfidence);
  checkUnitInterval(anomalies, "capacity.rawCapacity", out.capacity.rawCapacity);
  checkUnitInterval(anomalies, "demand.demandScore", out.demand.demandScore);
  checkUnitInterval(anomalies, "sleepRecovery.recoveryScore", out.sleepRecovery.recoveryScore);
  checkUnitInterval(anomalies, "goalPressure.normalizedGlobalPressure", out.goalPressure.normalizedGlobalPressure);
  checkUnitInterval(anomalies, "cognitiveState.cognitiveLoad", out.cognitiveState.cognitiveLoad);
  checkUnitInterval(anomalies, "cognitiveState.strain", out.cognitiveState.strain);
  checkUnitInterval(anomalies, "cognitiveState.focusReadiness", out.cognitiveState.focusReadiness);
  checkUnitInterval(anomalies, "cognitiveState.mentalClarity", out.cognitiveState.mentalClarity);
  checkUnitInterval(anomalies, "lifeState.confidence", out.lifeState.confidence);
  checkUnitInterval(anomalies, "trajectory.burnoutRisk", out.trajectory.burnoutRisk);

  if (!Number.isFinite(out.capacity.safeDivisor) || out.capacity.safeDivisor <= 0) {
    anomalies.push({
      code: "METRIC_OUT_OF_BOUNDS",
      severity: "ERROR",
      metric: "capacity.safeDivisor",
      message: `capacity.safeDivisor must be > 0, got ${out.capacity.safeDivisor}`,
    });
  }

  // 2. Canonical 3-category check-in invariants
  if (day.scheduledEnergyCheckins.length !== day.configuredCheckinCount) {
    anomalies.push({
      code: "CHECKIN_SLOT_COUNT_MISMATCH",
      severity: "ERROR",
      metric: "scheduledEnergyCheckins.length",
      message: `Expected ${day.configuredCheckinCount} scheduled check-in slots, got ${day.scheduledEnergyCheckins.length}`,
    });
  }

  const suppressionCounts = new Map<string, number>();
  for (const slot of day.scheduledEnergyCheckins) {
    if (slot.status === "SUPPRESSED" && slot.suppressedByLogicalEventKey) {
      suppressionCounts.set(
        slot.suppressedByLogicalEventKey,
        (suppressionCounts.get(slot.suppressedByLogicalEventKey) ?? 0) + 1
      );
    }
  }
  for (const [evKey, count] of suppressionCounts.entries()) {
    if (count > 1) {
      anomalies.push({
        code: "SUPPRESSION_LIMIT_EXCEEDED",
        severity: "ERROR",
        metric: "taskEnergyFeedback.suppression",
        message: `Task feedback ${evKey} suppressed ${count} slots (max allowed: 1)`,
      });
    }
  }

  for (const fb of day.taskEnergyFeedback) {
    if (fb.currentEnergy === null && fb.suppressedSlotIndex !== null) {
      anomalies.push({
        code: "SUPPRESSION_WITHOUT_ENERGY",
        severity: "ERROR",
        metric: "taskEnergyFeedback.suppressedSlotIndex",
        message: `Task feedback ${fb.logicalEventKey} without currentEnergy suppressed slot ${fb.suppressedSlotIndex}`,
      });
    }
  }

  // 3. Outbox failure check in full_pipeline
  if (outboxStats && (outboxStats.totalFailed > 0 || outboxStats.totalDeadLetter > 0)) {
    anomalies.push({
      code: "OUTBOX_FAILURE",
      severity: "ERROR",
      metric: "outboxStats",
      message: `Outbox reported failures: failed=${outboxStats.totalFailed}, deadLetter=${outboxStats.totalDeadLetter}`,
    });
  }

  // 4. StateHistory monotonicity
  if (
    input.prevStateHistoryDurationDays !== undefined &&
    input.prevStateHistoryState &&
    out.stateHistory.activeBlockState === input.prevStateHistoryState &&
    out.stateHistory.durationDays < input.prevStateHistoryDurationDays &&
    input.prevStateHistoryDurationDays < 45
  ) {
    anomalies.push({
      code: "STATE_HISTORY_NON_MONOTONIC",
      severity: "ERROR",
      metric: "stateHistory.durationDays",
      message: `durationDays decreased from ${input.prevStateHistoryDurationDays} to ${out.stateHistory.durationDays} without state change`,
    });
  }

  // 5. Hash integrity
  if (!dayHash || !cumulativeHash) {
    anomalies.push({
      code: "HASH_MISSING",
      severity: "ERROR",
      metric: "canonicalDayHash",
      message: "dayHash or cumulativeHash is empty",
    });
  }

  anomalies.sort((a, b) => {
    const c = a.code.localeCompare(b.code);
    if (c !== 0) return c;
    const m = a.metric.localeCompare(b.metric);
    if (m !== 0) return m;
    return a.message.localeCompare(b.message);
  });

  return anomalies;
}
