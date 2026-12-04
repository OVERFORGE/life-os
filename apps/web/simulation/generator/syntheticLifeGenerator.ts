/**
 * SyntheticLifeGenerator — Coherent Deterministic Multi-Day Behavioral Generator (V1.1)
 *
 * Pure, zero-DB, zero-Math.random(), zero-Date.now() generator.
 * Implements:
 * - Three strictly separate interaction categories (Section C.2):
 *   1. scheduledEnergyCheckins (4 slots by default via DailyCheckinScheduler.computeSchedule)
 *   2. eodSessionClosure (separate session-closing interaction via eodPromptAtUtc)
 *   3. taskEnergyFeedback (separate post-task domain.task.energy_feedback with CheckinSuppressionEngine)
 * - Explicit prior-day canonical feedback loop (sleep debt, capacity, demand ratio, cognitive load)
 * - Deterministic intra-day event ordering: (simTimestampUtc ASC, stageRank ASC, logicalKey ASC)
 */

import {
  CheckinSlotDTO,
  CheckinSuppressionEngine,
  DailyCheckinScheduler,
  LearnedArchetypeStats,
  TaskEnergyEstimator,
  clamp01,
  clampRange,
  parseLocalToUTC,
} from "@life-os/execution-kernel";
import { SubsystemRNGManager } from "../engine/subsystemRngManager";
import { SimulationProfile } from "../personas";

export interface DisruptionWindow {
  code: string;
  startDay: number;
  endDay: number;
  sleepDeltaHours?: number;
  sleepQualityDelta?: number;
  strainDelta01?: number;
  workloadMultiplier?: number;
  checkinComplianceDelta?: number;
  energyFeedbackComplianceDelta?: number;
}

export interface DisruptionProfile {
  windows?: DisruptionWindow[];
  stochasticEventProbability?: number;
}

export interface PriorDayFeedbackContext {
  dayIndex: number;
  rawCapacity: number | null;
  recoveryScore: number | null;
  demandToCapacityRatio: number | null;
  cognitiveLoad: number | null;
  strain: number | null;
  lifeState: string | null;
  cumulativeSleepDebtHours: number;
  priorEodSessionOpen: boolean;
  completedTaskCount: number;
  deferredTaskCount: number;
}

export interface SimGoalSpec {
  simGoalKey: string;
  title: string;
  nature: "finite_deliverable" | "habitual_cadence";
  priority: "low" | "medium" | "high" | "critical";
  cadence: "daily" | "weekly" | "flexible";
  linkedHabitKey?: string;
  targetDaysOffset?: number;
}

export interface SimTaskCarryover {
  simTaskKey: string;
  title: string;
  categoryKey: string;
  estimatedDuration: number;
  assignedEnergyCost: 1 | 2 | 3 | 4 | 5;
  energyCostSource: string;
  simGoalKey: string | null;
  createdDayIndex: number;
  deferralCount: number;
}

export interface GeneratedCheckinSlot {
  slotIndex: number;
  kind: "MORNING_SLEEP_AND_ENERGY" | "ENERGY_PULSE";
  scheduledAtUtc: number;
  expireAtUtc: number;
  status: "COMPLETED" | "SNOOZED" | "SKIPPED" | "MISSED" | "SUPPRESSED" | "CANCELLED_BY_RESCHEDULE";
  snoozeCount: number;
  completedAtUtc: number | null;
  energyValue: number | null;
  sleepQualityValue: number | null;
  suppressedByLogicalEventKey: string | null;
}

export interface GeneratedTaskItem {
  simTaskKey: string;
  title: string;
  categoryKey: string;
  estimatedDuration: number;
  assignedEnergyCost: 1 | 2 | 3 | 4 | 5;
  energyCostSource: string;
  simGoalKey: string | null;
  isCarryover: boolean;
  createdAtUtc: number;
  outcome: "completed" | "deferred" | "skipped";
  completedAtUtc: number | null;
  deferredToDate: string | null;
  actionAtUtc: number;
}

export interface GeneratedTaskEnergyFeedback {
  logicalEventKey: string;
  simTaskKey: string;
  categoryKey: string;
  estimatedDuration: number;
  taskDifficulty: 1 | 2 | 3 | 4 | 5;
  currentEnergy: 1 | 2 | 3 | 4 | 5 | null;
  actualDurationMinutes: number;
  reportedAtUtc: number;
  suppressedSlotIndex: number | null;
}

export interface GeneratedTimelineEvent {
  simTimestampUtc: number;
  stageRank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  logicalKey: string;
  type: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface GeneratedSyntheticDay {
  dayIndex: number;
  date: string;
  timezone: string;
  simReferenceTimestampMs: number;
  wakeTimestampUtc: number;
  sleepTimestampUtc: number;
  sleepHours: number;
  sleepQuality: 1 | 2 | 3 | 4 | 5;
  sleepTimeLocal: string;
  wakeTimeLocal: string;
  wakingWindowMinutes: number;
  intervalMinutes: number;
  configuredCheckinCount: number;
  eodPromptAtUtc: number;
  scheduledEnergyCheckins: GeneratedCheckinSlot[];
  eodSessionClosure: {
    status: "explicit_closed" | "open";
    closedAtUtc: number | null;
    eodMood: 1 | 2 | 3 | 4 | 5 | null;
    eodStrain: 1 | 2 | 3 | 4 | 5 | null;
  };
  autoClosedPriorSession: boolean;
  tasks: GeneratedTaskItem[];
  taskEnergyFeedback: GeneratedTaskEnergyFeedback[];
  habits: Array<{ habitKey: string; completed: boolean }>;
  exercise: { performed: boolean; durationMin: number; intensity: "light" | "moderate" | "vigorous" | null };
  disruptions: string[];
  timelineEvents: GeneratedTimelineEvent[];
  nextCarryoverTasks: SimTaskCarryover[];
  nextSleepDebtHours: number;
  morningEnergy1to5: 1 | 2 | 3 | 4 | 5;
  dayAvgEnergy1to5: 1 | 2 | 3 | 4 | 5;
  dayEndStress1to5: 1 | 2 | 3 | 4 | 5;
  dayEndMood1to5: 1 | 2 | 3 | 4 | 5;
  deepWorkHours: number;
}

const MIN_MS = 60_000;
const scheduler = new DailyCheckinScheduler();
const suppressionEngine = new CheckinSuppressionEngine();
const taskEstimator = new TaskEnergyEstimator();

export function addCalendarDays(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function parseHHMMToMinutes(hhmm: string, fallbackMin: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || "").trim());
  if (!m) return fallbackMin;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return fallbackMin;
  return ((h * 60 + min) % 1440 + 1440) % 1440;
}

function formatMinutesToHHMM(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function isWeekendDate(dateStr: string): boolean {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

function toScale1to5(val01: number): 1 | 2 | 3 | 4 | 5 {
  const clamped = clamp01(val01);
  return Math.min(5, Math.max(1, Math.round(1 + clamped * 4))) as 1 | 2 | 3 | 4 | 5;
}

export function buildDefaultGoalsForPersona(profile: SimulationProfile): SimGoalSpec[] {
  const goals: SimGoalSpec[] = [];
  const cats = profile.goalPreferences.preferredCategories.length > 0
    ? profile.goalPreferences.preferredCategories
    : ["deep_work", "coding"];

  for (let i = 0; i < profile.goalPreferences.finiteGoalCount; i++) {
    const cat = cats[i % cats.length];
    goals.push({
      simGoalKey: `goal_finite_${i + 1}`,
      title: `Deliverable Milestone (${cat}) #${i + 1}`,
      nature: "finite_deliverable",
      priority: i === 0 ? "high" : "medium",
      cadence: "weekly",
      targetDaysOffset: 21 + i * 14,
    });
  }

  const habitKeys = ["gym", "reading", "meditation", "coding"];
  for (let i = 0; i < profile.goalPreferences.habitGoalCount; i++) {
    const hKey = habitKeys[i % habitKeys.length];
    goals.push({
      simGoalKey: `goal_habit_${i + 1}`,
      title: `Daily ${hKey.charAt(0).toUpperCase() + hKey.slice(1)} Cadence`,
      nature: "habitual_cadence",
      priority: i === 0 ? "high" : "medium",
      cadence: "daily",
      linkedHabitKey: hKey,
    });
  }

  return goals;
}

export interface GenerateSyntheticDayInput {
  logicalUserKey: string;
  masterSeed: number;
  dayIndex: number;
  date: string;
  timezone: string;
  profile: SimulationProfile;
  disruptionProfile?: DisruptionProfile | null;
  priorDayContext: PriorDayFeedbackContext | null;
  carryoverTasks: SimTaskCarryover[];
  goals: SimGoalSpec[];
  learnedTaskArchetypes: LearnedArchetypeStats[];
}

export function generateSyntheticDay(input: GenerateSyntheticDayInput): GeneratedSyntheticDay {
  const {
    logicalUserKey,
    masterSeed,
    dayIndex,
    date,
    timezone,
    profile,
    disruptionProfile,
    priorDayContext,
    carryoverTasks,
    goals,
    learnedTaskArchetypes,
  } = input;

  const rngs = SubsystemRNGManager.forDay(masterSeed, dayIndex);
  const weekend = isWeekendDate(date);
  const circ = profile.initialLifeCircumstances;

  // ─── 1. Active Disruptions (Scheduled Windows + Seeded Life Events) ──────
  const activeWindows = (disruptionProfile?.windows ?? []).filter(
    (w) => dayIndex >= w.startDay && dayIndex <= w.endDay
  );
  const disruptions: string[] = activeWindows.map((w) => w.code);

  const stochasticProb = disruptionProfile?.stochasticEventProbability ?? 0.06;
  let stochasticSleepDelta = 0;
  let stochasticStrainDelta = 0;
  if (rngs.lifeEventRng.chance(stochasticProb)) {
    const eventRoll = rngs.lifeEventRng.next();
    if (eventRoll < 0.45) {
      disruptions.push("LATE_NIGHT_INTERRUPT");
      stochasticSleepDelta = -1.1;
      stochasticStrainDelta = 0.14;
    } else if (eventRoll < 0.8) {
      disruptions.push("UNPLANNED_URGENT_LOAD");
      stochasticStrainDelta = 0.18;
    } else {
      disruptions.push("RESTORATIVE_BREAK");
      stochasticSleepDelta = 0.6;
      stochasticStrainDelta = -0.12;
    }
  }
  disruptions.sort();

  const windowSleepDelta = activeWindows.reduce((s, w) => s + (w.sleepDeltaHours ?? 0), 0);
  const windowQualDelta = activeWindows.reduce((s, w) => s + (w.sleepQualityDelta ?? 0), 0);
  const windowStrainDelta = activeWindows.reduce((s, w) => s + (w.strainDelta01 ?? 0), 0);
  const windowWorkloadMult = activeWindows.reduce((m, w) => m * (w.workloadMultiplier ?? 1), 1);
  const windowCheckinDelta = activeWindows.reduce((s, w) => s + (w.checkinComplianceDelta ?? 0), 0);
  const windowFeedbackDelta = activeWindows.reduce((s, w) => s + (w.energyFeedbackComplianceDelta ?? 0), 0);

  // ─── 2. Prior-Day Canonical Feedback Modulators ───────────────────────────
  const priorRecovery = priorDayContext?.recoveryScore ?? 0.72;
  const priorCapacity = priorDayContext?.rawCapacity ?? 0.72;
  const priorDemandRatio = priorDayContext?.demandToCapacityRatio ?? 0.85;
  const priorCogLoad = priorDayContext?.cognitiveLoad ?? 0.42;
  const priorStrain = priorDayContext?.strain ?? circ.initialStress01;
  const priorSleepDebt = priorDayContext?.cumulativeSleepDebtHours ?? circ.initialSleepDebtHours;

  // Fatigue & overload penalties feed directly into next-day behavior
  const sleepDebtPressure01 = clamp01(priorSleepDebt / 6.0);
  const lowRecoveryPenalty01 = clamp01((0.62 - priorRecovery) * 1.4);
  const lowCapacityPenalty01 = clamp01((0.60 - priorCapacity) * 1.3);
  const overloadPenalty01 = clamp01((priorDemandRatio - 1.05) * 0.65 + (priorCogLoad - 0.65) * 0.6);

  const recoveryRate = 0.35 + (profile.recoveryTendency / 100) * 0.45;

  // ─── 3. Sleep & Wake Timing Generation ────────────────────────────────────
  const baseWakeMin = parseHHMMToMinutes(circ.targetWakeLocal, 7 * 60);
  const baseSleepMin = parseHHMMToMinutes(circ.targetSleepLocal, 23 * 60);

  const wakeJitterScale = profile.wakeVariabilityMinutes * (1 - (profile.sleepConsistency / 100) * 0.5);
  const rawWakeOffsetMin = (rngs.sleepRng.next() - 0.5) * 2 * wakeJitterScale;
  const weekendWakeShiftMin = weekend ? 35 : 0;
  const fatigueWakeShiftMin = Math.round(sleepDebtPressure01 * 25);
  const wakeMin = Math.round(clampRange(baseWakeMin + rawWakeOffsetMin + weekendWakeShiftMin + fatigueWakeShiftMin, 4 * 60, 11 * 60 + 30));
  const wakeTimeLocal = formatMinutesToHHMM(wakeMin);
  const wakeTimestampUtc = parseLocalToUTC(date, wakeTimeLocal, timezone).getTime();

  const sleepJitterScale = profile.sleepVariabilityMinutes * (1 - (profile.sleepConsistency / 100) * 0.5);
  const sleepDurationNoise = (rngs.sleepRng.next() - 0.5) * 1.0 * (1 - (profile.sleepConsistency / 100) * 0.55);
  const weekendCatchup = weekend && priorSleepDebt > 1.0 ? Math.min(0.9, priorSleepDebt * 0.25) : 0;
  const sleepHoursRaw =
    circ.baselineSleepHours +
    sleepDurationNoise +
    weekendCatchup +
    windowSleepDelta +
    stochasticSleepDelta;
  const sleepHours = Number(clampRange(sleepHoursRaw, 3.5, 10.5).toFixed(2));

  // Sleep debt updates against 7.5h optimal anchor
  const rawNextDebt = Math.max(0, priorSleepDebt + (7.5 - sleepHours));
  const nextSleepDebtHours = Number(
    clampRange(rawNextDebt * (sleepHours >= 7.5 ? 1 - recoveryRate * 0.25 : 1), 0, 18).toFixed(3)
  );

  const bedOffsetMin = (rngs.sleepRng.next() - 0.5) * 2 * sleepJitterScale;
  const bedtimeMin = Math.round(baseSleepMin + bedOffsetMin);
  const sleepTimeLocal = formatMinutesToHHMM(bedtimeMin);

  const sleepQualBase01 =
    0.58 +
    (sleepHours - 6.5) * 0.12 -
    priorStrain * 0.22 -
    overloadPenalty01 * 0.14 +
    (rngs.sleepRng.next() - 0.5) * 0.18 +
    windowQualDelta * 0.2;
  const sleepQuality = toScale1to5(sleepQualBase01);

  // ─── 4. Scheduled Energy Check-In Slots (DailyCheckinScheduler) ───────────
  const schedule = scheduler.computeSchedule({
    userId: logicalUserKey,
    date,
    wakeTimestampUtc,
    usualSleepTime: sleepTimeLocal,
    timezone,
    energyCheckinCount: circ.configuredCheckinCount,
  });

  const morningEnergy01 = clamp01(
    0.42 +
      (sleepHours - 6.0) * 0.12 +
      ((sleepQuality - 1) / 4) * 0.22 +
      (priorRecovery - 0.5) * 0.22 -
      sleepDebtPressure01 * 0.24 -
      lowCapacityPenalty01 * 0.16 -
      (windowStrainDelta + stochasticStrainDelta) * 0.35 +
      (rngs.energyRng.next() - 0.5) * 0.14
  );
  const morningEnergy1to5 = toScale1to5(morningEnergy01);

  // Resolve Slot 0 (MORNING_SLEEP_AND_ENERGY)
  const compliance01 = clamp01((profile.checkinCompliance + windowCheckinDelta) / 100 - lowRecoveryPenalty01 * 0.08);
  let workingSchedule = { ...schedule, slots: schedule.slots.map((s) => ({ ...s })) };
  const slotEnergyValues = new Map<number, number>();
  const slotSleepQualityValues = new Map<number, number>();
  const slotCompletedAt = new Map<number, number>();
  const slotSuppressedByKey = new Map<number, string>();

  const slot0 = workingSchedule.slots[0];
  if (slot0) {
    if (rngs.checkinRng.chance(compliance01)) {
      const delayMin = rngs.checkinRng.nextInt(1, 18);
      const completedAt = Math.min(slot0.expireAtUtc - MIN_MS, slot0.scheduledAtUtc + delayMin * MIN_MS);
      slot0.status = "COMPLETED";
      slot0.completedAtUtc = completedAt;
      slotEnergyValues.set(0, morningEnergy1to5);
      slotSleepQualityValues.set(0, sleepQuality);
      slotCompletedAt.set(0, completedAt);
    } else if (rngs.checkinRng.chance(0.5)) {
      const nextScheduled = workingSchedule.slots[1]?.scheduledAtUtc ?? null;
      const snoozed = scheduler.applySnooze(slot0, slot0.scheduledAtUtc + 5 * MIN_MS, nextScheduled);
      workingSchedule.slots[0] = snoozed;
      if (snoozed.status === "SNOOZED" && rngs.checkinRng.chance(compliance01 * 0.8)) {
        const completedAt = Math.min(snoozed.expireAtUtc - MIN_MS, snoozed.scheduledAtUtc + 5 * MIN_MS);
        workingSchedule.slots[0] = { ...snoozed, status: "COMPLETED", completedAtUtc: completedAt };
        slotEnergyValues.set(0, morningEnergy1to5);
        slotSleepQualityValues.set(0, sleepQuality);
        slotCompletedAt.set(0, completedAt);
      }
    } else {
      slot0.status = "MISSED";
    }
  }

  // ─── 5. Tasks & Post-Task Energy Feedback (with CheckinSuppressionEngine) ─
  const weekendMult = weekend ? circ.weekendIntensityFactor : 1.0;
  const targetNewTasks = Math.max(
    1,
    Math.round(circ.baselineWorkloadTasksPerDay * weekendMult * windowWorkloadMult)
  );
  const categories = profile.goalPreferences.preferredCategories.length > 0
    ? profile.goalPreferences.preferredCategories
    : ["deep_work", "coding", "planning", "admin"];
  const finiteGoals = goals.filter((g) => g.nature === "finite_deliverable");

  const todayTasksInput: Array<{
    simTaskKey: string;
    title: string;
    categoryKey: string;
    estimatedDuration: number;
    assignedEnergyCost: 1 | 2 | 3 | 4 | 5;
    energyCostSource: string;
    simGoalKey: string | null;
    isCarryover: boolean;
    createdAtUtc: number;
    deferralCount: number;
  }> = [];

  for (const c of carryoverTasks.slice(0, 6)) {
    const est = taskEstimator.estimate({
      estimatedDuration: c.estimatedDuration,
      categoryKey: c.categoryKey,
      learnedProfile: { learnedTaskArchetypes },
    });
    todayTasksInput.push({
      ...c,
      assignedEnergyCost: est.energyCost,
      energyCostSource: est.source,
      isCarryover: true,
      createdAtUtc: wakeTimestampUtc + 12 * MIN_MS,
    });
  }

  for (let i = 1; i <= targetNewTasks; i++) {
    const cat = categories[rngs.taskRng.nextInt(0, categories.length - 1)];
    const durChoices = [25, 45, 60, 90, 120];
    const estimatedDuration = durChoices[rngs.taskRng.nextInt(0, durChoices.length - 1)];
    const est = taskEstimator.estimate({
      estimatedDuration,
      categoryKey: cat,
      learnedProfile: { learnedTaskArchetypes },
    });
    const linkedGoal = finiteGoals.length > 0 && rngs.taskRng.chance(0.55)
      ? finiteGoals[(dayIndex + i) % finiteGoals.length]
      : null;

    todayTasksInput.push({
      simTaskKey: `task_d${dayIndex}_${i}`,
      title: `D${dayIndex} ${cat.replace(/_/g, " ")} #${i}`,
      categoryKey: cat,
      estimatedDuration,
      assignedEnergyCost: est.energyCost,
      energyCostSource: est.source,
      simGoalKey: linkedGoal?.simGoalKey ?? null,
      isCarryover: false,
      createdAtUtc: wakeTimestampUtc + (15 + i * 3) * MIN_MS,
      deferralCount: 0,
    });
  }

  // Compute completion & deferral probabilities using BOTH persona traits AND prior-day canonical state
  const baseCompletion01 = profile.taskCompletionTendency / 100;
  const baseDeferral01 = profile.taskDeferralTendency / 100;
  const effectiveDeferral01 = clampRange(
    baseDeferral01 +
      lowCapacityPenalty01 * 0.28 +
      sleepDebtPressure01 * 0.22 +
      overloadPenalty01 * 0.22 -
      (priorRecovery > 0.75 ? 0.08 : 0),
    0.04,
    0.88
  );
  const effectiveCompletion01 = clampRange(
    baseCompletion01 -
      lowCapacityPenalty01 * 0.25 -
      sleepDebtPressure01 * 0.20 -
      overloadPenalty01 * 0.18 +
      (priorRecovery > 0.75 ? 0.06 : 0),
    0.10,
    0.95
  );

  const wakingSpanMs = Math.max(4 * 60 * MIN_MS, workingSchedule.eodPromptAtUtc - (wakeTimestampUtc + 45 * MIN_MS));
  const tasks: GeneratedTaskItem[] = [];
  const nextCarryoverTasks: SimTaskCarryover[] = [];
  const taskEnergyFeedback: GeneratedTaskEnergyFeedback[] = [];
  const feedbackCompliance01 = clamp01((profile.energyFeedbackCompliance + windowFeedbackDelta) / 100);
  const tomorrowDate = addCalendarDays(date, 1);

  let cumulativeEffortCompleted = 0;
  let deepWorkMin = 0;

  todayTasksInput.forEach((t, idx) => {
    const slotFrac = (idx + 1) / (todayTasksInput.length + 1);
    const actionAtUtc = Math.round(wakeTimestampUtc + 45 * MIN_MS + slotFrac * wakingSpanMs);

    const costPenalty = ((t.assignedEnergyCost - 3) * 0.06);
    const pComplete = clampRange(effectiveCompletion01 - costPenalty - cumulativeEffortCompleted * 0.012, 0.08, 0.94);
    const pDefer = clampRange(effectiveDeferral01 + costPenalty * 0.5, 0.03, 0.85);

    const roll = rngs.taskRng.next();
    let outcome: "completed" | "deferred" | "skipped";
    if (roll < pComplete) {
      outcome = "completed";
    } else if (roll < pComplete + (1 - pComplete) * clampRange(pDefer / Math.max(0.15, 1 - pComplete + pDefer), 0.2, 0.9)) {
      outcome = "deferred";
    } else {
      outcome = "skipped";
    }

    if (outcome === "completed") {
      cumulativeEffortCompleted += t.assignedEnergyCost * (t.estimatedDuration / 60);
      if (t.categoryKey === "deep_work" || t.categoryKey === "coding" || t.categoryKey === "study") {
        deepWorkMin += t.estimatedDuration;
      }
    } else if (outcome === "deferred" && t.deferralCount < 3) {
      nextCarryoverTasks.push({
        simTaskKey: t.simTaskKey,
        title: t.title,
        categoryKey: t.categoryKey,
        estimatedDuration: t.estimatedDuration,
        assignedEnergyCost: t.assignedEnergyCost,
        energyCostSource: t.energyCostSource,
        simGoalKey: t.simGoalKey,
        createdDayIndex: t.isCarryover ? (carryoverTasks.find((c) => c.simTaskKey === t.simTaskKey)?.createdDayIndex ?? dayIndex) : dayIndex,
        deferralCount: t.deferralCount + 1,
      });
    }

    tasks.push({
      simTaskKey: t.simTaskKey,
      title: t.title,
      categoryKey: t.categoryKey,
      estimatedDuration: t.estimatedDuration,
      assignedEnergyCost: t.assignedEnergyCost,
      energyCostSource: t.energyCostSource,
      simGoalKey: t.simGoalKey,
      isCarryover: t.isCarryover,
      createdAtUtc: t.createdAtUtc,
      outcome,
      completedAtUtc: outcome === "completed" ? actionAtUtc : null,
      deferredToDate: outcome === "deferred" ? tomorrowDate : null,
      actionAtUtc,
    });

    // Separate post-task energy feedback event (category 3)
    if (outcome === "completed" && rngs.feedbackRng.chance(feedbackCompliance01)) {
      const reportedAtUtc = actionAtUtc + 2 * MIN_MS;
      const fatigueBias = sleepDebtPressure01 * 0.7 + lowCapacityPenalty01 * 0.5;
      const diffFloat = clampRange(
        t.assignedEnergyCost + fatigueBias + (rngs.feedbackRng.next() - 0.5) * 1.0,
        1,
        5
      );
      const taskDifficulty = Math.round(diffFloat) as 1 | 2 | 3 | 4 | 5;
      const actualDurationMinutes = Math.max(
        10,
        Math.round(t.estimatedDuration * (0.85 + rngs.feedbackRng.next() * 0.35 + fatigueBias * 0.1))
      );

      const includeCurrentEnergy = rngs.feedbackRng.chance(0.55);
      const drainSoFar01 = clamp01(slotFrac * 0.25 + cumulativeEffortCompleted * 0.02);
      const currentEnergy = includeCurrentEnergy
        ? toScale1to5(clamp01(morningEnergy01 - drainSoFar01))
        : null;

      const logicalEventKey = `fb_d${dayIndex}_${t.simTaskKey}`;
      let suppressedSlotIndex: number | null = null;

      if (includeCurrentEnergy) {
        const prevStatuses = workingSchedule.slots.map((s) => s.status);
        const afterSupp = suppressionEngine.suppressForTaskFeedback(
          workingSchedule,
          logicalEventKey,
          reportedAtUtc,
          true
        );
        afterSupp.slots.forEach((s, sIdx) => {
          if (s.status === "SUPPRESSED" && prevStatuses[sIdx] !== "SUPPRESSED") {
            suppressedSlotIndex = s.slotIndex;
            slotSuppressedByKey.set(s.slotIndex, logicalEventKey);
          }
        });
        workingSchedule = {
          ...afterSupp,
          eodPromptAtUtc: workingSchedule.eodPromptAtUtc,
        };
      }

      taskEnergyFeedback.push({
        logicalEventKey,
        simTaskKey: t.simTaskKey,
        categoryKey: t.categoryKey,
        estimatedDuration: t.estimatedDuration,
        taskDifficulty,
        currentEnergy,
        actualDurationMinutes,
        reportedAtUtc,
        suppressedSlotIndex,
      });
    }
  });

  // ─── 6. Resolve Remaining Scheduled Energy Pulse Slots (Slots 1..N-1) ─────
  for (let i = 1; i < workingSchedule.slots.length; i++) {
    const slot = workingSchedule.slots[i];
    if (slot.status === "SUPPRESSED" || slot.status === "CANCELLED_BY_RESCHEDULE") {
      continue;
    }

    const dayProgress = i / Math.max(1, workingSchedule.slots.length);
    const pulseEnergy01 = clamp01(
      morningEnergy01 - dayProgress * (0.22 + overloadPenalty01 * 0.12) + (rngs.energyRng.next() - 0.5) * 0.12
    );
    const pulseEnergy = toScale1to5(pulseEnergy01);

    if (rngs.checkinRng.chance(compliance01)) {
      const delayMin = rngs.checkinRng.nextInt(1, 20);
      const completedAt = Math.min(slot.expireAtUtc - MIN_MS, slot.scheduledAtUtc + delayMin * MIN_MS);
      workingSchedule.slots[i] = { ...slot, status: "COMPLETED", completedAtUtc: completedAt };
      slotEnergyValues.set(slot.slotIndex, pulseEnergy);
      slotCompletedAt.set(slot.slotIndex, completedAt);
    } else if (rngs.checkinRng.chance(0.45)) {
      const nextScheduled = workingSchedule.slots[i + 1]?.scheduledAtUtc ?? null;
      const snoozed = scheduler.applySnooze(slot, slot.scheduledAtUtc + 5 * MIN_MS, nextScheduled);
      workingSchedule.slots[i] = snoozed;
      if (snoozed.status === "SNOOZED" && rngs.checkinRng.chance(compliance01 * 0.75)) {
        const completedAt = Math.min(snoozed.expireAtUtc - MIN_MS, snoozed.scheduledAtUtc + 5 * MIN_MS);
        workingSchedule.slots[i] = { ...snoozed, status: "COMPLETED", completedAtUtc: completedAt };
        slotEnergyValues.set(slot.slotIndex, pulseEnergy);
        slotCompletedAt.set(slot.slotIndex, completedAt);
      }
    } else {
      workingSchedule.slots[i] = { ...slot, status: "MISSED" };
    }
  }

  // Sweep expired PENDING/SNOOZED slots at EOD prompt
  workingSchedule = {
    ...scheduler.sweepExpiredSlots(workingSchedule, workingSchedule.eodPromptAtUtc),
    eodPromptAtUtc: workingSchedule.eodPromptAtUtc,
  };

  // ─── 7. Habits & Exercise ─────────────────────────────────────────────────
  const exerciseProb = clamp01(
    (profile.exerciseTendency / 100) * (1 - lowRecoveryPenalty01 * 0.35 - sleepDebtPressure01 * 0.2)
  );
  const exercisePerformed = rngs.workoutRng.chance(exerciseProb);
  const exerciseDurationMin = exercisePerformed ? rngs.workoutRng.nextInt(25, 65) : 0;
  const exerciseIntensity: "light" | "moderate" | "vigorous" | null = exercisePerformed
    ? priorCapacity > 0.68
      ? "vigorous"
      : priorCapacity > 0.45
        ? "moderate"
        : "light"
    : null;

  const habitCompliance01 = clamp01((profile.discipline / 100) * 0.75 + 0.15 - lowRecoveryPenalty01 * 0.18);
  const habits: Array<{ habitKey: string; completed: boolean }> = [
    { habitKey: "gym", completed: exercisePerformed },
    { habitKey: "reading", completed: rngs.habitRng.chance(habitCompliance01) },
    { habitKey: "meditation", completed: rngs.habitRng.chance(habitCompliance01 * 0.9) },
    {
      habitKey: "coding",
      completed: tasks.some((t) => t.categoryKey === "coding" && t.outcome === "completed") || rngs.habitRng.chance(habitCompliance01 * 0.6),
    },
  ].sort((a, b) => a.habitKey.localeCompare(b.habitKey));

  // ─── 8. Category 2: End-of-Day Session Closure (Separate from Slots) ──────
  const stressSens01 = profile.stressSensitivity / 100;
  const eodStrain01 = clamp01(
    0.25 +
      (0.45 * stressSens01 + 0.3) * (overloadPenalty01 + sleepDebtPressure01 * 0.6) +
      (windowStrainDelta + stochasticStrainDelta) +
      (tasks.filter((t) => t.outcome === "deferred").length * 0.05) -
      (exercisePerformed ? 0.06 : 0) +
      (rngs.energyRng.next() - 0.5) * 0.1
  );
  const dayEndStress1to5 = toScale1to5(eodStrain01);

  const completedRatio = tasks.length > 0 ? tasks.filter((t) => t.outcome === "completed").length / tasks.length : 0.7;
  const eodMood01 = clamp01(
    0.38 +
      completedRatio * 0.30 +
      (morningEnergy01 - 0.5) * 0.25 -
      eodStrain01 * 0.28 +
      (exercisePerformed ? 0.08 : 0) +
      (rngs.energyRng.next() - 0.5) * 0.1
  );
  const dayEndMood1to5 = toScale1to5(eodMood01);

  const eodClosed = rngs.checkinRng.chance(clampRange(compliance01 + 0.08, 0.35, 0.96));
  const eodClosedAtUtc = eodClosed ? workingSchedule.eodPromptAtUtc + rngs.checkinRng.nextInt(1, 15) * MIN_MS : null;
  if (eodClosed) {
    workingSchedule.slots = workingSchedule.slots.map((s) =>
      s.status === "PENDING" || s.status === "SNOOZED"
        ? { ...s, status: "CANCELLED_BY_RESCHEDULE" }
        : s
    );
  }

  const completedEnergies = Array.from(slotEnergyValues.values());
  const dayAvgEnergy1to5 = completedEnergies.length > 0
    ? (Math.min(
        5,
        Math.max(1, Math.round(completedEnergies.reduce((a, b) => a + b, 0) / completedEnergies.length))
      ) as 1 | 2 | 3 | 4 | 5)
    : morningEnergy1to5;

  const scheduledEnergyCheckins: GeneratedCheckinSlot[] = workingSchedule.slots.map((s: CheckinSlotDTO) => ({
    slotIndex: s.slotIndex,
    kind: s.kind === "MORNING_SLEEP_AND_ENERGY" ? "MORNING_SLEEP_AND_ENERGY" : "ENERGY_PULSE",
    scheduledAtUtc: s.scheduledAtUtc,
    expireAtUtc: s.expireAtUtc,
    status: s.status as GeneratedCheckinSlot["status"],
    snoozeCount: s.snoozeCount,
    completedAtUtc: slotCompletedAt.get(s.slotIndex) ?? null,
    energyValue: slotEnergyValues.get(s.slotIndex) ?? null,
    sleepQualityValue: s.slotIndex === 0 ? (slotSleepQualityValues.get(0) ?? null) : null,
    suppressedByLogicalEventKey: slotSuppressedByKey.get(s.slotIndex) ?? null,
  }));

  // ─── 9. Deterministic Intra-Day Event Timeline ────────────────────────────
  const timelineEvents: GeneratedTimelineEvent[] = [];

  timelineEvents.push({
    simTimestampUtc: wakeTimestampUtc,
    stageRank: 1,
    logicalKey: `wake_d${dayIndex}`,
    type: "domain.daily_session.woke",
    summary: `Woke at ${wakeTimeLocal} (${sleepHours}h sleep, quality ${sleepQuality}/5)`,
    payload: { wakeTimeLocal, sleepHours, sleepQuality },
  });

  if (scheduledEnergyCheckins[0] && scheduledEnergyCheckins[0].status === "COMPLETED") {
    timelineEvents.push({
      simTimestampUtc: scheduledEnergyCheckins[0].completedAtUtc ?? scheduledEnergyCheckins[0].scheduledAtUtc,
      stageRank: 2,
      logicalKey: `checkin_d${dayIndex}_slot0`,
      type: "domain.energy_checkin.logged",
      summary: `Morning check-in: energy ${scheduledEnergyCheckins[0].energyValue}/5, sleep ${sleepQuality}/5`,
      payload: {
        slotIndex: 0,
        energy: scheduledEnergyCheckins[0].energyValue,
        sleepQuality,
      },
    });
  }

  for (const t of tasks) {
    if (!t.isCarryover) {
      timelineEvents.push({
        simTimestampUtc: t.createdAtUtc,
        stageRank: 3,
        logicalKey: `create_${t.simTaskKey}`,
        type: "domain.task.created",
        summary: `Created task ${t.simTaskKey} (${t.categoryKey}, estCost=${t.assignedEnergyCost}, src=${t.energyCostSource})`,
        payload: { simTaskKey: t.simTaskKey, assignedEnergyCost: t.assignedEnergyCost, source: t.energyCostSource },
      });
    }
    timelineEvents.push({
      simTimestampUtc: t.actionAtUtc,
      stageRank: 4,
      logicalKey: `outcome_${t.simTaskKey}`,
      type: t.outcome === "completed" ? "domain.task.completed" : t.outcome === "deferred" ? "domain.task.deferred" : "domain.task.skipped",
      summary: `Task ${t.simTaskKey} ${t.outcome}`,
      payload: { simTaskKey: t.simTaskKey, outcome: t.outcome },
    });
  }

  for (const fb of taskEnergyFeedback) {
    timelineEvents.push({
      simTimestampUtc: fb.reportedAtUtc,
      stageRank: 5,
      logicalKey: fb.logicalEventKey,
      type: "domain.task.energy_feedback",
      summary: `Feedback on ${fb.simTaskKey}: difficulty=${fb.taskDifficulty}/5${fb.currentEnergy ? `, currentEnergy=${fb.currentEnergy}/5` : ""}`,
      payload: { ...fb },
    });
  }

  for (const slot of scheduledEnergyCheckins.slice(1)) {
    if (slot.status === "COMPLETED" && slot.completedAtUtc) {
      timelineEvents.push({
        simTimestampUtc: slot.completedAtUtc,
        stageRank: 6,
        logicalKey: `checkin_d${dayIndex}_slot${slot.slotIndex}`,
        type: "domain.energy_checkin.logged",
        summary: `Energy pulse slot ${slot.slotIndex}: ${slot.energyValue}/5`,
        payload: { slotIndex: slot.slotIndex, energy: slot.energyValue },
      });
    }
  }

  if (exercisePerformed) {
    timelineEvents.push({
      simTimestampUtc: wakeTimestampUtc + 90 * MIN_MS,
      stageRank: 7,
      logicalKey: `workout_d${dayIndex}`,
      type: "domain.health.workout_logged",
      summary: `Workout (${exerciseIntensity}, ${exerciseDurationMin}m)`,
      payload: { durationMin: exerciseDurationMin, intensity: exerciseIntensity },
    });
  }

  for (const dCode of disruptions) {
    timelineEvents.push({
      simTimestampUtc: wakeTimestampUtc + 120 * MIN_MS,
      stageRank: 7,
      logicalKey: `disruption_d${dayIndex}_${dCode}`,
      type: "sim.disruption.active",
      summary: `Disruption active: ${dCode}`,
      payload: { code: dCode },
    });
  }

  timelineEvents.push({
    simTimestampUtc: workingSchedule.eodPromptAtUtc,
    stageRank: 8,
    logicalKey: `eod_sweep_d${dayIndex}`,
    type: "sim.checkin.eod_sweep",
    summary: "Swept expired check-in slots",
    payload: {},
  });

  if (eodClosed && eodClosedAtUtc) {
    timelineEvents.push({
      simTimestampUtc: eodClosedAtUtc,
      stageRank: 9,
      logicalKey: `eod_closure_d${dayIndex}`,
      type: "domain.daily_session.slept",
      summary: `EOD closed explicitly: mood=${dayEndMood1to5}/5, strain=${dayEndStress1to5}/5`,
      payload: { eodMood: dayEndMood1to5, eodStrain: dayEndStress1to5 },
    });
  }

  timelineEvents.sort((a, b) => {
    if (a.simTimestampUtc !== b.simTimestampUtc) return a.simTimestampUtc - b.simTimestampUtc;
    if (a.stageRank !== b.stageRank) return a.stageRank - b.stageRank;
    return a.logicalKey.localeCompare(b.logicalKey);
  });

  const simReferenceTimestampMs = eodClosedAtUtc ?? workingSchedule.eodPromptAtUtc;

  return {
    dayIndex,
    date,
    timezone,
    simReferenceTimestampMs,
    wakeTimestampUtc,
    sleepTimestampUtc: workingSchedule.targetSleepTimestampUtc,
    sleepHours,
    sleepQuality,
    sleepTimeLocal,
    wakeTimeLocal,
    wakingWindowMinutes: workingSchedule.wakingWindowMinutes,
    intervalMinutes: workingSchedule.intervalMinutes,
    configuredCheckinCount: workingSchedule.configuredCount,
    eodPromptAtUtc: workingSchedule.eodPromptAtUtc,
    scheduledEnergyCheckins,
    eodSessionClosure: {
      status: eodClosed ? "explicit_closed" : "open",
      closedAtUtc: eodClosedAtUtc,
      eodMood: eodClosed ? dayEndMood1to5 : null,
      eodStrain: eodClosed ? dayEndStress1to5 : null,
    },
    autoClosedPriorSession: Boolean(priorDayContext?.priorEodSessionOpen),
    tasks,
    taskEnergyFeedback,
    habits,
    exercise: {
      performed: exercisePerformed,
      durationMin: exerciseDurationMin,
      intensity: exerciseIntensity,
    },
    disruptions,
    timelineEvents,
    nextCarryoverTasks,
    nextSleepDebtHours,
    morningEnergy1to5,
    dayAvgEnergy1to5,
    dayEndStress1to5,
    dayEndMood1to5,
    deepWorkHours: Number((deepWorkMin / 60).toFixed(2)),
  };
}
