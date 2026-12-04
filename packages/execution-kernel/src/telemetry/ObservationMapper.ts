import { Observation, createFrozenObservation, ObservationType } from "./Observation";
import { DailyLogData } from "../repositories/DailyLogRepository";
import { TaskData } from "../repositories/TaskRepository";
import { GoalData } from "../repositories/GoalRepository";
import { EraData } from "../repositories/EraRepository";
import {
  normalizeRatingSignal,
  validateSleepDurationHours,
} from "../pipeline/CanonicalPipelineContracts";

export interface TelemetryExtractionInput {
  userId: string;
  generationTimestamp: number;
  dailyLogs: DailyLogData[];
  tasks: TaskData[];
  goals: GoalData[];
  activeEra?: EraData | null;
}

function inferMentalScale(log: DailyLogData): 5 | 10 {
  if (log.mental?.scaleVersion === 10) return 10;
  const values = [
    log.mental?.mood,
    log.mental?.energy,
    log.mental?.stress,
    log.mental?.anxiety,
    log.mental?.focus,
  ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (values.some((v) => v > 5)) return 10;
  if (log.mental?.scaleVersion === 5) return 5;
  return 5;
}

function inferSleepQualityScale(log: DailyLogData): 5 | 10 {
  if (log.sleep?.morningQualityScale === 10) return 10;
  const q = log.sleep?.quality;
  if (typeof q === "number" && q > 5) return 10;
  if (log.sleep?.morningQualityScale === 5) return 5;
  return 5;
}

/**
 * Safely returns the newest observation for a given type (observations are sorted ascending).
 */
export function getLatestObservation(
  observations: readonly Observation[],
  type: ObservationType
): Observation | undefined {
  let latest: Observation | undefined;
  for (const obs of observations) {
    if (obs.type !== type) continue;
    if (!latest || obs.timestamp >= latest.timestamp) {
      latest = obs;
    }
  }
  return latest;
}

/**
 * Pure Functional Transformer: ObservationMapper
 *
 * Maps raw database facts to normalized, immutable, versioned Observation[] instances.
 * NO Database queries, NO random values, NO Date.now() calls. 100% Deterministic Replay.
 */
export class ObservationMapper {
  static getLatestObservation = getLatestObservation;

  static toObservations(input: TelemetryExtractionInput): Observation[] {
    const { userId, generationTimestamp, dailyLogs = [], tasks = [], goals = [], activeEra } = input;
    const observations: Observation[] = [];

    const latestLogTime =
      dailyLogs.length > 0
        ? Math.max(...dailyLogs.map((l) => (l.date ? new Date(l.date).getTime() : 0)))
        : generationTimestamp;

    const baseTimestamp = latestLogTime > 0 ? latestLogTime : generationTimestamp;

    for (const log of dailyLogs) {
      const logDateMs = log.date ? new Date(log.date).getTime() : baseTimestamp;
      const entityId = log._id ? String(log._id) : `log-${log.date}`;
      const mentalScale = inferMentalScale(log);
      const sleepQualScale = inferSleepQualityScale(log);

      // 1. HighPhysiologicalStress
      const stressSig = normalizeRatingSignal(log.mental?.stress, mentalScale, "DIRECT_USER", logDateMs);
      if (stressSig.value !== null && stressSig.status === "OBSERVED") {
        observations.push(
          createFrozenObservation({
            id: `obs-stress-${entityId}`,
            type: "HighPhysiologicalStress",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: stressSig.confidence,
            normalizedValue: stressSig.value,
            rawValue: log.mental!.stress!,
            unit: "points",
            metadata: { windowDays: 14, scaleVersion: mentalScale, rollingAverage: stressSig.value },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      // 2. EnergyDeficit + MorningEnergy
      const energySig = normalizeRatingSignal(log.mental?.energy, mentalScale, "DIRECT_USER", logDateMs);
      if (energySig.value !== null && energySig.status === "OBSERVED") {
        const deficit = Number((1 - energySig.value).toFixed(4));
        observations.push(
          createFrozenObservation({
            id: `obs-energy-${entityId}`,
            type: "EnergyDeficit",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: energySig.confidence,
            normalizedValue: deficit,
            rawValue: log.mental!.energy!,
            unit: "points",
            metadata: { windowDays: 14, scaleVersion: mentalScale, rollingAverage: deficit },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          }),
          createFrozenObservation({
            id: `obs-morning-energy-${entityId}`,
            type: "MorningEnergy",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: energySig.confidence,
            normalizedValue: energySig.value,
            rawValue: log.mental!.energy!,
            unit: "points",
            metadata: { scaleVersion: mentalScale },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      // 3. MoodLevel, FocusLevel, AnxietyLevel
      const moodSig = normalizeRatingSignal(log.mental?.mood, mentalScale, "DIRECT_USER", logDateMs);
      if (moodSig.value !== null && moodSig.status === "OBSERVED") {
        observations.push(
          createFrozenObservation({
            id: `obs-mood-${entityId}`,
            type: "MoodLevel",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: moodSig.confidence,
            normalizedValue: moodSig.value,
            rawValue: log.mental!.mood!,
            unit: "points",
            metadata: { scaleVersion: mentalScale },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "CognitiveTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      const focusSig = normalizeRatingSignal(log.mental?.focus, mentalScale, "DIRECT_USER", logDateMs);
      if (focusSig.value !== null && focusSig.status === "OBSERVED") {
        observations.push(
          createFrozenObservation({
            id: `obs-focus-${entityId}`,
            type: "FocusLevel",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: focusSig.confidence,
            normalizedValue: focusSig.value,
            rawValue: log.mental!.focus!,
            unit: "points",
            metadata: { scaleVersion: mentalScale },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "CognitiveTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      const anxietySig = normalizeRatingSignal(log.mental?.anxiety, mentalScale, "DIRECT_USER", logDateMs);
      if (anxietySig.value !== null && anxietySig.status === "OBSERVED") {
        observations.push(
          createFrozenObservation({
            id: `obs-anxiety-${entityId}`,
            type: "AnxietyLevel",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: anxietySig.confidence,
            normalizedValue: anxietySig.value,
            rawValue: log.mental!.anxiety!,
            unit: "points",
            metadata: { scaleVersion: mentalScale },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "CognitiveTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      // Intra-day checkins
      if (Array.isArray(log.mental?.energyCheckins)) {
        log.mental!.energyCheckins.forEach((chk, idx) => {
          const chkSig = normalizeRatingSignal(chk.energy, 5, "DIRECT_USER", chk.timestampUtc);
          if (chkSig.value !== null && chkSig.status === "OBSERVED") {
            observations.push(
              createFrozenObservation({
                id: `obs-checkin-${entityId}-${idx}`,
                type: "CheckinEnergy",
                userId,
                timestamp: chk.timestampUtc,
                generatedAt: generationTimestamp,
                generatedBy: "ObservationMapper-v2",
                confidence: chkSig.confidence,
                normalizedValue: chkSig.value,
                rawValue: chk.energy,
                unit: "points",
                metadata: { source: chk.source ?? "checkin" },
                ownership: {
                  sourceCollection: "dailylogs",
                  sourceEntityId: entityId,
                  originatingSubsystem: "PhysiologyTelemetry",
                  createdAt: chk.timestampUtc,
                },
              })
            );
          }
        });
      }

      // 4. SleepDurationHours, SleepDeprivation & SleepQuality
      const sleepHoursSig = validateSleepDurationHours(log.sleep?.hours, "DIRECT_USER", logDateMs);
      if (sleepHoursSig.value !== null && sleepHoursSig.status === "OBSERVED") {
        const rawHours = sleepHoursSig.value;
        const deprivationNorm = Math.min(1.0, Math.max(0.0, Math.max(0, 8.0 - rawHours) / 8.0));
        observations.push(
          createFrozenObservation({
            id: `obs-sleep-${entityId}`,
            type: "SleepDeprivation",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: sleepHoursSig.confidence,
            normalizedValue: deprivationNorm,
            rawValue: rawHours,
            unit: "hours",
            metadata: { windowDays: 14, targetHours: 8.0 },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          }),
          createFrozenObservation({
            id: `obs-sleep-hours-${entityId}`,
            type: "SleepDurationHours",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: sleepHoursSig.confidence,
            normalizedValue: Math.min(1.0, Math.max(0.0, rawHours / 12.0)),
            rawValue: rawHours,
            unit: "hours",
            metadata: { sleepTime: log.sleep?.sleepTime ?? null, wakeTime: log.sleep?.wakeTime ?? null },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      const sleepQualSig = normalizeRatingSignal(log.sleep?.quality, sleepQualScale, "DIRECT_USER", logDateMs);
      if (sleepQualSig.value !== null && sleepQualSig.status === "OBSERVED") {
        observations.push(
          createFrozenObservation({
            id: `obs-sleep-quality-${entityId}`,
            type: "SleepQuality",
            userId,
            timestamp: logDateMs,
            generatedAt: generationTimestamp,
            generatedBy: "ObservationMapper-v2",
            confidence: sleepQualSig.confidence,
            normalizedValue: sleepQualSig.value,
            rawValue: log.sleep!.quality!,
            unit: "points",
            metadata: { scaleVersion: sleepQualScale },
            ownership: {
              sourceCollection: "dailylogs",
              sourceEntityId: entityId,
              originatingSubsystem: "PhysiologyTelemetry",
              createdAt: logDateMs,
            },
          })
        );
      }

      // 5. HabitDecay (only emit when habits were actually logged)
      if (log.habits) {
        const habitKeys = Object.keys(log.habits);
        if (habitKeys.length > 0) {
          const completedHabits = habitKeys.filter((k) => log.habits![k] === true).length;
          const habitRatio = completedHabits / habitKeys.length;
          const decayNorm = Math.min(1.0, Math.max(0.0, 1.0 - habitRatio));

          observations.push(
            createFrozenObservation({
              id: `obs-habitdecay-${entityId}`,
              type: "HabitDecay",
              userId,
              timestamp: logDateMs,
              generatedAt: generationTimestamp,
              generatedBy: "ObservationMapper-v2",
              confidence: 0.90,
              normalizedValue: decayNorm,
              rawValue: completedHabits,
              unit: "ratio",
              metadata: { totalHabits: habitKeys.length, completedHabits },
              ownership: {
                sourceCollection: "dailylogs",
                sourceEntityId: entityId,
                originatingSubsystem: "BehavioralTelemetry",
                createdAt: logDateMs,
              },
            })
          );
        }
      }
    }

    // 6. TaskExecutionVelocity & CadenceDrift
    if (tasks.length > 0) {
      const completedCount = tasks.filter((t) => t.status === "completed").length;
      const velocityRatio = Math.min(1.0, completedCount / tasks.length);

      observations.push(
        createFrozenObservation({
          id: `obs-task-velocity-${userId}`,
          type: "TaskExecutionVelocity",
          userId,
          timestamp: baseTimestamp,
          generatedAt: generationTimestamp,
          generatedBy: "ObservationMapper-v2",
          confidence: 0.95,
          normalizedValue: velocityRatio,
          rawValue: completedCount,
          unit: "count",
          metadata: { completionRate: velocityRatio, totalTasks: tasks.length },
          ownership: {
            sourceCollection: "tasks",
            sourceEntityId: `batch-tasks-${userId}`,
            originatingSubsystem: "ExecutionTelemetry",
            createdAt: baseTimestamp,
          },
        })
      );

      const overdueTasks = tasks.filter(
        (t) => t.status === "pending" && t.dueDate && new Date(t.dueDate).getTime() < baseTimestamp
      ).length;
      const driftNorm = Math.min(1.0, overdueTasks / Math.max(1, tasks.length));

      observations.push(
        createFrozenObservation({
          id: `obs-cadence-drift-${userId}`,
          type: "CadenceDrift",
          userId,
          timestamp: baseTimestamp,
          generatedAt: generationTimestamp,
          generatedBy: "ObservationMapper-v2",
          confidence: 0.90,
          normalizedValue: driftNorm,
          rawValue: overdueTasks,
          unit: "count",
          metadata: { overdueCount: overdueTasks, totalTasks: tasks.length },
          ownership: {
            sourceCollection: "tasks",
            sourceEntityId: `batch-cadence-${userId}`,
            originatingSubsystem: "ExecutionTelemetry",
            createdAt: baseTimestamp,
          },
        })
      );
    }

    // 7. GoalTargetApproach
    for (const goal of goals) {
      const goalId = goal._id ? String(goal._id) : `goal-${goal.title}`;
      const progress = goal.progress ?? 0.0;
      const normProgress = Math.min(1.0, Math.max(0.0, progress / 100.0));

      observations.push(
        createFrozenObservation({
          id: `obs-goal-approach-${goalId}`,
          type: "GoalTargetApproach",
          userId,
          timestamp: baseTimestamp,
          generatedAt: generationTimestamp,
          generatedBy: "ObservationMapper-v2",
          confidence: 0.85,
          normalizedValue: normProgress,
          rawValue: progress,
          unit: "percent",
          metadata: { goalId, targetDate: goal.targetDate, trend: "stable" },
          ownership: {
            sourceCollection: "goals",
            sourceEntityId: goalId,
            originatingSubsystem: "CapacityTelemetry",
            createdAt: baseTimestamp,
          },
        })
      );
    }

    // 8. PhaseTransition
    if (activeEra) {
      const eraId = activeEra._id ? String(activeEra._id) : `era-${activeEra.name}`;
      const eraStartMs = activeEra.startDate ? new Date(activeEra.startDate).getTime() : baseTimestamp;

      observations.push(
        createFrozenObservation({
          id: `obs-phase-transition-${eraId}`,
          type: "PhaseTransition",
          userId,
          timestamp: eraStartMs,
          generatedAt: generationTimestamp,
          generatedBy: "ObservationMapper-v2",
          confidence: 1.0,
          normalizedValue: 1.0,
          rawValue: 1,
          unit: "state",
          metadata: { eraName: activeEra.name, focusDomain: activeEra.focusDomain },
          ownership: {
            sourceCollection: "eras",
            sourceEntityId: eraId,
            originatingSubsystem: "MacroTelemetry",
            createdAt: eraStartMs,
          },
        })
      );
    }

    return observations.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.id.localeCompare(b.id);
    });
  }
}
