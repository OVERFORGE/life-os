/**
 * HabitGoalPressureEngine.ts
 * Phase 3 — Canonical evaluation engine for habitual_cadence goals.
 *
 * Computes pressure strictly from:
 *   0.45 * cadenceUrgency + 0.30 * capacityMismatch + 0.25 * signalStrain
 * Unlogged new habits with zero history default to UNLOGGED_NEW_HABIT_PRESSURE (0.15).
 */

import { HABIT_PRESSURE_WEIGHTS } from "../pipeline/PipelineConstants";
import {
  CanonicalGoalPressure,
  CanonicalGoalTensionStatus,
  CapacitySnapshot,
  clamp01,
} from "../pipeline/CanonicalPipelineContracts";
import { DailyLogData } from "../repositories/DailyLogRepository";

export interface HabitGoalSignalInput {
  key: string;
  weight?: number;
  direction?: "higher_better" | "lower_better";
  targetDaysPerWeek?: number;
  targetValue?: number | null;
}

export interface HabitGoalInput {
  goalId: string;
  title: string;
  priority?: "low" | "medium" | "high" | "critical";
  status?: string;
  cadence?: {
    frequency?: "daily" | "weekly" | "custom";
    daysOfWeek?: number[];
    targetPerWeek?: number;
  } | null;
  linkedHabitKey?: string | null;
  linkedSignalKeys?: string[];
  signals?: HabitGoalSignalInput[];
  progressPercent?: number;
  currentStreak?: number;
  pausedInSeason?: boolean;
}

function readSignalFromLog(log: any, signalKey: string): boolean {
  if (!log || !signalKey) return false;
  if (log.signals && log.signals[signalKey] !== undefined && log.signals[signalKey] !== null) {
    return Boolean(log.signals[signalKey]);
  }
  const underKey = signalKey.replace(/\./g, "_");
  if (log.signals && log.signals[underKey] !== undefined && log.signals[underKey] !== null) {
    return Boolean(log.signals[underKey]);
  }
  const parts = signalKey.split(".");
  let cur: any = log;
  for (const part of parts) {
    if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      cur = undefined;
      break;
    }
  }
  if (cur !== undefined && cur !== null) {
    if (typeof cur === "boolean") return cur;
    if (typeof cur === "number") return cur > 0;
    return Boolean(cur);
  }
  const leaf = parts[parts.length - 1];
  if (log.habits && Object.prototype.hasOwnProperty.call(log.habits, leaf)) {
    return Boolean(log.habits[leaf]);
  }
  return false;
}

export class HabitGoalPressureEngine {
  public evaluate(
    goal: HabitGoalInput,
    recentLogs: DailyLogData[],
    capacity: CapacitySnapshot | null | undefined,
    referenceTimestampMs: number
  ): CanonicalGoalPressure {
    const priority = goal.priority ?? "medium";
    const rawStatus = (goal.status || "in_progress").toLowerCase();
    const eligibility: CanonicalGoalPressure["eligibility"] =
      goal.pausedInSeason || rawStatus === "paused"
        ? "PAUSED"
        : rawStatus === "archived"
        ? "ARCHIVED"
        : rawStatus === "completed"
        ? "COMPLETED"
        : "ACTIVE";

    if (eligibility !== "ACTIVE") {
      return {
        goalId: goal.goalId,
        goalTitle: goal.title,
        nature: "habitual_cadence",
        priority,
        eligibility,
        pressureScore: 0,
        normalizedPressure: 0,
        status: "aligned",
        trend: "stable",
        remainingEffortPoints: 0,
        progressPercent: goal.progressPercent ?? 0,
        confidence: 0.9,
        axes: {
          urgencyOrCadence: 0,
          frictionOrSignalStrain: 0,
          capacityMismatch: 0,
          demandLoad: 0,
          strategicConflict: 0,
          momentum: 1,
        },
        factors: [`Habit goal is ${eligibility.toLowerCase()}`],
        adaptations: [],
        explanation: `Habit goal "${goal.title}" is ${eligibility.toLowerCase()} with 0 pressure.`,
      };
    }

    const windowStartMs = referenceTimestampMs - HABIT_PRESSURE_WEIGHTS.MAX_WINDOW_DAYS * 86_400_000;
    const windowLogs = recentLogs.filter((l) => {
      const ts = l.date ? new Date(l.date).getTime() : 0;
      return ts >= windowStartMs && ts <= referenceTimestampMs;
    });

    const habitKey = goal.linkedHabitKey || goal.title;
    const signalKeys = goal.linkedSignalKeys ?? [];

    let observedDays = 0;
    let hitDays = 0;
    let strainSamples = 0;
    let strainSum = 0;

    for (const log of windowLogs) {
      let loggedToday = false;
      let hitToday = false;

      if (log.habits && Object.prototype.hasOwnProperty.call(log.habits, habitKey)) {
        loggedToday = true;
        if (log.habits[habitKey] === true) hitToday = true;
      } else if (signalKeys.length > 0 && log.signals) {
        for (const sk of signalKeys) {
          if (log.signals[sk] !== undefined && log.signals[sk] !== null) {
            loggedToday = true;
            if (Boolean(log.signals[sk])) hitToday = true;
          }
        }
      }

      if (loggedToday) {
        observedDays++;
        if (hitToday) hitDays++;
      }

      if (typeof log.mental?.stress === "number") {
        const scale = log.mental.scaleVersion === 10 || log.mental.stress > 5 ? 10 : 5;
        strainSum += clamp01((log.mental.stress - 1) / (scale - 1));
        strainSamples++;
      }
    }

    const factors: string[] = [];
    const adaptations: string[] = [];

    if (observedDays === 0) {
      const baseP = HABIT_PRESSURE_WEIGHTS.UNLOGGED_NEW_HABIT_PRESSURE;
      const score = Math.round(baseP * 100);
      return {
        goalId: goal.goalId,
        goalTitle: goal.title,
        nature: "habitual_cadence",
        priority,
        eligibility,
        pressureScore: score,
        normalizedPressure: baseP,
        status: "aligned",
        trend: "stable",
        remainingEffortPoints: 0,
        progressPercent: goal.progressPercent ?? 0,
        confidence: 0.35,
        axes: {
          urgencyOrCadence: baseP,
          frictionOrSignalStrain: 0,
          capacityMismatch: 0,
          demandLoad: 0,
          strategicConflict: 0,
          momentum: 0.5,
        },
        factors: ["No habit logs recorded yet; baseline cadence pressure applied"],
        adaptations: ["Log first habit completion to establish cadence baseline"],
        explanation: `Habit goal "${goal.title}" has baseline unlogged pressure ${score}/100.`,
      };
    }

    const targetPerWeek =
      goal.cadence?.targetPerWeek ??
      (goal.cadence?.frequency === "weekly"
        ? 1
        : goal.cadence?.daysOfWeek?.length
        ? goal.cadence.daysOfWeek.length
        : 7);

    // Fair per-signal rolling 14-day scoring:
    // If a signal has targetDaysPerWeek=4, then 8 hits in 14 days = 100% adherence!
    let adherence = 0;
    if (Array.isArray(goal.signals) && goal.signals.length > 0 && windowLogs.length > 0) {
      const weeksSpan = Math.max(0.5, Math.min(2, windowLogs.length / 7));
      let wSum = 0;
      let weightedAdh = 0;
      for (const sig of goal.signals) {
        const w = Number(sig.weight) > 0 ? Number(sig.weight) : 1;
        const sigTarget =
          Number.isFinite(Number(sig.targetDaysPerWeek)) && Number(sig.targetDaysPerWeek) >= 1
            ? Math.min(7, Math.round(Number(sig.targetDaysPerWeek)))
            : 7;
        const expectedHits = Math.max(1, sigTarget * weeksSpan);
        let hits = 0;
        for (const log of windowLogs) {
          if (readSignalFromLog(log, sig.key)) hits++;
        }
        weightedAdh += w * clamp01(hits / expectedHits);
        wSum += w;
      }
      adherence = wSum > 0 ? clamp01(weightedAdh / wSum) : 0;
    } else {
      const expectedHits = Math.max(
        1,
        (targetPerWeek / 7) * Math.min(HABIT_PRESSURE_WEIGHTS.MAX_WINDOW_DAYS, Math.max(1, observedDays))
      );
      adherence = clamp01(hitDays / expectedHits);
    }
    const cadenceUrgency = clamp01(1 - adherence);
    const capacityVal = capacity?.rawCapacity ?? 0.55;
    const capacityMismatch = clamp01(Math.max(0, 0.7 - capacityVal) * (0.5 + 0.5 * cadenceUrgency));
    const signalStrain = strainSamples > 0 ? clamp01(strainSum / strainSamples) : 0.25;

    const normalizedPressure = Number(
      clamp01(
        HABIT_PRESSURE_WEIGHTS.CADENCE_URGENCY * cadenceUrgency +
          HABIT_PRESSURE_WEIGHTS.CAPACITY_MISMATCH * capacityMismatch +
          HABIT_PRESSURE_WEIGHTS.SIGNAL_STRAIN * signalStrain
      ).toFixed(4)
    );
    const pressureScore = Math.round(normalizedPressure * 100);

    if (cadenceUrgency >= 0.5) {
      factors.push(`Habit adherence ${(adherence * 100).toFixed(0)}% below target cadence`);
      adaptations.push("Protect a smaller daily minimum cue to restore streak consistency");
    }
    if (capacityMismatch >= 0.3) {
      factors.push("Reduced current capacity increases habit friction");
    }

    let status: CanonicalGoalTensionStatus = "aligned";
    if (pressureScore >= 75) status = "toxic";
    else if (pressureScore >= 50) status = "conflicting";
    else if (pressureScore >= 30) status = "strained";

    const trend: CanonicalGoalPressure["trend"] =
      pressureScore >= 65 ? "rising" : pressureScore <= 25 ? "falling" : "stable";

    return {
      goalId: goal.goalId,
      goalTitle: goal.title,
      nature: "habitual_cadence",
      priority,
      eligibility,
      pressureScore,
      normalizedPressure,
      status,
      trend,
      remainingEffortPoints: Number((Math.max(0, 1 - adherence) * 2).toFixed(2)),
      progressPercent: Math.round(adherence * 100),
      confidence: Number(clamp01(0.4 + 0.55 * Math.min(1, observedDays / 10)).toFixed(4)),
      axes: {
        urgencyOrCadence: Number(cadenceUrgency.toFixed(3)),
        frictionOrSignalStrain: Number(signalStrain.toFixed(3)),
        capacityMismatch: Number(capacityMismatch.toFixed(3)),
        demandLoad: 0,
        strategicConflict: 0,
        momentum: Number(adherence.toFixed(3)),
      },
      factors,
      adaptations,
      explanation: `Habit goal "${goal.title}" has cadence pressure ${pressureScore}/100 (${status}).`,
    };
  }
}

export const habitGoalPressureEngine = new HabitGoalPressureEngine();
