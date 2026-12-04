import { DailyLogRepository, DailyLogData } from "../repositories/DailyLogRepository";
import { TaskRepository, TaskData } from "../repositories/TaskRepository";
import { GoalRepository, GoalData } from "../repositories/GoalRepository";
import { EraRepository, EraData } from "../repositories/EraRepository";
import { getSubsystemWindowDays } from "./TelemetryWindowRegistry";
import {
  calculateCanonicalTelemetryQuality,
  calculateTelemetryQuality,
  TelemetryQuality,
} from "./TelemetryQuality";
import { ObservationMapper } from "./ObservationMapper";
import { Observation } from "./Observation";
import { ObservationPipeline } from "./pipeline/ObservationPipeline";
import {
  PersonalBaselineSnapshot,
  SleepRecoverySnapshot,
  TelemetryQualityReport,
  normalizeRatingSignal,
  validateSleepDurationHours,
} from "../pipeline/CanonicalPipelineContracts";
import { BaselineSeriesInput, personalBaselineEngine } from "../worldv2/PersonalBaselineEngine";
import { computeSleepMidpointMinutes, NightSleepRecord, sleepRecoveryEngine } from "../worldv2/SleepRecoveryEngine";

export interface ReplayMetadata {
  replayId: string;
  isReplay: boolean;
  fixtureVersion: string;
}

export interface TelemetryPayload {
  schemaVersion: 1;
  telemetryVersion: "1.0.0";
  extractionVersion: "1.0.0";
  userId: string;
  generationTimestamp: number;
  telemetryWindow: number;
  observations: Observation[];
  raw14DayLogs: DailyLogData[];
  activeTasks: TaskData[];
  activeGoals: GoalData[];
  activeEra: EraData | null;
  telemetryQuality: TelemetryQuality;
  canonicalQuality?: TelemetryQualityReport;
  personalBaseline?: PersonalBaselineSnapshot;
  sleepRecovery?: SleepRecoverySnapshot;
  replayMetadata: ReplayMetadata;
}

function inferScale(log: DailyLogData): 5 | 10 {
  if (log.mental?.scaleVersion === 10) return 10;
  const vals = [log.mental?.mood, log.mental?.energy, log.mental?.stress].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );
  if (vals.some((v) => v > 5)) return 10;
  if (log.mental?.scaleVersion === 5) return 5;
  return 5;
}

function computeFieldCompleteness(logs: DailyLogData[]): number {
  if (logs.length === 0) return 0;
  let presentCount = 0;
  const totalSlots = logs.length * 4;
  for (const log of logs) {
    if (typeof log.mental?.energy === "number") presentCount++;
    if (typeof log.mental?.stress === "number") presentCount++;
    if (typeof log.mental?.mood === "number") presentCount++;
    if (typeof log.sleep?.hours === "number") presentCount++;
  }
  return totalSlots > 0 ? presentCount / totalSlots : 0;
}

function buildBaselineAndSleep(
  userId: string,
  logs: DailyLogData[],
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
    const scale = inferScale(log);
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

    const energySig = normalizeRatingSignal(log.mental?.energy, scale, "DIRECT_USER", ts);
    if (energySig.value !== null && energySig.status === "OBSERVED") {
      series.energy!.push({ value: energySig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }

    const strainSig = normalizeRatingSignal(log.mental?.stress, scale, "DIRECT_USER", ts);
    if (strainSig.value !== null && strainSig.status === "OBSERVED") {
      series.strain!.push({ value: strainSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
    }

    const moodSig = normalizeRatingSignal(log.mental?.mood, scale, "DIRECT_USER", ts);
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

export interface TelemetryIngestionServiceDependencies {
  dailyLogRepo?: DailyLogRepository;
  taskRepo?: TaskRepository;
  goalRepo?: GoalRepository;
  eraRepo?: EraRepository;
  observationPipeline?: ObservationPipeline;
}

export class TelemetryIngestionService {
  private static instance: TelemetryIngestionService;
  private dailyLogRepo?: DailyLogRepository;
  private taskRepo?: TaskRepository;
  private goalRepo?: GoalRepository;
  private eraRepo?: EraRepository;
  private observationPipeline?: ObservationPipeline;

  constructor(deps?: TelemetryIngestionServiceDependencies) {
    this.dailyLogRepo = deps?.dailyLogRepo;
    this.taskRepo = deps?.taskRepo;
    this.goalRepo = deps?.goalRepo;
    this.eraRepo = deps?.eraRepo;
    this.observationPipeline = deps?.observationPipeline;
  }

  static getInstance(): TelemetryIngestionService {
    if (!TelemetryIngestionService.instance) {
      TelemetryIngestionService.instance = new TelemetryIngestionService();
    }
    return TelemetryIngestionService.instance;
  }

  async ingestTelemetry(userId: string, targetTimestamp?: number): Promise<TelemetryPayload> {
    const windowDays = getSubsystemWindowDays("LifeStateEngine"); // 14 Days
    const initialNow = targetTimestamp ?? Date.now();
    const windowStartMs = initialNow - windowDays * 24 * 60 * 60 * 1000;

    const dailyLogRepo = this.dailyLogRepo || DailyLogRepository.getInstance();
    const taskRepo = this.taskRepo || TaskRepository.getInstance();
    const goalRepo = this.goalRepo || GoalRepository.getInstance();
    const eraRepo = this.eraRepo || EraRepository.getInstance();
    const observationPipeline = this.observationPipeline || ObservationPipeline.getInstance();

    const [raw14DayLogs, baselineLogs, activeTasks, activeGoals, activeEra, passiveObservations] =
      await Promise.all([
        dailyLogRepo.findLogsForWindow(userId, windowDays, targetTimestamp),
        dailyLogRepo.findLogsForBaseline(userId, 120, targetTimestamp),
        taskRepo.findAllActiveTasks(userId),
        goalRepo.findAllActiveGoals(userId),
        eraRepo.findActiveEra(userId),
        observationPipeline.getObservationsForWindow(userId, windowStartMs, initialNow),
      ]);

    const logDates = raw14DayLogs.filter((l) => Boolean(l.date)).map((l) => new Date(l.date));
    const generationTimestamp = targetTimestamp ?? initialNow;

    const completeness = computeFieldCompleteness(raw14DayLogs);
    const telemetryQuality = calculateTelemetryQuality(logDates, windowDays, completeness, generationTimestamp);
    const canonicalQuality = calculateCanonicalTelemetryQuality({
      logDates,
      fieldCompletenessRatio: completeness,
      referenceTimestamp: generationTimestamp,
      requiredWindowDays: windowDays,
    });

    const manualObservations = ObservationMapper.toObservations({
      userId,
      generationTimestamp,
      dailyLogs: raw14DayLogs,
      tasks: activeTasks,
      goals: activeGoals,
      activeEra,
    });

    const obsMap = new Map<string, Observation>();
    for (const pObs of passiveObservations) {
      obsMap.set(pObs.id, pObs);
    }
    for (const mObs of manualObservations) {
      obsMap.set(mObs.id, mObs);
    }
    const observations = Array.from(obsMap.values()).sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.id.localeCompare(b.id);
    });

    const logsForBaseline = baselineLogs.length >= raw14DayLogs.length ? baselineLogs : raw14DayLogs;
    const { personalBaseline, sleepRecovery } = buildBaselineAndSleep(
      userId,
      logsForBaseline,
      generationTimestamp
    );

    return Object.freeze({
      schemaVersion: 1,
      telemetryVersion: "1.0.0",
      extractionVersion: "1.0.0",
      userId,
      generationTimestamp,
      telemetryWindow: windowDays,
      observations,
      raw14DayLogs,
      activeTasks,
      activeGoals,
      activeEra,
      telemetryQuality,
      canonicalQuality,
      personalBaseline,
      sleepRecovery,
      replayMetadata: Object.freeze({
        replayId: `replay-${userId}-${generationTimestamp}`,
        isReplay: false,
        fixtureVersion: "live-db",
      }),
    });
  }

  static hydrateForReplay(input: {
    userId: string;
    dailyLogs: DailyLogData[];
    tasks: TaskData[];
    goals: GoalData[];
    activeEra?: EraData | null;
    generationTimestamp?: number;
  }): TelemetryPayload {
    const windowDays = 14;
    const generationTimestamp = input.generationTimestamp || 1785096398950;

    const logDates = input.dailyLogs.filter((l) => Boolean(l.date)).map((l) => new Date(l.date));
    const completeness = computeFieldCompleteness(input.dailyLogs);
    const telemetryQuality = calculateTelemetryQuality(logDates, windowDays, completeness, generationTimestamp);
    const canonicalQuality = calculateCanonicalTelemetryQuality({
      logDates,
      fieldCompletenessRatio: completeness,
      referenceTimestamp: generationTimestamp,
      requiredWindowDays: windowDays,
    });

    const observations = ObservationMapper.toObservations({
      userId: input.userId,
      generationTimestamp,
      dailyLogs: input.dailyLogs,
      tasks: input.tasks,
      goals: input.goals,
      activeEra: input.activeEra,
    });

    const { personalBaseline, sleepRecovery } = buildBaselineAndSleep(
      input.userId,
      input.dailyLogs,
      generationTimestamp
    );

    return Object.freeze({
      schemaVersion: 1,
      telemetryVersion: "1.0.0",
      extractionVersion: "1.0.0",
      userId: input.userId,
      generationTimestamp,
      telemetryWindow: windowDays,
      observations,
      raw14DayLogs: input.dailyLogs,
      activeTasks: input.tasks,
      activeGoals: input.goals,
      activeEra: input.activeEra || null,
      telemetryQuality,
      canonicalQuality,
      personalBaseline,
      sleepRecovery,
      replayMetadata: Object.freeze({
        replayId: `golden-replay-${input.userId}`,
        isReplay: true,
        fixtureVersion: "golden-v1",
      }),
    });
  }
}
