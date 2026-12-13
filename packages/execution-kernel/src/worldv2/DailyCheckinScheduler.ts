/**
 * DailyCheckinScheduler.ts
 * Phase 5 — Deterministic Waking-Window Check-In Scheduler (DST-safe UTC epoch arithmetic).
 */

import { CHECKIN_SCHEDULER_CONSTANTS } from "../pipeline/PipelineConstants";
import { parseLocalToUTC } from "../automation/timeUtils";

export interface CheckinSlotDTO {
  slotIndex: number;
  kind: "MORNING_SLEEP_AND_ENERGY" | "ENERGY_PULSE" | "EOD_REFLECTION";
  scheduledAtUtc: number;
  expireAtUtc: number;
  status:
    | "PENDING"
    | "SNOOZED"
    | "COMPLETED"
    | "SKIPPED"
    | "MISSED"
    | "SUPPRESSED"
    | "CANCELLED_BY_RESCHEDULE";
  snoozeCount: number;
  suppressedByEventId?: string | null;
  completedAtUtc?: number | null;
}

export interface SchedulerCheckinScheduleDTO {
  userId: string;
  date: string;
  wakeTimestampUtc: number;
  targetSleepTimestampUtc: number;
  wakingWindowMinutes: number;
  intervalMinutes: number;
  configuredCount: number;
  slots: CheckinSlotDTO[];
  eodPromptAtUtc?: number;
}

const MIN_MS = 60_000;

function addCalendarDay(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function getLocalDateStr(epochMs: number, timezone: string): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(new Date(epochMs));
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function isValidHHMM(value?: string | null): value is string {
  if (typeof value !== "string" || value.length !== 5 || value[2] !== ":") {
    return false;
  }
  const h = Number(value.slice(0, 2));
  const m = Number(value.slice(3, 5));
  return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function normalizeIntervalHours(value?: number | null): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4) {
    return value;
  }
  return null;
}

export interface ComputeCheckinScheduleInput {
  userId: string;
  date?: string;
  wakeTimestampUtc: number;
  usualSleepTime?: string | null;
  windDownTime?: string | null;
  timezone?: string | null;
  energyCheckinCount?: number | null;
  checkinIntervalHours?: number | null;
}

export class DailyCheckinScheduler {
  private static instance: DailyCheckinScheduler;

  static getInstance(): DailyCheckinScheduler {
    if (!DailyCheckinScheduler.instance) {
      DailyCheckinScheduler.instance = new DailyCheckinScheduler();
    }
    return DailyCheckinScheduler.instance;
  }

  public resolveTargetSleepUtc(
    wakeTimestampUtc: number,
    usualSleepTime: string,
    timezone: string
  ): number {
    const wakeLocalDate = getLocalDateStr(wakeTimestampUtc, timezone);
    let candidate = parseLocalToUTC(wakeLocalDate, usualSleepTime, timezone).getTime();
    if (!Number.isFinite(candidate) || candidate <= wakeTimestampUtc + 60 * MIN_MS) {
      const nextDate = addCalendarDay(wakeLocalDate, 1);
      candidate = parseLocalToUTC(nextDate, usualSleepTime, timezone).getTime();
    }
    return candidate;
  }

  public resolveWindDownUtc(
    wakeTimestampUtc: number,
    windDownTime: string,
    timezone: string
  ): number {
    const wakeLocalDate = getLocalDateStr(wakeTimestampUtc, timezone);
    let candidate = parseLocalToUTC(wakeLocalDate, windDownTime, timezone).getTime();
    if (!Number.isFinite(candidate) || candidate <= wakeTimestampUtc + 60 * MIN_MS) {
      const nextDate = addCalendarDay(wakeLocalDate, 1);
      candidate = parseLocalToUTC(nextDate, windDownTime, timezone).getTime();
    }
    return candidate;
  }

  public computeSchedule(input: ComputeCheckinScheduleInput): SchedulerCheckinScheduleDTO & { eodPromptAtUtc: number } {
    const timezone = input.timezone || "UTC";
    const usualSleepTime = input.usualSleepTime || CHECKIN_SCHEDULER_CONSTANTS.DEFAULT_USUAL_SLEEP_TIME;
    const rawN = input.energyCheckinCount ?? CHECKIN_SCHEDULER_CONSTANTS.DEFAULT_CHECKIN_COUNT;
    const N = Math.max(
      CHECKIN_SCHEDULER_CONSTANTS.MIN_CHECKIN_COUNT,
      Math.min(CHECKIN_SCHEDULER_CONSTANTS.MAX_CHECKIN_COUNT, Math.round(rawN))
    );
    const validIntervalHours = normalizeIntervalHours(input.checkinIntervalHours);

    const date = input.date || getLocalDateStr(input.wakeTimestampUtc, timezone);
    const targetSleepTimestampUtc = this.resolveTargetSleepUtc(
      input.wakeTimestampUtc,
      usualSleepTime,
      timezone
    );
    const windDownUtc = isValidHHMM(input.windDownTime)
      ? this.resolveWindDownUtc(input.wakeTimestampUtc, input.windDownTime, timezone)
      : null;

    const rawWMs = targetSleepTimestampUtc - input.wakeTimestampUtc;
    const minWMs = CHECKIN_SCHEDULER_CONSTANTS.MIN_WAKING_WINDOW_MINUTES * MIN_MS;
    const maxWMs = CHECKIN_SCHEDULER_CONSTANTS.MAX_WAKING_WINDOW_MINUTES * MIN_MS;
    const wMs = Math.min(maxWMs, Math.max(minWMs, rawWMs));

    let intervalMinutes: number;
    let configuredCount: number;
    const slots: CheckinSlotDTO[] = [];

    if (validIntervalHours !== null) {
      intervalMinutes = validIntervalHours * 60;
      const intervalMs = intervalMinutes * MIN_MS;
      const graceMs = Math.min(
        CHECKIN_SCHEDULER_CONSTANTS.MAX_GRACE_MINUTES * MIN_MS,
        Math.round(CHECKIN_SCHEDULER_CONSTANTS.GRACE_INTERVAL_RATIO * intervalMs)
      );
      const bedtimeCeilingMs =
        windDownUtc !== null ? windDownUtc : targetSleepTimestampUtc - 30 * MIN_MS;

      const slot0AtUtc =
        input.wakeTimestampUtc + CHECKIN_SCHEDULER_CONSTANTS.MORNING_OFFSET_MINUTES * MIN_MS;
      const slot0ExpireUtc = Math.min(slot0AtUtc + graceMs, bedtimeCeilingMs);
      slots.push({
        slotIndex: 0,
        kind: "MORNING_SLEEP_AND_ENERGY",
        scheduledAtUtc: slot0AtUtc,
        expireAtUtc: Math.max(slot0AtUtc + 5 * MIN_MS, slot0ExpireUtc),
        status: "PENDING",
        snoozeCount: 0,
      });

      for (let i = 1; i <= 23; i++) {
        const scheduledAtUtc = input.wakeTimestampUtc + i * intervalMs;
        if (
          scheduledAtUtc >= bedtimeCeilingMs ||
          scheduledAtUtc - input.wakeTimestampUtc >= maxWMs
        ) {
          break;
        }
        const expireAtUtc = Math.min(scheduledAtUtc + graceMs, bedtimeCeilingMs);
        slots.push({
          slotIndex: i,
          kind: "ENERGY_PULSE",
          scheduledAtUtc,
          expireAtUtc: Math.max(scheduledAtUtc + 5 * MIN_MS, expireAtUtc),
          status: "PENDING",
          snoozeCount: 0,
        });
      }
      configuredCount = slots.length;
    } else {
      intervalMinutes = Math.round(wMs / N / MIN_MS);
      const intervalMs = intervalMinutes * MIN_MS;
      const graceMs = Math.min(
        CHECKIN_SCHEDULER_CONSTANTS.MAX_GRACE_MINUTES * MIN_MS,
        Math.round(CHECKIN_SCHEDULER_CONSTANTS.GRACE_INTERVAL_RATIO * intervalMs)
      );
      const bedtimeCeilingMs = targetSleepTimestampUtc - 30 * MIN_MS;

      for (let i = 0; i < N; i++) {
        const scheduledAtUtc =
          i === 0
            ? input.wakeTimestampUtc + CHECKIN_SCHEDULER_CONSTANTS.MORNING_OFFSET_MINUTES * MIN_MS
            : input.wakeTimestampUtc + i * intervalMs;
        const expireAtUtc = Math.min(scheduledAtUtc + graceMs, bedtimeCeilingMs);
        slots.push({
          slotIndex: i,
          kind: i === 0 ? "MORNING_SLEEP_AND_ENERGY" : "ENERGY_PULSE",
          scheduledAtUtc,
          expireAtUtc: Math.max(scheduledAtUtc + 5 * MIN_MS, expireAtUtc),
          status: "PENDING",
          snoozeCount: 0,
        });
      }
      configuredCount = N;
    }

    const lastSlotUtc = slots[slots.length - 1]?.scheduledAtUtc ?? input.wakeTimestampUtc;
    const eodPromptAtUtc =
      windDownUtc !== null
        ? windDownUtc
        : Math.max(lastSlotUtc + 45 * MIN_MS, targetSleepTimestampUtc - 30 * MIN_MS);

    return {
      userId: input.userId,
      date,
      wakeTimestampUtc: input.wakeTimestampUtc,
      targetSleepTimestampUtc,
      wakingWindowMinutes: Math.round(wMs / MIN_MS),
      intervalMinutes,
      configuredCount,
      slots,
      eodPromptAtUtc,
    };
  }

  public rescheduleMidDay(
    existing: SchedulerCheckinScheduleDTO & { eodPromptAtUtc?: number },
    changeTimestampUtc: number,
    newUsualSleepTime: string,
    newCount: number,
    timezone: string,
    newWindDownTime?: string | null,
    newIntervalHours?: number | null
  ): SchedulerCheckinScheduleDTO & { eodPromptAtUtc: number } {
    const N_new = Math.max(
      CHECKIN_SCHEDULER_CONSTANTS.MIN_CHECKIN_COUNT,
      Math.min(CHECKIN_SCHEDULER_CONSTANTS.MAX_CHECKIN_COUNT, Math.round(newCount))
    );
    const validIntervalHours = normalizeIntervalHours(newIntervalHours);

    const targetSleepTimestampUtc = this.resolveTargetSleepUtc(
      existing.wakeTimestampUtc,
      newUsualSleepTime,
      timezone
    );
    const windDownUtc = isValidHHMM(newWindDownTime)
      ? this.resolveWindDownUtc(existing.wakeTimestampUtc, newWindDownTime, timezone)
      : null;
    const rawWMs = targetSleepTimestampUtc - existing.wakeTimestampUtc;
    const minWMs = CHECKIN_SCHEDULER_CONSTANTS.MIN_WAKING_WINDOW_MINUTES * MIN_MS;
    const maxWMs = CHECKIN_SCHEDULER_CONSTANTS.MAX_WAKING_WINDOW_MINUTES * MIN_MS;
    const wMs = Math.min(maxWMs, Math.max(minWMs, rawWMs));
    const intervalMinutes =
      validIntervalHours !== null ? validIntervalHours * 60 : Math.round(wMs / N_new / MIN_MS);
    const intervalMs = intervalMinutes * MIN_MS;
    const graceMs = Math.min(
      CHECKIN_SCHEDULER_CONSTANTS.MAX_GRACE_MINUTES * MIN_MS,
      Math.round(CHECKIN_SCHEDULER_CONSTANTS.GRACE_INTERVAL_RATIO * intervalMs)
    );
    const bedtimeCeilingMs =
      validIntervalHours !== null && windDownUtc !== null
        ? windDownUtc
        : targetSleepTimestampUtc - 30 * MIN_MS;

    const immutableStatuses = new Set([
      "COMPLETED",
      "SKIPPED",
      "MISSED",
      "SUPPRESSED",
      "CANCELLED_BY_RESCHEDULE",
    ]);

    const preserved = existing.slots.filter(
      (s) => immutableStatuses.has(s.status) || s.scheduledAtUtc < changeTimestampUtc
    );
    const mutablePending = existing.slots.filter(
      (s) => !immutableStatuses.has(s.status) && s.scheduledAtUtc >= changeTimestampUtc
    );

    const lastCompletedOrDelivered = preserved.reduce(
      (maxTs, s) => Math.max(maxTs, s.completedAtUtc ?? s.scheduledAtUtc),
      existing.wakeTimestampUtc
    );

    const minCandidateUtc = Math.max(
      changeTimestampUtc + CHECKIN_SCHEDULER_CONSTANTS.MIN_RESCHEDULE_BUFFER_MINUTES * MIN_MS,
      lastCompletedOrDelivered +
        Math.round(CHECKIN_SCHEDULER_CONSTANTS.RESCHEDULE_INTERVAL_RATIO * intervalMs)
    );
    const maxCandidateUtc =
      validIntervalHours !== null && windDownUtc !== null
        ? windDownUtc
        : targetSleepTimestampUtc - CHECKIN_SCHEDULER_CONSTANTS.BEDTIME_BUFFER_MINUTES * MIN_MS;

    const candidateTimes: number[] = [];
    if (validIntervalHours !== null) {
      for (let i = 1; i <= 23; i++) {
        const t = existing.wakeTimestampUtc + i * intervalMs;
        if (t >= maxCandidateUtc || t - existing.wakeTimestampUtc >= maxWMs) {
          break;
        }
        if (t > minCandidateUtc) {
          candidateTimes.push(t);
        }
      }
    } else {
      for (let i = 1; i < N_new; i++) {
        const t = existing.wakeTimestampUtc + i * intervalMs;
        if (t > minCandidateUtc && t < maxCandidateUtc) {
          candidateTimes.push(t);
        }
      }
    }

    const updatedSlots: CheckinSlotDTO[] = [...preserved];
    let configuredCount: number;

    if (validIntervalHours !== null) {
      for (let idx = 0; idx < mutablePending.length; idx++) {
        const oldSlot = mutablePending[idx];
        if (idx < candidateTimes.length) {
          const newTime = candidateTimes[idx];
          updatedSlots.push({
            ...oldSlot,
            scheduledAtUtc: newTime,
            expireAtUtc: Math.max(newTime + 5 * MIN_MS, Math.min(newTime + graceMs, bedtimeCeilingMs)),
            status: "PENDING",
          });
        } else {
          updatedSlots.push({
            ...oldSlot,
            status: "CANCELLED_BY_RESCHEDULE",
          });
        }
      }
      let nextSlotIdx = existing.slots.reduce((m, s) => Math.max(m, s.slotIndex), -1) + 1;
      for (let idx = mutablePending.length; idx < candidateTimes.length; idx++) {
        const newTime = candidateTimes[idx];
        updatedSlots.push({
          slotIndex: nextSlotIdx++,
          kind: "ENERGY_PULSE",
          scheduledAtUtc: newTime,
          expireAtUtc: Math.max(newTime + 5 * MIN_MS, Math.min(newTime + graceMs, bedtimeCeilingMs)),
          status: "PENDING",
          snoozeCount: 0,
        });
      }
      updatedSlots.sort((a, b) => a.slotIndex - b.slotIndex);
      configuredCount = updatedSlots.filter((s) => s.status !== "CANCELLED_BY_RESCHEDULE").length;
    } else {
      const countedOrSuppressed = preserved.filter(
        (s) => s.status === "COMPLETED" || s.status === "SUPPRESSED"
      ).length;
      const remainingQuota = Math.max(0, N_new - countedOrSuppressed);

      for (let idx = 0; idx < mutablePending.length; idx++) {
        const oldSlot = mutablePending[idx];
        if (idx < remainingQuota && idx < candidateTimes.length) {
          const newTime = candidateTimes[idx];
          updatedSlots.push({
            ...oldSlot,
            scheduledAtUtc: newTime,
            expireAtUtc: Math.min(newTime + graceMs, targetSleepTimestampUtc - 30 * MIN_MS),
            status: "PENDING",
          });
        } else {
          updatedSlots.push({
            ...oldSlot,
            status: "CANCELLED_BY_RESCHEDULE",
          });
        }
      }
      updatedSlots.sort((a, b) => a.slotIndex - b.slotIndex);
      configuredCount = N_new;
    }

    const lastActive = updatedSlots
      .filter((s) => s.status !== "CANCELLED_BY_RESCHEDULE")
      .reduce((m, s) => Math.max(m, s.scheduledAtUtc), existing.wakeTimestampUtc);

    return {
      ...existing,
      targetSleepTimestampUtc,
      wakingWindowMinutes: Math.round(wMs / MIN_MS),
      intervalMinutes,
      configuredCount,
      slots: updatedSlots,
      eodPromptAtUtc:
        windDownUtc !== null
          ? windDownUtc
          : Math.max(lastActive + 45 * MIN_MS, targetSleepTimestampUtc - 30 * MIN_MS),
    };
  }

  public sweepExpiredSlots(
    schedule: SchedulerCheckinScheduleDTO,
    nowUtc: number
  ): SchedulerCheckinScheduleDTO {
    return {
      ...schedule,
      slots: schedule.slots.map((slot) => {
        if (
          (slot.status === "PENDING" || slot.status === "SNOOZED") &&
          nowUtc > slot.expireAtUtc
        ) {
          return { ...slot, status: "MISSED" };
        }
        return slot;
      }),
    };
  }

  public applySnooze(
    slot: CheckinSlotDTO,
    nowUtc: number,
    nextSlotScheduledUtc: number | null,
    snoozeMinutes: number = CHECKIN_SCHEDULER_CONSTANTS.SNOOZE_DEFAULT_MINUTES
  ): CheckinSlotDTO {
    const snoozeMs = snoozeMinutes * MIN_MS;
    const targetUtc = nowUtc + snoozeMs;
    const ceiling = nextSlotScheduledUtc !== null ? nextSlotScheduledUtc - 45 * MIN_MS : Infinity;

    if (
      slot.snoozeCount < CHECKIN_SCHEDULER_CONSTANTS.MAX_SNOOZES_PER_SLOT &&
      targetUtc <= ceiling
    ) {
      return {
        ...slot,
        scheduledAtUtc: targetUtc,
        snoozeCount: slot.snoozeCount + 1,
        status: "SNOOZED",
      };
    }

    return {
      ...slot,
      status: "SKIPPED",
    };
  }
}

export const dailyCheckinScheduler = DailyCheckinScheduler.getInstance();
