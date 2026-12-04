/**
 * LongitudinalRunOrchestrator — Dual-Mode Longitudinal Simulation Engine (V1.1)
 *
 * Implements:
 * - full_pipeline mode: Isolated Mongoose connection (`connectSimDB()` / `bindSimModels()`),
 *   real repositories/engines (`dailyLogEngine`, `dailySessionEngine`, `taskEngine`),
 *   real `OutboxStorageService` + `SimOutboxDrain` (all 8 consumers, zero Inngest/SSE/notifications),
 *   real `TelemetryIngestionService` + `CanonicalPipelineEvaluator` + `StateHistoryEngine` + `LifeEraEngine`.
 * - fast_in_memory mode: Exact same `SyntheticLifeGenerator`, `DailyCheckinScheduler`,
 *   `CheckinSuppressionEngine`, `TaskEnergyEstimator`, `PersonalBaselineEngine`,
 *   `SleepRecoveryEngine`, `ObservationMapper`, `CanonicalPipelineEvaluator`, `StateHistoryEngine`,
 *   and `LifeEraEngine` over per-run in-memory state, persisting only `SimulationRun` &
 *   `SimulationDaySnapshot` on `simConn`.
 *
 * Zero production DB access, zero global singleton mutation, zero live LLM calls.
 */

import crypto from "crypto";
import mongoose from "mongoose";
import {
  BaselineDimensionKey,
  LearnedArchetypeStats,
  ObservationMapper,
  PersonalBaselineSnapshot,
  SleepRecoverySnapshot,
  StateHistoryBlock,
  calculateCanonicalTelemetryQuality,
  calculateTelemetryQuality,
  lifeEraEngine,
  personalBaselineEngine,
  sleepRecoveryEngine,
  stateHistoryEngine,
  taskEnergyEstimator,
  validateSleepDurationHours,
  normalizeRatingSignal,
  computeSleepMidpointMinutes,
} from "@life-os/execution-kernel";
import { evaluateCanonicalPipeline } from "../../../../packages/execution-kernel/src/worldv2/CanonicalPipelineEvaluator";
import { createFrozenObservation } from "../../../../packages/execution-kernel/src/telemetry/Observation";
import { BaselineSeriesInput } from "../../../../packages/execution-kernel/src/worldv2/PersonalBaselineEngine";
import { NightSleepRecord } from "../../../../packages/execution-kernel/src/worldv2/SleepRecoveryEngine";

import { assertSafeSimWriteContext, bindSimModels, SimBoundModels } from "../db/simConnection";
import { cleanupSimulationRun, SimCleanupResult } from "../db/simCleanupManifest";
import { SimOutboxDrain, SimDrainReport } from "../runtime/simOutboxDrain";
import { deriveDeterministicId } from "../engine/subsystemRngManager";
import { buildSimulationProfileFromPersona, SimulationProfile } from "../personas";
import {
  CanonicalDayProjection,
  ProjectionDiffItem,
  SnapshotHasher,
} from "../execution/services/snapshotHasher";
import {
  DisruptionProfile,
  GeneratedSyntheticDay,
  PriorDayFeedbackContext,
  SimGoalSpec,
  SimTaskCarryover,
  addCalendarDays,
  buildDefaultGoalsForPersona,
  generateSyntheticDay,
} from "../generator/syntheticLifeGenerator";
import { detectDayAnomalies, SimulationAnomaly } from "../validation/simulationAnomalyDetector";

import { upsertDailyLogWithOutbox } from "../../features/daily-log/services/dailyLogEngine";
import {
  autoClosePriorSessionsWithOutbox,
  upsertDailySessionWithOutbox,
} from "../../features/dailySession/services/dailySessionEngine";
import { completeTask, createTask, skipTask, updateTask } from "../../features/tasks/engine/taskEngine";

export type SimulationMode = "full_pipeline" | "fast_in_memory";

export interface CreateLongitudinalRunInput {
  personaId: string; // ObjectId or personaUid
  seed?: number;
  startDate?: string; // YYYY-MM-DD
  timezone?: string;
  durationDays?: number;
  mode?: "full_pipeline" | "fast_in_memory" | "fast_memory";
  disruptionProfile?: DisruptionProfile | null;
  kernelVersion?: string;
  generatorVersion?: string;
}

export interface RunChunkOptions {
  maxDaysPerChunk?: number;
}

export interface ReplayVerificationResult {
  verified: boolean;
  runUid: string;
  mode: SimulationMode;
  daysVerified: number;
  storedRunHash: string | null;
  replayedRunHash: string | null;
  firstDivergentDay: number | null;
  date: string | null;
  storedDayHash: string | null;
  replayedDayHash: string | null;
  diffPaths: ProjectionDiffItem[];
}

export interface CrossModeParityResult {
  isCrossMode: boolean;
  passed: boolean;
  daysCompared: number;
  categoricalMismatches: Array<{ dayIndex: number; field: string; runA: unknown; runB: unknown }>;
  toleranceViolations: Array<{ dayIndex: number; field: string; delta: number; tolerance: number; runA: unknown; runB: unknown }>;
  maxNumericDeltas: Record<string, number>;
  infrastructureDiffs: Array<{ dayIndex: number; runAOutbox: unknown; runBOutbox: unknown }>;
}

interface CheckpointState {
  carryoverTasks: SimTaskCarryover[];
  priorDayContext: PriorDayFeedbackContext | null;
  goals: SimGoalSpec[];
  simGoalKeyToId: Record<string, string>;
  simTaskKeyToId: Record<string, string>;
  cumulativeHash: string;
  inMemory?: {
    dailyLogs: any[];
    tasks: any[];
    goals: any[];
    learnedTaskArchetypes: LearnedArchetypeStats[];
    stateHistoryBlocks: StateHistoryBlock[];
  };
}

const DEFAULT_GENERATOR_VERSION = "sim-gen-v1.1";
const DEFAULT_KERNEL_VERSION = "v1.1.0-canonical";

function normalizeMode(mode?: string): SimulationMode {
  if (mode === "fast_in_memory" || mode === "fast_memory") return "fast_in_memory";
  return "full_pipeline";
}

async function findRunDoc(models: SimBoundModels, runIdOrUid: string): Promise<any | null> {
  if (mongoose.Types.ObjectId.isValid(runIdOrUid)) {
    return models.SimulationRun.findOne({
      $or: [{ _id: new mongoose.Types.ObjectId(runIdOrUid) }, { runUid: runIdOrUid }],
    });
  }
  return models.SimulationRun.findOne({ runUid: runIdOrUid });
}

async function findPersonaDoc(models: SimBoundModels, personaIdOrUid: string): Promise<any | null> {
  if (mongoose.Types.ObjectId.isValid(personaIdOrUid)) {
    return models.SimulationPersona.findOne({
      $or: [{ _id: new mongoose.Types.ObjectId(personaIdOrUid) }, { personaUid: personaIdOrUid }],
    }).lean();
  }
  return models.SimulationPersona.findOne({ personaUid: personaIdOrUid }).lean();
}

function buildPersonaSnapshot(personaDoc: any): Record<string, any> {
  const simulationProfile: SimulationProfile = buildSimulationProfileFromPersona(personaDoc);
  return {
    personaUid: personaDoc.personaUid,
    code: personaDoc.code,
    name: personaDoc.name,
    personaVersion: personaDoc.personaVersion ?? "1.0.0",
    archetype: personaDoc.metadata?.archetype ?? "CUSTOM",
    identity: personaDoc.identity ?? {},
    traits: personaDoc.traits ?? {},
    initialState: personaDoc.initialState ?? {},
    lifestyle: personaDoc.lifestyle ?? {},
    motivation: personaDoc.motivation ?? {},
    simulationProfile,
  };
}

function buildCanonicalProjection(params: {
  day: GeneratedSyntheticDay;
  mode: SimulationMode;
  kernelVersion: string;
  generatorVersion: string;
  evalOut: ReturnType<typeof evaluateCanonicalPipeline>;
  telemetryQuality: any;
  stateHistoryBlocks: StateHistoryBlock[];
  eras: any[];
  learnedTaskArchetypes: LearnedArchetypeStats[];
  goalKeyLookup: Map<string, string>;
  anomalies: SimulationAnomaly[];
}): CanonicalDayProjection {
  const {
    day,
    mode,
    kernelVersion,
    generatorVersion,
    evalOut,
    telemetryQuality,
    stateHistoryBlocks,
    eras,
    learnedTaskArchetypes,
    goalKeyLookup,
    anomalies,
  } = params;

  const activeBlock = stateHistoryBlocks.length > 0 ? stateHistoryBlocks[stateHistoryBlocks.length - 1] : null;
  const activeEra = eras.length > 0 ? eras[eras.length - 1] : null;

  const personalBaselineProj: CanonicalDayProjection["canonicalOutputs"]["personalBaseline"] = {};
  if (evalOut.personalBaseline?.dimensions) {
    const dims = Object.keys(evalOut.personalBaseline.dimensions).sort() as BaselineDimensionKey[];
    for (const dim of dims) {
      const d = evalOut.personalBaseline.dimensions[dim];
      personalBaselineProj[dim] = {
        blendedBaseline: d.blendedBaseline,
        empiricalMean: d.empiricalMean,
        alpha: d.alpha,
        maturity: d.maturity,
        validObservationsCount: d.validObservationsCount,
        confidence: d.confidence,
      };
    }
  }

  const candidateScoresSorted: Record<string, number> = {};
  const rawScores = (evalOut.lifeState.diagnostics?.candidateScores ?? {}) as Record<string, number>;
  for (const k of Object.keys(rawScores).sort()) {
    candidateScoresSorted[k] = rawScores[k];
  }

  return {
    header: {
      dayIndex: day.dayIndex,
      date: day.date,
      timezone: day.timezone,
      simReferenceTimestampMs: day.simReferenceTimestampMs,
      mode,
      kernelVersion,
      generatorVersion,
    },
    generatedInputs: {
      wakeTimestampUtc: day.wakeTimestampUtc,
      sleepTimestampUtc: day.sleepTimestampUtc,
      sleepHours: day.sleepHours,
      sleepQuality: day.sleepQuality,
      sleepTimeLocal: day.sleepTimeLocal,
      wakeTimeLocal: day.wakeTimeLocal,
      scheduledEnergyCheckins: [...day.scheduledEnergyCheckins]
        .sort((a, b) => a.slotIndex - b.slotIndex)
        .map((s) => ({
          slotIndex: s.slotIndex,
          kind: s.kind,
          scheduledAtUtc: s.scheduledAtUtc,
          expireAtUtc: s.expireAtUtc,
          status: s.status,
          snoozeCount: s.snoozeCount,
          completedAtUtc: s.completedAtUtc,
          energyValue: s.energyValue,
          sleepQualityValue: s.sleepQualityValue,
          suppressedByLogicalEventKey: s.suppressedByLogicalEventKey,
        })),
      eodSessionClosure: {
        status: day.eodSessionClosure.status,
        closedAtUtc: day.eodSessionClosure.closedAtUtc,
        eodMood: day.eodSessionClosure.eodMood,
        eodStrain: day.eodSessionClosure.eodStrain,
      },
      tasks: [...day.tasks]
        .sort((a, b) => a.simTaskKey.localeCompare(b.simTaskKey))
        .map((t) => ({
          simTaskKey: t.simTaskKey,
          title: t.title,
          categoryKey: t.categoryKey,
          estimatedDuration: t.estimatedDuration,
          assignedEnergyCost: t.assignedEnergyCost,
          energyCostSource: t.energyCostSource,
          outcome: t.outcome,
          completedAtUtc: t.completedAtUtc,
          deferredToDate: t.deferredToDate,
        })),
      taskEnergyFeedback: [...day.taskEnergyFeedback]
        .sort((a, b) =>
          a.reportedAtUtc !== b.reportedAtUtc
            ? a.reportedAtUtc - b.reportedAtUtc
            : a.simTaskKey.localeCompare(b.simTaskKey)
        )
        .map((f) => ({
          simTaskKey: f.simTaskKey,
          taskDifficulty: f.taskDifficulty,
          currentEnergy: f.currentEnergy,
          actualDurationMinutes: f.actualDurationMinutes,
          suppressedSlotIndex: f.suppressedSlotIndex,
        })),
      habits: [...day.habits]
        .sort((a, b) => a.habitKey.localeCompare(b.habitKey))
        .map((h) => ({ habitKey: h.habitKey, completed: h.completed })),
      exercise: { ...day.exercise },
      disruptions: [...day.disruptions].sort(),
    },
    canonicalOutputs: {
      telemetryQuality: {
        overallConfidence: telemetryQuality.overallConfidence ?? 0,
        dayCoverage: telemetryQuality.coverage ?? 0,
        fieldCompleteness: telemetryQuality.completeness ?? 0,
        freshnessRetention: telemetryQuality.consistencyScore ?? 0,
        provenanceReliability: 1,
      },
      personalBaseline: personalBaselineProj,
      sleepRecovery: {
        durationHours: evalOut.sleepRecovery?.durationHours?.value ?? null,
        durationAdequacy: evalOut.sleepRecovery?.durationAdequacy?.value ?? null,
        sleepQuality: evalOut.sleepRecovery?.sleepQuality?.value ?? null,
        sleepRegularity: evalOut.sleepRecovery?.sleepRegularity?.value ?? null,
        recoveryScore: evalOut.sleepRecovery?.recoveryScore?.value ?? null,
        optimalTargetHours: evalOut.sleepRecovery?.optimalTargetHours ?? 7.5,
        isCatchupRecoveryNight: Boolean(evalOut.sleepRecovery?.isCatchupRecoveryNight),
      },
      capacity: {
        rawCapacity: evalOut.capacity.rawCapacity ?? null,
        safeDivisor: evalOut.capacity.safeDivisor,
        effortBudgetPts: evalOut.capacity.effortBudgetPts,
        intraDayDrain: evalOut.capacity.intraDayDrain,
        status: evalOut.capacity.status,
        confidence: evalOut.capacity.confidence,
      },
      demand: {
        uniquePendingTaskCount: evalOut.demand.uniquePendingTaskCount,
        immediateEffortPts: evalOut.demand.immediateEffortPts,
        nearHorizonEffortPts: evalOut.demand.nearHorizonEffortPts,
        scheduleDensityFactor: evalOut.demand.scheduleDensityFactor,
        demandToCapacityRatio: evalOut.demand.demandToCapacityRatio ?? null,
        demandScore: evalOut.demand.demandScore,
      },
      goalPressure: {
        globalPressureScore: evalOut.globalGoalPressure.globalPressureScore,
        normalizedGlobalPressure: evalOut.globalGoalPressure.normalizedGlobalPressure,
        mode: evalOut.globalGoalPressure.mode,
        perGoal: [...evalOut.canonicalGoalPressures]
          .map((g) => ({
            simGoalKey: goalKeyLookup.get(g.goalId) ?? g.goalTitle,
            nature: g.nature,
            priority: g.priority,
            eligibility: g.eligibility,
            pressureScore: g.pressureScore,
            normalizedPressure: g.normalizedPressure,
            status: g.status,
          }))
          .sort((a, b) => a.simGoalKey.localeCompare(b.simGoalKey)),
      },
      cognitiveState: {
        cognitiveLoad: evalOut.cognitiveState.cognitiveLoad?.estimate ?? null,
        strain: evalOut.cognitiveState.stress?.estimate ?? null,
        focusReadiness: evalOut.cognitiveState.focusReadiness?.estimate ?? null,
        mentalClarity: evalOut.cognitiveState.mentalClarity?.estimate ?? null,
        capacityReference: evalOut.cognitiveState.capacityReference ?? null,
        stateLabel: evalOut.cognitiveState.evidenceEvaluationStatus ?? "UNKNOWN",
        overallConfidence: Number(
          (
            ((evalOut.cognitiveState.stress?.confidence ?? 0) +
              (evalOut.cognitiveState.energy?.confidence ?? 0) +
              (evalOut.cognitiveState.cognitiveLoad?.confidence ?? 0) +
              (evalOut.cognitiveState.focusReadiness?.confidence ?? 0)) /
            4
          ).toFixed(4)
        ),
      },
      lifeState: {
        state: evalOut.lifeState.state,
        candidateWinner: evalOut.lifeState.state ?? null,
        candidateScores: candidateScoresSorted,
        confidence: evalOut.lifeState.confidence,
        skipStateHistoryCommit: Boolean(evalOut.lifeState.skipStateHistoryCommit),
      },
      stateHistory: {
        activeBlockState: activeBlock?.state ?? null,
        startDate: activeBlock?.startDate ?? null,
        durationDays: activeBlock?.durationDays ?? 0,
        pendingCandidateState: activeBlock?.pendingCandidateState ?? null,
        pendingDays: activeBlock?.pendingDays ?? 0,
        avgCapacity: activeBlock?.avgCapacity ?? null,
        avgStrain: activeBlock?.avgStrain ?? null,
        avgSleepRecovery: activeBlock?.avgSleepRecovery ?? null,
        avgMood: activeBlock?.avgMood ?? null,
      },
      lifeEra: {
        eraCount: eras.length,
        activeEraDominantState: activeEra?.dominantState ?? null,
        direction: activeEra?.direction ?? null,
        volatility: activeEra?.volatility ?? null,
        stability: activeEra?.stability ?? null,
      },
      trajectory: {
        horizonDays: evalOut.trajectoryForecast.horizonDays,
        projectedCapacity: evalOut.trajectoryForecast.projectedCapacity ?? null,
        projectedDemandRatio: evalOut.trajectoryForecast.projectedDemandRatio ?? null,
        burnoutRisk: evalOut.trajectoryForecast.burnoutRisk,
        recoveryReadiness: evalOut.trajectoryForecast.recoveryReadiness ?? null,
        trajectoryLabel: evalOut.trajectoryForecast.trajectoryLabel,
      },
      learningState: {
        learnedTaskArchetypes: [...learnedTaskArchetypes]
          .sort((a, b) => a.archetypeKey.localeCompare(b.archetypeKey))
          .map((a) => ({
            archetypeKey: a.archetypeKey,
            learnedCost: a.learnedCost,
            observationCount: a.observationCount,
            standardDeviation: a.standardDeviation,
            confidence: a.confidence,
            pendingOutlierValue: a.pendingOutlierValue ?? null,
          })),
      },
    },
    anomalies: [...anomalies].map((a) => ({
      code: a.code,
      severity: a.severity,
      metric: a.metric,
      message: a.message,
    })),
  };
}

function buildBaselineAndSleepFromLogs(
  userId: string,
  logs: any[],
  referenceTimestampMs: number
): { personalBaseline: PersonalBaselineSnapshot; sleepRecovery: SleepRecoverySnapshot } {
  const series: BaselineSeriesInput = {
    sleepHours: [],
    sleepMidpointMin: [],
    sleepQuality: [],
    energy: [],
    strain: [],
    mood: [],
  };
  const nightRecords: NightSleepRecord[] = [];

  for (const log of logs) {
    const ts = log.date ? new Date(log.date).getTime() : referenceTimestampMs;
    if (!Number.isFinite(ts)) continue;
    const qualScale: 5 | 10 =
      log.sleep?.morningQualityScale === 10 || (log.sleep?.quality ?? 0) > 5 ? 10 : 5;

    const hoursSig = validateSleepDurationHours(log.sleep?.hours, "DIRECT_USER", ts);
    if (hoursSig.value !== null && hoursSig.status === "OBSERVED") {
      series.sleepHours!.push({ value: hoursSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    const midpoint = computeSleepMidpointMinutes(log.sleep?.sleepTime, log.sleep?.wakeTime, log.sleep?.hours);
    if (midpoint !== null) {
      series.sleepMidpointMin!.push({ value: midpoint, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    const qualSig = normalizeRatingSignal(log.sleep?.quality, qualScale, "DIRECT_USER", ts);
    if (qualSig.value !== null && qualSig.status === "OBSERVED") {
      series.sleepQuality!.push({ value: qualSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    const energySig = normalizeRatingSignal(log.mental?.energy, 5, "DIRECT_USER", ts);
    if (energySig.value !== null && energySig.status === "OBSERVED") {
      series.energy!.push({ value: energySig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    const strainSig = normalizeRatingSignal(log.mental?.stress, 5, "DIRECT_USER", ts);
    if (strainSig.value !== null && strainSig.status === "OBSERVED") {
      series.strain!.push({ value: strainSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    const moodSig = normalizeRatingSignal(log.mental?.mood, 5, "DIRECT_USER", ts);
    if (moodSig.value !== null && moodSig.status === "OBSERVED") {
      series.mood!.push({ value: moodSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }
    if (log.date) {
      nightRecords.push({
        date: log.date,
        observedAtMs: ts,
        hours: log.sleep?.hours ?? null,
        qualityRaw: log.sleep?.quality ?? null,
        qualityScale: qualScale,
        sleepTime: log.sleep?.sleepTime ?? null,
        wakeTime: log.sleep?.wakeTime ?? null,
        provenance: "DIRECT_USER",
      });
    }
  }

  const personalBaseline = personalBaselineEngine.compute(userId, series, referenceTimestampMs);
  const sleepRecovery = sleepRecoveryEngine.compute(nightRecords, referenceTimestampMs, personalBaseline);
  return { personalBaseline, sleepRecovery };
}

function computeFieldCompleteness(logs: any[]): number {
  if (logs.length === 0) return 0;
  let present = 0;
  const total = logs.length * 4;
  for (const log of logs) {
    if (typeof log.mental?.energy === "number") present++;
    if (typeof log.mental?.stress === "number") present++;
    if (typeof log.mental?.mood === "number") present++;
    if (typeof log.sleep?.hours === "number") present++;
  }
  return total > 0 ? present / total : 0;
}

export class LongitudinalRunOrchestrator {
  public static async createRun(
    simConn: mongoose.Connection,
    input: CreateLongitudinalRunInput
  ): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);

    const personaDoc = await findPersonaDoc(models, input.personaId);
    if (!personaDoc) {
      throw new Error(`Persona not found: ${input.personaId}`);
    }

    const mode = normalizeMode(input.mode);
    const seed = Number.isFinite(Number(input.seed)) ? Math.floor(Number(input.seed)) : 42;
    const durationDays = Math.max(1, Math.min(90, Math.round(Number(input.durationDays ?? 7))));
    const startDate =
      input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)
        ? input.startDate
        : "2026-01-05";
    const timezone = input.timezone || "UTC";
    const kernelVersion = input.kernelVersion || DEFAULT_KERNEL_VERSION;
    const generatorVersion = input.generatorVersion || DEFAULT_GENERATOR_VERSION;
    const disruptionProfile = input.disruptionProfile ?? null;

    const personaSnapshot = buildPersonaSnapshot(personaDoc);
    const runConfigHash = SnapshotHasher.computeRunConfigHash({
      personaSnapshot,
      seed,
      startDate,
      timezone,
      durationDays,
      mode,
      disruptionProfile,
      kernelVersion,
      generatorVersion,
    });

    const nonce = crypto.randomBytes(4).toString("hex");
    const runUid = `SIM_${personaDoc.code}_${seed}_${durationDays}d_${nonce}`;
    const virtualUserObjId = new mongoose.Types.ObjectId();
    const virtualUserId = virtualUserObjId.toString();

    await models.User.create({
      _id: virtualUserObjId,
      email: `sim+${runUid}@synthetic.lifeos.local`,
      name: `${personaDoc.name} (Sim)`,
      isSynthetic: true,
      simulationRunId: runUid,
    });

    const runDoc = await models.SimulationRun.create({
      runUid,
      personaId: personaDoc._id,
      status: "CREATED",
      tick: 0,
      seed,
      mode,
      virtualUserId,
      currentDay: 0,
      durationDays,
      runHash: null,
      runConfigHash,
      startDate,
      timezone,
      generatorVersion,
      personaSnapshot,
      disruptionProfile,
      kernelVersion,
      configuration: {
        startDay: 1,
        startMinute: 420,
        totalDays: durationDays,
        maxTicks: durationDays,
        tickIntervalMinutes: 1440,
        deterministicReplay: true,
        persistSnapshots: true,
        enableLogging: true,
      },
      context: {
        personaId: personaDoc._id,
        personaUid: personaDoc.personaUid,
        personaCode: personaDoc.code,
        personaName: personaDoc.name,
        personaVersion: personaDoc.personaVersion ?? "1.0.0",
        runUid,
        simulationSeed: seed,
        startMinute: 420,
        kernelVersion,
      },
    });

    return runDoc.toObject();
  }

  public static async startRun(
    simConn: mongoose.Connection,
    runIdOrUid: string,
    opts?: RunChunkOptions
  ): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);
    if (runDoc.status === "COMPLETED" || runDoc.status === "CANCELLED") {
      return runDoc.toObject();
    }
    return this.executeRunChunk(simConn, runDoc, opts);
  }

  public static async resumeRun(
    simConn: mongoose.Connection,
    runIdOrUid: string,
    opts?: RunChunkOptions
  ): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);
    if (runDoc.status === "COMPLETED" || runDoc.status === "CANCELLED") {
      return runDoc.toObject();
    }
    await models.SimulationRun.updateOne(
      { _id: runDoc._id },
      { $set: { status: "RUNNING" }, $inc: { "metrics.resumeCount": 1 } }
    );
    const refreshed = await models.SimulationRun.findById(runDoc._id);
    return this.executeRunChunk(simConn, refreshed, opts);
  }

  public static async pauseRun(simConn: mongoose.Connection, runIdOrUid: string): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);
    if (runDoc.status === "COMPLETED" || runDoc.status === "CANCELLED") {
      return runDoc.toObject();
    }
    const updated = await models.SimulationRun.findOneAndUpdate(
      { _id: runDoc._id },
      { $set: { status: "PAUSED", pausedAt: new Date() }, $inc: { "metrics.pauseCount": 1 } },
      { new: true }
    ).lean();
    return updated;
  }

  public static async cancelRun(simConn: mongoose.Connection, runIdOrUid: string): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);
    return models.SimulationRun.findOneAndUpdate(
      { _id: runDoc._id },
      { $set: { status: "CANCELLED" } },
      { new: true }
    ).lean();
  }

  public static async resetRun(simConn: mongoose.Connection, runIdOrUid: string): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);

    await cleanupSimulationRun(simConn, {
      runUid: runDoc.runUid,
      virtualUserId: runDoc.virtualUserId,
      mode: "reset",
    });

    // Recreate clean synthetic User document for future run execution
    const virtualUserObjId = new mongoose.Types.ObjectId(runDoc.virtualUserId);
    await models.User.create({
      _id: virtualUserObjId,
      email: `sim+${runDoc.runUid}@synthetic.lifeos.local`,
      name: `${runDoc.context?.personaName ?? "Persona"} (Sim)`,
      isSynthetic: true,
      simulationRunId: runDoc.runUid,
    });

    return models.SimulationRun.findOneAndUpdate(
      { _id: runDoc._id },
      {
        $set: {
          status: "CREATED",
          tick: 0,
          currentDay: 0,
          runHash: null,
          pausedAt: null,
          completedAt: null,
          checkpointState: null,
          error: null,
        },
      },
      { new: true }
    ).lean();
  }

  public static async deleteRun(simConn: mongoose.Connection, runIdOrUid: string): Promise<SimCleanupResult> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);

    return cleanupSimulationRun(simConn, {
      runUid: runDoc.runUid,
      virtualUserId: runDoc.virtualUserId,
      mode: "delete",
    });
  }

  private static async executeRunChunk(
    simConn: mongoose.Connection,
    runDoc: any,
    opts?: RunChunkOptions
  ): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const mode = normalizeMode(runDoc.mode);
    const durationDays = Number(runDoc.durationDays ?? runDoc.configuration?.totalDays ?? 7);
    const maxChunk = Math.max(1, Number(opts?.maxDaysPerChunk ?? durationDays));
    const startDate = String(runDoc.startDate || "2026-01-05");
    const timezone = String(runDoc.timezone || "UTC");
    const kernelVersion = String(runDoc.kernelVersion || DEFAULT_KERNEL_VERSION);
    const generatorVersion = String(runDoc.generatorVersion || DEFAULT_GENERATOR_VERSION);
    const personaSnapshot = runDoc.personaSnapshot || buildPersonaSnapshot({});
    const profile: SimulationProfile =
      personaSnapshot.simulationProfile || buildSimulationProfileFromPersona(personaSnapshot);
    const personaUid = String(personaSnapshot.personaUid || runDoc.context?.personaUid || "PER_UNKNOWN");
    const virtualUserId = String(runDoc.virtualUserId);
    const logicalUserKey = `sim_user_${personaUid}_${runDoc.seed}`;

    await models.SimulationRun.updateOne(
      { _id: runDoc._id },
      { $set: { status: "RUNNING" } }
    );

    let checkpoint: CheckpointState = runDoc.checkpointState
      ? JSON.parse(JSON.stringify(runDoc.checkpointState))
      : {
          carryoverTasks: [],
          priorDayContext: null,
          goals: buildDefaultGoalsForPersona(profile),
          simGoalKeyToId: {},
          simTaskKeyToId: {},
          cumulativeHash: String(runDoc.runConfigHash),
          inMemory:
            mode === "fast_in_memory"
              ? {
                  dailyLogs: [],
                  tasks: [],
                  goals: [],
                  learnedTaskArchetypes: [],
                  stateHistoryBlocks: [],
                }
              : undefined,
        };

    const drain = mode === "full_pipeline" ? new SimOutboxDrain(simConn) : null;
    const rt = drain ? drain.getRuntime() : null;

    // Seed initial goals on Day 0 -> Day 1
    if ((runDoc.currentDay ?? 0) === 0 && Object.keys(checkpoint.simGoalKeyToId).length === 0) {
      if (mode === "full_pipeline" && rt) {
        for (const g of checkpoint.goals) {
          const gId = new mongoose.Types.ObjectId();
          const targetDate = g.targetDaysOffset
            ? new Date(`${addCalendarDays(startDate, g.targetDaysOffset)}T23:59:59Z`)
            : undefined;
          await models.Goal.create({
            _id: gId,
            userId: virtualUserId,
            title: g.title,
            status: "active",
            nature: g.nature,
            cadence: g.cadence,
            targetCompletionDate: targetDate,
            signals: g.linkedHabitKey
              ? [{ key: `habits.${g.linkedHabitKey}`, weight: 1, direction: "higher_better" }]
              : [],
            deliverableProgressPercent: 0,
          });
          checkpoint.simGoalKeyToId[g.simGoalKey] = gId.toString();
        }
      } else if (checkpoint.inMemory) {
        for (const g of checkpoint.goals) {
          const id = `mem_goal_${g.simGoalKey}`;
          checkpoint.simGoalKeyToId[g.simGoalKey] = id;
          checkpoint.inMemory.goals.push({
            _id: id,
            userId: virtualUserId,
            title: g.title,
            status: "active",
            nature: g.nature,
            cadence: g.cadence,
            linkedHabitKey: g.linkedHabitKey,
            signals: g.linkedHabitKey
              ? [{ key: `habits.${g.linkedHabitKey}`, weight: 1, direction: "higher_better" }]
              : [],
            deliverableProgressPercent: 0,
          });
        }
      }
    }

    const goalKeyLookup = new Map<string, string>();
    for (const [k, v] of Object.entries(checkpoint.simGoalKeyToId)) {
      goalKeyLookup.set(v, k);
    }

    const startDay = Number(runDoc.currentDay ?? 0) + 1;
    const endDay = Math.min(durationDays, startDay + maxChunk - 1);

    for (let d = startDay; d <= endDay; d++) {
      // Check for external pause / cancel between days
      const liveStatusDoc = await models.SimulationRun.findById(runDoc._id)
        .select("status")
        .lean() as { status?: string } | null;
      if (liveStatusDoc?.status === "PAUSED" || liveStatusDoc?.status === "CANCELLED") {
        break;
      }

      const dayStartMs = Date.now();
      const date = addCalendarDays(startDate, d - 1);

      // Fetch current learnedTaskArchetypes
      let learnedTaskArchetypes: LearnedArchetypeStats[] = [];
      if (mode === "full_pipeline") {
        const bp = await models.BehavioralProfile.findOne({ userId: virtualUserId })
          .select("learnedTaskArchetypes")
          .lean() as { learnedTaskArchetypes?: LearnedArchetypeStats[] } | null;
        learnedTaskArchetypes = Array.isArray(bp?.learnedTaskArchetypes)
          ? [...bp!.learnedTaskArchetypes]
          : [];
      } else if (checkpoint.inMemory) {
        learnedTaskArchetypes = [...checkpoint.inMemory.learnedTaskArchetypes];
      }

      const generated = generateSyntheticDay({
        logicalUserKey,
        masterSeed: Number(runDoc.seed),
        dayIndex: d,
        date,
        timezone,
        profile,
        disruptionProfile: runDoc.disruptionProfile ?? null,
        priorDayContext: checkpoint.priorDayContext,
        carryoverTasks: checkpoint.carryoverTasks,
        goals: checkpoint.goals,
        learnedTaskArchetypes,
      });

      let outboxStats: SimDrainReport | null = null;
      let evalOut: ReturnType<typeof evaluateCanonicalPipeline>;
      let telemetryQuality: any;
      let stateHistoryBlocks: StateHistoryBlock[] = [];
      let eras: any[] = [];
      let finalLearnedArchetypes: LearnedArchetypeStats[] = learnedTaskArchetypes;

      const prevStateBlock = await this.getPrevStateHistoryInfo(mode, models, virtualUserId, checkpoint);

      if (mode === "full_pipeline" && drain && rt) {
        // 1. Auto-close prior open session if any
        if (generated.autoClosedPriorSession) {
          await autoClosePriorSessionsWithOutbox(virtualUserId, date, {
            dailySessionModel: models.DailySession,
            outboxService: rt.outboxService,
            occurredAt: new Date(generated.wakeTimestampUtc),
          });
        }

        // 2. Wake event
        await upsertDailySessionWithOutbox({
          userId: virtualUserId,
          date,
          eventType: "domain.daily_session.woke",
          source: "sim.daily_session.wake",
          clientMutationId: deriveDeterministicId("wake", runDoc.runUid, d),
          domainUpdates: { wokeAtUtc: new Date(generated.wakeTimestampUtc) },
          eventPayload: { userId: virtualUserId, date, wakeTimeLocal: generated.wakeTimeLocal },
          occurredAt: new Date(generated.wakeTimestampUtc),
          dailySessionModel: models.DailySession,
          outboxService: rt.outboxService,
        });

        // 3. Persist DailyCheckinSchedule (4 scheduled slots + eodPromptAtUtc)
        await models.DailyCheckinSchedule.findOneAndUpdate(
          { userId: virtualUserId, date },
          {
            $set: {
              userId: virtualUserId,
              date,
              timezone,
              wakeTimestampUtc: generated.wakeTimestampUtc,
              targetSleepTimestampUtc: generated.sleepTimestampUtc,
              wakingWindowMinutes: generated.wakingWindowMinutes,
              intervalMinutes: generated.intervalMinutes,
              configuredCount: generated.configuredCheckinCount,
              eodPromptAtUtc: generated.eodPromptAtUtc,
              slots: generated.scheduledEnergyCheckins.map((s) => ({
                slotIndex: s.slotIndex,
                kind: s.kind,
                scheduledAtUtc: s.scheduledAtUtc,
                expireAtUtc: s.expireAtUtc,
                status: s.status,
                snoozeCount: s.snoozeCount,
                suppressedByEventId: s.suppressedByLogicalEventKey,
                completedAtUtc: s.completedAtUtc,
                energyValue: s.energyValue,
                sleepQualityValue: s.sleepQualityValue,
              })),
            },
          },
          { upsert: true, new: true }
        );

        // 4. Tasks (Create + Outcome)
        for (const t of generated.tasks) {
          let taskId = checkpoint.simTaskKeyToId[t.simTaskKey];
          if (!taskId) {
            const created = await createTask(
              virtualUserId,
              {
                title: t.title,
                dueDate: date,
                priority: "medium",
                goalId: t.simGoalKey ? checkpoint.simGoalKeyToId[t.simGoalKey] : undefined,
                metadata: {
                  energyCost: t.assignedEnergyCost,
                  estimatedDuration: t.estimatedDuration,
                  categoryKey: t.categoryKey,
                } as any,
              },
              timezone,
              models.Task,
              rt.outboxService,
              new Date(t.createdAtUtc)
            );
            const createdTaskDoc = created?.task ?? created;
            taskId = String(createdTaskDoc._id);
            checkpoint.simTaskKeyToId[t.simTaskKey] = taskId;
            // Ensure categoryKey & energyCostSource are preserved on Task.metadata
            await models.Task.updateOne(
              { _id: createdTaskDoc._id },
              {
                $set: {
                  "metadata.categoryKey": t.categoryKey,
                  "metadata.energyCostSource": t.energyCostSource,
                },
              }
            );
          }

          if (t.outcome === "completed") {
            await completeTask(
              virtualUserId,
              taskId,
              timezone,
              models.Task,
              rt.outboxService,
              new Date(t.actionAtUtc)
            );
          } else if (t.outcome === "deferred" && t.deferredToDate) {
            await updateTask(
              virtualUserId,
              taskId,
              { dueDate: t.deferredToDate },
              models.Task,
              rt.outboxService,
              new Date(t.actionAtUtc)
            );
          } else if (t.outcome === "skipped") {
            await skipTask(
              virtualUserId,
              taskId,
              models.Task,
              rt.outboxService,
              new Date(t.actionAtUtc)
            );
          }
        }

        // 5. Post-Task Energy Feedback (domain.task.energy_feedback via Outbox)
        for (const fb of generated.taskEnergyFeedback) {
          const taskId = checkpoint.simTaskKeyToId[fb.simTaskKey];
          if (!taskId) continue;
          const taskDoc = await models.Task.findById(taskId);
          if (!taskDoc) continue;
          const ver = Number(taskDoc.version ?? 0);
          const epoch = Number(taskDoc.mutationEpoch ?? 0);
          await rt.outboxService.persistWithStandaloneFencing({
            userId: virtualUserId,
            aggregateModel: models.Task,
            aggregateId: taskId,
            clientMutationId: deriveDeterministicId("fb", runDoc.runUid, fb.logicalEventKey),
            diffHash: deriveDeterministicId("fb_diff", fb.logicalEventKey),
            expectedVersion: ver,
            fencingEpoch: epoch,
            domainUpdates: {
              "metadata.actualEnergyCost": fb.taskDifficulty,
              "metadata.actualDurationMinutes": fb.actualDurationMinutes,
            },
            eventDrafts: [
              {
                userId: virtualUserId,
                category: "DOMAIN_EVENT",
                type: "domain.task.energy_feedback",
                aggregateId: taskId,
                aggregateType: "task",
                aggregateVersion: ver + 1,
                source: "sim.tasks.energy_feedback",
                payload: {
                  taskId,
                  userId: virtualUserId,
                  categoryKey: fb.categoryKey,
                  estimatedDuration: fb.estimatedDuration,
                  actualDurationMinutes: fb.actualDurationMinutes,
                  taskDifficulty: fb.taskDifficulty,
                  actualEnergyCost: fb.taskDifficulty,
                  currentEnergy: fb.currentEnergy,
                },
                occurredAt: new Date(fb.reportedAtUtc),
              },
            ],
          });
        }

        // 6. Exercise WorkoutSession if performed
        if (generated.exercise.performed) {
          await models.WorkoutSession.create({
            userId: virtualUserId,
            date: new Date(generated.wakeTimestampUtc + 90 * 60_000),
            dateOnly: date,
            durationSeconds: generated.exercise.durationMin * 60,
            workoutType: "simulation_workout",
            strainScore:
              generated.exercise.intensity === "vigorous"
                ? 0.75
                : generated.exercise.intensity === "moderate"
                  ? 0.5
                  : 0.25,
          });
        }

        // 7. Complete DailyLog upsert with Outbox
        const habitsObj: Record<string, boolean> = {};
        for (const h of generated.habits) {
          habitsObj[h.habitKey] = h.completed;
        }
        const energyCheckinsArr = generated.scheduledEnergyCheckins
          .filter((s) => s.status === "COMPLETED" && s.energyValue !== null)
          .map((s) => ({
            timestampUtc: s.completedAtUtc ?? s.scheduledAtUtc,
            energy: s.energyValue!,
            source: s.slotIndex === 0 ? "morning_checkin" : "energy_pulse",
          }));

        await upsertDailyLogWithOutbox({
          userId: virtualUserId,
          date,
          sections: {
            sleep: {
              hours: generated.sleepHours,
              quality: generated.sleepQuality,
              morningQualityScale: 5,
              sleepTime: generated.sleepTimeLocal,
              wakeTime: generated.wakeTimeLocal,
            },
            mental: {
              energy: generated.dayAvgEnergy1to5,
              stress: generated.dayEndStress1to5,
              mood: generated.eodSessionClosure.eodMood ?? generated.dayEndMood1to5,
              scaleVersion: 5,
              energyCheckins: energyCheckinsArr,
              eodMood: generated.eodSessionClosure.eodMood,
              eodStrain: generated.eodSessionClosure.eodStrain,
            },
            physical: {
              gym: generated.exercise.performed,
            },
            work: {
              deepWorkHours: generated.deepWorkHours,
            },
            habits: habitsObj,
            planning: {
              plannedTasks: generated.tasks.length,
              completedTasks: generated.tasks.filter((t) => t.outcome === "completed").length,
            },
          },
          options: {
            clientMutationId: deriveDeterministicId("dailylog", runDoc.runUid, d),
            source: "sim.daily_log.eod",
            occurredAt: new Date(generated.simReferenceTimestampMs),
            dailyLogModel: models.DailyLog,
            outboxService: rt.outboxService,
          },
        });

        // 8. Explicit EOD session closure if closed
        if (generated.eodSessionClosure.status === "explicit_closed" && generated.eodSessionClosure.closedAtUtc) {
          await upsertDailySessionWithOutbox({
            userId: virtualUserId,
            date,
            eventType: "domain.daily_session.slept",
            source: "sim.daily_session.eod",
            clientMutationId: deriveDeterministicId("eod", runDoc.runUid, d),
            domainUpdates: {
              isComplete: true,
              autoClosed: false,
              sleptAtUtc: new Date(generated.eodSessionClosure.closedAtUtc),
            },
            eventPayload: {
              userId: virtualUserId,
              date,
              eodMood: generated.eodSessionClosure.eodMood,
              eodStrain: generated.eodSessionClosure.eodStrain,
            },
            occurredAt: new Date(generated.eodSessionClosure.closedAtUtc),
            dailySessionModel: models.DailySession,
            outboxService: rt.outboxService,
          });
        }

        // 9. Drain all pending Outbox events through all 8 canonical consumers
        outboxStats = await drain.drainUserOutbox(virtualUserId, { maxCycles: 20 });

        // 10. Canonical telemetry ingestion + CanonicalPipelineEvaluator
        const telemetry = await rt.telemetryIngestionService.ingestTelemetry(
          virtualUserId,
          generated.simReferenceTimestampMs
        );
        telemetryQuality = telemetry.telemetryQuality;
        evalOut = evaluateCanonicalPipeline({
          userId: virtualUserId,
          generationTimestamp: generated.simReferenceTimestampMs,
          quality: telemetry.telemetryQuality,
          observations: telemetry.observations,
          dailyLogs: telemetry.raw14DayLogs,
          tasks: telemetry.activeTasks,
          goals: telemetry.activeGoals,
          personalBaseline: telemetry.personalBaseline ?? null,
          sleepRecovery: telemetry.sleepRecovery ?? null,
        });

        const persistedBlocks = await models.StateHistory.find({ userId: virtualUserId })
          .sort({ startDate: 1 })
          .lean();
        stateHistoryBlocks = persistedBlocks as unknown as StateHistoryBlock[];
        eras = lifeEraEngine.segment(stateHistoryBlocks);

        const bpAfter = await models.BehavioralProfile.findOne({ userId: virtualUserId })
          .select("learnedTaskArchetypes")
          .lean() as { learnedTaskArchetypes?: LearnedArchetypeStats[] } | null;
        finalLearnedArchetypes = Array.isArray(bpAfter?.learnedTaskArchetypes)
          ? [...bpAfter!.learnedTaskArchetypes]
          : [];
      } else {
        // fast_in_memory mode — exact same engines over per-run in-memory state
        const mem = checkpoint.inMemory!;
        for (const t of generated.tasks) {
          let memTask = mem.tasks.find((mt) => mt._id === t.simTaskKey);
          if (!memTask) {
            memTask = {
              _id: t.simTaskKey,
              userId: virtualUserId,
              title: t.title,
              dueDate: date,
              priority: "medium",
              status: "pending",
              goalId: t.simGoalKey ? checkpoint.simGoalKeyToId[t.simGoalKey] : null,
              metadata: {
                energyCost: t.assignedEnergyCost,
                estimatedDuration: t.estimatedDuration,
                categoryKey: t.categoryKey,
                energyCostSource: t.energyCostSource,
              },
            };
            mem.tasks.push(memTask);
          }
          if (t.outcome === "completed") {
            memTask.status = "completed";
            memTask.completedAt = new Date(t.actionAtUtc);
          } else if (t.outcome === "deferred" && t.deferredToDate) {
            memTask.dueDate = t.deferredToDate;
          } else if (t.outcome === "skipped") {
            memTask.status = "skipped";
          }
        }

        // Update learnedTaskArchetypes & task actuals via exact same TaskEnergyEstimator
        for (const fb of generated.taskEnergyFeedback) {
          const memTask = mem.tasks.find((mt) => mt._id === fb.simTaskKey);
          if (memTask) {
            memTask.metadata.actualEnergyCost = fb.taskDifficulty;
            memTask.metadata.actualDurationMinutes = fb.actualDurationMinutes;
          }
          const idx = mem.learnedTaskArchetypes.findIndex(
            (a) => a.archetypeKey === taskEnergyEstimator.estimate({ estimatedDuration: fb.estimatedDuration, categoryKey: fb.categoryKey }).archetypeKey
          );
          const updated = taskEnergyEstimator.updateArchetypeFromFeedback(
            idx >= 0 ? mem.learnedTaskArchetypes[idx] : null,
            fb.taskDifficulty,
            fb.categoryKey,
            fb.estimatedDuration,
            fb.reportedAtUtc
          );
          if (updated) {
            if (idx >= 0) mem.learnedTaskArchetypes[idx] = updated;
            else mem.learnedTaskArchetypes.push(updated);
          }
        }
        finalLearnedArchetypes = [...mem.learnedTaskArchetypes];

        const habitsObj: Record<string, boolean> = {};
        for (const h of generated.habits) habitsObj[h.habitKey] = h.completed;
        const energyCheckinsArr = generated.scheduledEnergyCheckins
          .filter((s) => s.status === "COMPLETED" && s.energyValue !== null)
          .map((s) => ({
            timestampUtc: s.completedAtUtc ?? s.scheduledAtUtc,
            energy: s.energyValue!,
            source: s.slotIndex === 0 ? "morning_checkin" : "energy_pulse",
          }));

        mem.dailyLogs.push({
          _id: `mem_log_${date}`,
          userId: virtualUserId,
          date,
          simReferenceTimestampMs: generated.simReferenceTimestampMs,
          sleep: {
            hours: generated.sleepHours,
            quality: generated.sleepQuality,
            morningQualityScale: 5,
            sleepTime: generated.sleepTimeLocal,
            wakeTime: generated.wakeTimeLocal,
          },
          mental: {
            energy: generated.dayAvgEnergy1to5,
            stress: generated.dayEndStress1to5,
            mood: generated.eodSessionClosure.eodMood ?? generated.dayEndMood1to5,
            scaleVersion: 5,
            energyCheckins: energyCheckinsArr,
            eodMood: generated.eodSessionClosure.eodMood,
            eodStrain: generated.eodSessionClosure.eodStrain,
          },
          physical: { gym: generated.exercise.performed },
          work: { deepWorkHours: generated.deepWorkHours },
          habits: habitsObj,
        });

        const cutoff14 = new Date(generated.simReferenceTimestampMs - 14 * 86_400_000).toISOString().slice(0, 10);
        const cutoff120 = new Date(generated.simReferenceTimestampMs - 120 * 86_400_000).toISOString().slice(0, 10);
        const raw14DayLogs = mem.dailyLogs.filter((l) => l.date >= cutoff14 && l.date <= date);
        const baselineLogs = mem.dailyLogs.filter((l) => l.date >= cutoff120 && l.date <= date);
        const activeTasks = mem.tasks.filter((t) => t.status === "pending" || t.status === "completed");

        const logDates = raw14DayLogs.map((l) => new Date(l.date));
        const completeness = computeFieldCompleteness(raw14DayLogs);
        telemetryQuality = calculateTelemetryQuality(
          logDates,
          14,
          completeness,
          generated.simReferenceTimestampMs
        );
        calculateCanonicalTelemetryQuality({
          logDates,
          fieldCompletenessRatio: completeness,
          referenceTimestamp: generated.simReferenceTimestampMs,
          requiredWindowDays: 14,
        });

        const observations = ObservationMapper.toObservations({
          userId: virtualUserId,
          generationTimestamp: generated.simReferenceTimestampMs,
          dailyLogs: raw14DayLogs,
          tasks: activeTasks,
          goals: mem.goals,
        });
        for (const l of raw14DayLogs) {
          if (typeof l.work?.deepWorkHours === "number") {
            const ts = l.simReferenceTimestampMs ?? new Date(l.date).getTime();
            observations.push(
              createFrozenObservation({
                id: `obs-cog-dw-mem-${l.date}`,
                type: "DeepWorkWindow",
                userId: virtualUserId,
                timestamp: ts,
                generatedAt: ts,
                generatedBy: "CognitiveHistoryConsumer",
                confidence: 0.9,
                normalizedValue: Math.min(1.0, Math.max(0.0, l.work.deepWorkHours / 6.0)),
                rawValue: l.work.deepWorkHours,
                unit: "hours",
                metadata: {},
                ownership: {
                  sourceCollection: "dailylogs",
                  sourceEntityId: String(l._id),
                  originatingSubsystem: "DailyLog",
                  createdAt: ts,
                },
              })
            );
          }
        }
        observations.sort((a, b) => (a.timestamp !== b.timestamp ? a.timestamp - b.timestamp : a.id.localeCompare(b.id)));

        const { personalBaseline, sleepRecovery } = buildBaselineAndSleepFromLogs(
          virtualUserId,
          baselineLogs,
          generated.simReferenceTimestampMs
        );

        evalOut = evaluateCanonicalPipeline({
          userId: virtualUserId,
          generationTimestamp: generated.simReferenceTimestampMs,
          quality: telemetryQuality,
          observations,
          dailyLogs: raw14DayLogs,
          tasks: activeTasks,
          goals: mem.goals,
          personalBaseline,
          sleepRecovery,
        });

        const prevBlock =
          mem.stateHistoryBlocks.length > 0
            ? mem.stateHistoryBlocks[mem.stateHistoryBlocks.length - 1]
            : null;
        const topScore = evalOut.lifeState.diagnostics?.candidateScores?.[evalOut.lifeState.state] ?? 0;
        const stepRes = stateHistoryEngine.step(prevBlock, {
          date,
          candidateState: evalOut.lifeState.state,
          candidateScore: topScore,
          confidence: evalOut.lifeState.confidence,
          skipStateHistoryCommit: evalOut.lifeState.skipStateHistoryCommit,
          capacityScore: evalOut.lifeState.mentalState?.energyLevel ?? null,
          strainScore: evalOut.lifeState.mentalState?.stressLevel ?? null,
          sleepRecoveryScore: evalOut.sleepRecovery?.recoveryScore?.value ?? null,
          reason: evalOut.lifeState.explanation,
        });

        if (!evalOut.lifeState.skipStateHistoryCommit) {
          if (stepRes.closedBlock && mem.stateHistoryBlocks.length > 0) {
            mem.stateHistoryBlocks[mem.stateHistoryBlocks.length - 1] = stepRes.closedBlock;
          }
          if (stepRes.activeBlock) {
            if (mem.stateHistoryBlocks.length > 0 && !stepRes.closedBlock) {
              mem.stateHistoryBlocks[mem.stateHistoryBlocks.length - 1] = stepRes.activeBlock;
            } else {
              mem.stateHistoryBlocks.push(stepRes.activeBlock);
            }
          }
        }
        stateHistoryBlocks = [...mem.stateHistoryBlocks];
        eras = lifeEraEngine.segment(stateHistoryBlocks);
      }

      // Build CanonicalDayProjection, detect anomalies, compute hashes
      const draftProj = buildCanonicalProjection({
        day: generated,
        mode,
        kernelVersion,
        generatorVersion,
        evalOut,
        telemetryQuality,
        stateHistoryBlocks,
        eras,
        learnedTaskArchetypes: finalLearnedArchetypes,
        goalKeyLookup,
        anomalies: [],
      });

      const preliminaryDayHash = SnapshotHasher.computeDayHash(draftProj);
      const preliminaryCumHash = SnapshotHasher.computeCumulativeHash(
        checkpoint.cumulativeHash,
        preliminaryDayHash
      );

      const anomalies = detectDayAnomalies({
        day: generated,
        projection: draftProj,
        dayHash: preliminaryDayHash,
        cumulativeHash: preliminaryCumHash,
        outboxStats: outboxStats
          ? { totalFailed: outboxStats.totalFailed, totalDeadLetter: outboxStats.totalDeadLetter }
          : null,
        prevStateHistoryDurationDays: prevStateBlock.durationDays,
        prevStateHistoryState: prevStateBlock.state,
      });

      const finalProj: CanonicalDayProjection = {
        ...draftProj,
        anomalies: anomalies.map((a) => ({
          code: a.code,
          severity: a.severity,
          metric: a.metric,
          message: a.message,
        })),
      };

      const canonicalDayHash = SnapshotHasher.computeDayHash(finalProj);
      const cumulativeHash = SnapshotHasher.computeCumulativeHash(
        checkpoint.cumulativeHash,
        canonicalDayHash
      );

      // Update checkpoint carry-over for Day d+1
      checkpoint.carryoverTasks = generated.nextCarryoverTasks;
      checkpoint.cumulativeHash = cumulativeHash;
      checkpoint.priorDayContext = {
        dayIndex: d,
        rawCapacity: evalOut.capacity.rawCapacity ?? null,
        recoveryScore: evalOut.sleepRecovery?.recoveryScore?.value ?? null,
        demandToCapacityRatio: evalOut.demand.demandToCapacityRatio ?? null,
        cognitiveLoad: evalOut.cognitiveState.cognitiveLoad?.estimate ?? null,
        strain: evalOut.cognitiveState.stress?.estimate ?? null,
        lifeState: evalOut.lifeState.state,
        cumulativeSleepDebtHours: generated.nextSleepDebtHours,
        priorEodSessionOpen: generated.eodSessionClosure.status === "open",
        completedTaskCount: generated.tasks.filter((t) => t.outcome === "completed").length,
        deferredTaskCount: generated.tasks.filter((t) => t.outcome === "deferred").length,
      };

      const durationMs = Date.now() - dayStartMs;

      // Persist SimulationDaySnapshot
      await models.SimulationDaySnapshot.findOneAndUpdate(
        { runUid: runDoc.runUid, dayIndex: d },
        {
          $set: {
            runUid: runDoc.runUid,
            personaUid,
            virtualUserId,
            dayIndex: d,
            date,
            mode,
            inputs: finalProj.generatedInputs,
            calculatedState: finalProj.canonicalOutputs,
            events: generated.timelineEvents,
            canonicalProjection: finalProj,
            canonicalDayHash,
            cumulativeHash,
            anomalies,
            outboxStats,
            durationMs,
          },
        },
        { upsert: true, new: true }
      );

      const isFinalDay = d === durationDays;
      await models.SimulationRun.updateOne(
        { _id: runDoc._id },
        {
          $set: {
            currentDay: d,
            tick: d,
            runHash: cumulativeHash,
            checkpointState: checkpoint,
            ...(isFinalDay ? { status: "COMPLETED", completedAt: new Date() } : {}),
          },
          $inc: { "metrics.advanceCount": 1, "metrics.elapsedTicks": 1 },
        }
      );
    }

    return models.SimulationRun.findById(runDoc._id).lean();
  }

  private static async getPrevStateHistoryInfo(
    mode: SimulationMode,
    models: SimBoundModels,
    virtualUserId: string,
    checkpoint: CheckpointState
  ): Promise<{ state: string | null; durationDays: number }> {
    if (mode === "full_pipeline") {
      const openDoc = await models.StateHistory.findOne({ userId: virtualUserId, endDate: null })
        .sort({ startDate: -1 })
        .lean() as { state?: string; durationDays?: number } | null;
      return { state: openDoc?.state ?? null, durationDays: openDoc?.durationDays ?? 0 };
    }
    const blocks = checkpoint.inMemory?.stateHistoryBlocks ?? [];
    const last = blocks.length > 0 ? blocks[blocks.length - 1] : null;
    return { state: last?.state ?? null, durationDays: last?.durationDays ?? 0 };
  }

  public static async replayRun(
    simConn: mongoose.Connection,
    runIdOrUid: string
  ): Promise<ReplayVerificationResult> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);

    const daysToVerify = Number(runDoc.currentDay ?? 0);
    const storedSnapshots = await models.SimulationDaySnapshot.find({ runUid: runDoc.runUid })
      .sort({ dayIndex: 1 })
      .lean();

    const mode = normalizeMode(runDoc.mode);
    const personaSnapshot = runDoc.personaSnapshot || {};
    const tempRun = await this.createRun(simConn, {
      personaId: String(runDoc.personaId),
      seed: runDoc.seed,
      startDate: runDoc.startDate,
      timezone: runDoc.timezone,
      durationDays: Math.max(1, daysToVerify),
      mode,
      disruptionProfile: runDoc.disruptionProfile ?? null,
      kernelVersion: runDoc.kernelVersion,
      generatorVersion: runDoc.generatorVersion,
    });

    try {
      // Ensure identical personaSnapshot if run's persona was edited since creation
      await models.SimulationRun.updateOne(
        { runUid: tempRun.runUid },
        { $set: { personaSnapshot, runConfigHash: runDoc.runConfigHash } }
      );
      const completedReplay = await this.startRun(simConn, tempRun.runUid);
      const replayedSnapshots = await models.SimulationDaySnapshot.find({ runUid: tempRun.runUid })
        .sort({ dayIndex: 1 })
        .lean();

      for (let i = 0; i < storedSnapshots.length; i++) {
        const stored = storedSnapshots[i] as any;
        const replayed = replayedSnapshots[i] as any;
        if (!replayed || stored.canonicalDayHash !== replayed.canonicalDayHash) {
          const diffPaths = SnapshotHasher.diffCanonicalProjections(
            stored.canonicalProjection,
            replayed?.canonicalProjection
          );
          return {
            verified: false,
            runUid: runDoc.runUid,
            mode,
            daysVerified: i,
            storedRunHash: runDoc.runHash ?? null,
            replayedRunHash: completedReplay.runHash ?? null,
            firstDivergentDay: stored.dayIndex,
            date: stored.date,
            storedDayHash: stored.canonicalDayHash,
            replayedDayHash: replayed?.canonicalDayHash ?? null,
            diffPaths,
          };
        }
      }

      if (runDoc.runHash !== completedReplay.runHash) {
        return {
          verified: false,
          runUid: runDoc.runUid,
          mode,
          daysVerified: storedSnapshots.length,
          storedRunHash: runDoc.runHash ?? null,
          replayedRunHash: completedReplay.runHash ?? null,
          firstDivergentDay: storedSnapshots.length || 1,
          date: (storedSnapshots[storedSnapshots.length - 1] as any)?.date ?? null,
          storedDayHash: null,
          replayedDayHash: null,
          diffPaths: [
            { path: "runHash", expected: runDoc.runHash, actual: completedReplay.runHash },
          ],
        };
      }

      return {
        verified: true,
        runUid: runDoc.runUid,
        mode,
        daysVerified: storedSnapshots.length,
        storedRunHash: runDoc.runHash ?? null,
        replayedRunHash: completedReplay.runHash ?? null,
        firstDivergentDay: null,
        date: null,
        storedDayHash: null,
        replayedDayHash: null,
        diffPaths: [],
      };
    } finally {
      await cleanupSimulationRun(simConn, {
        runUid: tempRun.runUid,
        virtualUserId: tempRun.virtualUserId,
        mode: "delete",
      });
    }
  }

  public static async getDaySnapshot(
    simConn: mongoose.Connection,
    runIdOrUid: string,
    dayIndex: number
  ): Promise<any | null> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) return null;
    return models.SimulationDaySnapshot.findOne({
      runUid: runDoc.runUid,
      dayIndex,
    }).lean();
  }

  public static async compareDays(
    simConn: mongoose.Connection,
    runIdOrUid: string,
    fromDay: number,
    toDay: number
  ): Promise<any> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const runDoc = await findRunDoc(models, runIdOrUid);
    if (!runDoc) throw new Error(`Simulation run not found: ${runIdOrUid}`);

    const [snapA, snapB] = await Promise.all([
      models.SimulationDaySnapshot.findOne({ runUid: runDoc.runUid, dayIndex: fromDay }).lean(),
      models.SimulationDaySnapshot.findOne({ runUid: runDoc.runUid, dayIndex: toDay }).lean(),
    ]);
    if (!snapA || !snapB) {
      throw new Error(`Snapshot missing for comparison (fromDay=${fromDay}, toDay=${toDay})`);
    }

    const outA = (snapA as any).calculatedState;
    const outB = (snapB as any).calculatedState;
    const delta = (a: number | null | undefined, b: number | null | undefined) =>
      typeof a === "number" && typeof b === "number" ? Number((b - a).toFixed(6)) : null;

    return {
      runUid: runDoc.runUid,
      fromDay,
      toDay,
      fromDate: (snapA as any).date,
      toDate: (snapB as any).date,
      numericDeltas: {
        rawCapacity: delta(outA?.capacity?.rawCapacity, outB?.capacity?.rawCapacity),
        demandScore: delta(outA?.demand?.demandScore, outB?.demand?.demandScore),
        sleepRecoveryScore: delta(outA?.sleepRecovery?.recoveryScore, outB?.sleepRecovery?.recoveryScore),
        cognitiveLoad: delta(outA?.cognitiveState?.cognitiveLoad, outB?.cognitiveState?.cognitiveLoad),
        strain: delta(outA?.cognitiveState?.strain, outB?.cognitiveState?.strain),
        normalizedGlobalPressure: delta(
          outA?.goalPressure?.normalizedGlobalPressure,
          outB?.goalPressure?.normalizedGlobalPressure
        ),
        telemetryQuality: delta(
          outA?.telemetryQuality?.overallConfidence,
          outB?.telemetryQuality?.overallConfidence
        ),
      },
      categoricalTransitions: {
        lifeState: { from: outA?.lifeState?.state, to: outB?.lifeState?.state },
        stateHistory: {
          from: outA?.stateHistory?.activeBlockState,
          to: outB?.stateHistory?.activeBlockState,
        },
        lifeEra: {
          from: outA?.lifeEra?.activeEraDominantState,
          to: outB?.lifeEra?.activeEraDominantState,
        },
      },
      fromSnapshot: snapA,
      toSnapshot: snapB,
    };
  }

  public static async compareRuns(
    simConn: mongoose.Connection,
    runAId: string,
    runBId: string
  ): Promise<CrossModeParityResult & { runA: any; runB: any }> {
    assertSafeSimWriteContext(simConn);
    const models = bindSimModels(simConn);
    const [runA, runB] = await Promise.all([findRunDoc(models, runAId), findRunDoc(models, runBId)]);
    if (!runA || !runB) {
      throw new Error(`One or both simulation runs not found (${runAId}, ${runBId})`);
    }

    const [snapsA, snapsB] = await Promise.all([
      models.SimulationDaySnapshot.find({ runUid: runA.runUid }).sort({ dayIndex: 1 }).lean(),
      models.SimulationDaySnapshot.find({ runUid: runB.runUid }).sort({ dayIndex: 1 }).lean(),
    ]);

    const daysCompared = Math.min(snapsA.length, snapsB.length);
    const isCrossMode = normalizeMode(runA.mode) !== normalizeMode(runB.mode);
    const categoricalMismatches: CrossModeParityResult["categoricalMismatches"] = [];
    const toleranceViolations: CrossModeParityResult["toleranceViolations"] = [];
    const maxNumericDeltas: Record<string, number> = {};
    const infrastructureDiffs: CrossModeParityResult["infrastructureDiffs"] = [];

    const checkNum = (dayIndex: number, field: string, a: unknown, b: unknown, tol: number) => {
      if (a === null && b === null) return;
      if (typeof a !== "number" || typeof b !== "number") {
        toleranceViolations.push({ dayIndex, field, delta: Infinity, tolerance: tol, runA: a, runB: b });
        return;
      }
      const delta = Math.abs(a - b);
      maxNumericDeltas[field] = Math.max(maxNumericDeltas[field] ?? 0, Number(delta.toFixed(8)));
      if (delta > tol) {
        toleranceViolations.push({ dayIndex, field, delta, tolerance: tol, runA: a, runB: b });
      }
    };

    const checkCat = (dayIndex: number, field: string, a: unknown, b: unknown) => {
      if (a !== b) {
        categoricalMismatches.push({ dayIndex, field, runA: a, runB: b });
      }
    };

    for (let i = 0; i < daysCompared; i++) {
      const sA = snapsA[i] as any;
      const sB = snapsB[i] as any;
      const dIdx = sA.dayIndex;
      const outA = sA.calculatedState;
      const outB = sB.calculatedState;
      const inA = sA.inputs;
      const inB = sB.inputs;

      checkCat(dIdx, "lifeState.state", outA?.lifeState?.state, outB?.lifeState?.state);
      checkCat(dIdx, "stateHistory.activeBlockState", outA?.stateHistory?.activeBlockState, outB?.stateHistory?.activeBlockState);
      checkCat(dIdx, "lifeEra.activeEraDominantState", outA?.lifeEra?.activeEraDominantState, outB?.lifeEra?.activeEraDominantState);

      const slotsA = inA?.scheduledEnergyCheckins ?? [];
      const slotsB = inB?.scheduledEnergyCheckins ?? [];
      checkCat(dIdx, "scheduledEnergyCheckins.length", slotsA.length, slotsB.length);
      for (let k = 0; k < Math.min(slotsA.length, slotsB.length); k++) {
        checkCat(dIdx, `scheduledEnergyCheckins[${k}].status`, slotsA[k].status, slotsB[k].status);
      }

      const tasksA = inA?.tasks ?? [];
      const tasksB = inB?.tasks ?? [];
      checkCat(dIdx, "tasks.length", tasksA.length, tasksB.length);
      for (let k = 0; k < Math.min(tasksA.length, tasksB.length); k++) {
        checkCat(dIdx, `tasks[${k}].energyCostSource`, tasksA[k].energyCostSource, tasksB[k].energyCostSource);
        checkCat(dIdx, `tasks[${k}].assignedEnergyCost`, tasksA[k].assignedEnergyCost, tasksB[k].assignedEnergyCost);
      }

      // Section D.2 tolerances: <= 1e-4 normalized [0,1], <= 1e-3 points/hours
      checkNum(dIdx, "capacity.rawCapacity", outA?.capacity?.rawCapacity, outB?.capacity?.rawCapacity, 1e-4);
      checkNum(dIdx, "demand.demandScore", outA?.demand?.demandScore, outB?.demand?.demandScore, 1e-4);
      checkNum(dIdx, "sleepRecovery.recoveryScore", outA?.sleepRecovery?.recoveryScore, outB?.sleepRecovery?.recoveryScore, 1e-4);
      checkNum(
        dIdx,
        "goalPressure.normalizedGlobalPressure",
        outA?.goalPressure?.normalizedGlobalPressure,
        outB?.goalPressure?.normalizedGlobalPressure,
        1e-4
      );
      checkNum(dIdx, "cognitiveState.cognitiveLoad", outA?.cognitiveState?.cognitiveLoad, outB?.cognitiveState?.cognitiveLoad, 1e-4);
      checkNum(dIdx, "cognitiveState.strain", outA?.cognitiveState?.strain, outB?.cognitiveState?.strain, 1e-4);
      checkNum(dIdx, "cognitiveState.focusReadiness", outA?.cognitiveState?.focusReadiness, outB?.cognitiveState?.focusReadiness, 1e-4);
      checkNum(dIdx, "cognitiveState.mentalClarity", outA?.cognitiveState?.mentalClarity, outB?.cognitiveState?.mentalClarity, 1e-4);

      checkNum(dIdx, "capacity.effortBudgetPts", outA?.capacity?.effortBudgetPts, outB?.capacity?.effortBudgetPts, 1e-3);
      checkNum(dIdx, "demand.immediateEffortPts", outA?.demand?.immediateEffortPts, outB?.demand?.immediateEffortPts, 1e-3);
      checkNum(
        dIdx,
        "personalBaseline.sleepHours.blendedBaseline",
        outA?.personalBaseline?.sleepHours?.blendedBaseline,
        outB?.personalBaseline?.sleepHours?.blendedBaseline,
        1e-3
      );

      if (sA.outboxStats || sB.outboxStats) {
        infrastructureDiffs.push({
          dayIndex: dIdx,
          runAOutbox: sA.outboxStats ?? null,
          runBOutbox: sB.outboxStats ?? null,
        });
      }
    }

    return {
      isCrossMode,
      passed: categoricalMismatches.length === 0 && toleranceViolations.length === 0 && daysCompared > 0,
      daysCompared,
      categoricalMismatches,
      toleranceViolations,
      maxNumericDeltas,
      infrastructureDiffs,
      runA: { runUid: runA.runUid, mode: runA.mode, currentDay: runA.currentDay, runHash: runA.runHash },
      runB: { runUid: runB.runUid, mode: runB.mode, currentDay: runB.currentDay, runHash: runB.runHash },
    };
  }
}
