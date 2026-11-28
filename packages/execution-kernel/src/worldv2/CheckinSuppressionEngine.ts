/**
 * CheckinSuppressionEngine.ts
 * Phase 5 — Deterministic Check-In Suppression Engine.
 *
 * Rules:
 * - Voluntary DIRECT_USER / CONVERSATION_EXPLICIT energy report (conf >= 0.75):
 *   suppresses PENDING/SNOOZED slots within +/- min(60m, 0.35 * interval).
 * - Task Energy Feedback with currentEnergy:
 *   suppresses AT MOST ONE PENDING/SNOOZED slot within +/- min(45m, 0.30 * interval).
 * - Pure task difficulty without currentEnergy: suppresses ZERO slots.
 * - Passive telemetry (steps, workout, calendar, HRV): NEVER suppresses slots.
 */

import { CHECKIN_SCHEDULER_CONSTANTS } from "../pipeline/PipelineConstants";
import { SignalProvenance } from "../pipeline/CanonicalPipelineContracts";
import { SchedulerCheckinScheduleDTO } from "./DailyCheckinScheduler";

const MIN_MS = 60_000;

export class CheckinSuppressionEngine {
  private static instance: CheckinSuppressionEngine;

  static getInstance(): CheckinSuppressionEngine {
    if (!CheckinSuppressionEngine.instance) {
      CheckinSuppressionEngine.instance = new CheckinSuppressionEngine();
    }
    return CheckinSuppressionEngine.instance;
  }

  public suppressForVoluntaryEnergy(
    schedule: SchedulerCheckinScheduleDTO,
    eventId: string,
    reportedAtUtc: number,
    provenance: SignalProvenance,
    confidence: number
  ): SchedulerCheckinScheduleDTO {
    const allowedProv = provenance === "DIRECT_USER" || provenance === "CONVERSATION_EXPLICIT";
    if (!allowedProv || confidence < 0.75) {
      return schedule;
    }

    const intervalMs = schedule.intervalMinutes * MIN_MS;
    const windowMs = Math.min(
      CHECKIN_SCHEDULER_CONSTANTS.MAX_SUPPRESSION_ENERGY_MINUTES * MIN_MS,
      Math.round(CHECKIN_SCHEDULER_CONSTANTS.SUPPRESSION_ENERGY_INTERVAL_RATIO * intervalMs)
    );

    return {
      ...schedule,
      slots: schedule.slots.map((slot) => {
        if (
          (slot.status === "PENDING" || slot.status === "SNOOZED") &&
          Math.abs(slot.scheduledAtUtc - reportedAtUtc) <= windowMs
        ) {
          return {
            ...slot,
            status: "SUPPRESSED",
            suppressedByEventId: eventId,
          };
        }
        return slot;
      }),
    };
  }

  public suppressForTaskFeedback(
    schedule: SchedulerCheckinScheduleDTO,
    eventId: string,
    feedbackAtUtc: number,
    hasCurrentEnergyReport: boolean
  ): SchedulerCheckinScheduleDTO {
    if (!hasCurrentEnergyReport) {
      return schedule;
    }

    const intervalMs = schedule.intervalMinutes * MIN_MS;
    const windowMs = Math.min(
      CHECKIN_SCHEDULER_CONSTANTS.MAX_SUPPRESSION_TASK_MINUTES * MIN_MS,
      Math.round(CHECKIN_SCHEDULER_CONSTANTS.SUPPRESSION_TASK_INTERVAL_RATIO * intervalMs)
    );

    let bestIndex = -1;
    let bestDist = Infinity;

    schedule.slots.forEach((slot, idx) => {
      if (slot.status === "PENDING" || slot.status === "SNOOZED") {
        const dist = Math.abs(slot.scheduledAtUtc - feedbackAtUtc);
        if (dist <= windowMs && dist < bestDist) {
          bestDist = dist;
          bestIndex = idx;
        }
      }
    });

    if (bestIndex === -1) return schedule;

    return {
      ...schedule,
      slots: schedule.slots.map((slot, idx) =>
        idx === bestIndex
          ? { ...slot, status: "SUPPRESSED", suppressedByEventId: eventId }
          : slot
      ),
    };
  }
}

export const checkinSuppressionEngine = CheckinSuppressionEngine.getInstance();
