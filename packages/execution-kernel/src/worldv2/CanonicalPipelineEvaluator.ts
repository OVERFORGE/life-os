/**
 * CanonicalPipelineEvaluator.ts
 * Single Authoritative Wave 0-4 Canonical Kernel V1.1 Evaluator.
 * Used identically by WorldModelV2 (live WorldService / DashboardService / InsightService)
 * and the Longitudinal Simulation Runner.
 */

import { ExecutionGraphSnapshot } from "../kernel/ExecutionGraph";
import { Observation } from "../telemetry/Observation";
import { TelemetryQuality } from "../telemetry/TelemetryQuality";
import { getLatestObservation } from "../telemetry/ObservationMapper";
import { DailyLogData } from "../repositories/DailyLogRepository";
import { TaskData } from "../repositories/TaskRepository";
import { GoalData } from "../repositories/GoalRepository";
import { UserBehavioralProfile } from "../learning/BehaviorProfile";
import { LearningSignal } from "../learning/LearningSignal";
import { IncidentRecord } from "../incidents/IncidentContracts";
import { PersonalMemoryRecord } from "../memory/PersonalMemoryContracts";
import { ContextModeRecord } from "../context/ContextModeContracts";
import {
  CanonicalGoalPressure,
  CapacitySnapshot,
  DemandSnapshot,
  GlobalGoalPressureResult,
  PersonalBaselineSnapshot,
  SignalValue,
  SleepRecoverySnapshot,
  coerceCanonicalTaskEnergyScale,
  computeTaskEffortPoints,
} from "../pipeline/CanonicalPipelineContracts";
import { capacityEstimator } from "./CapacityEstimator";
import { demandAggregator, DemandTaskItem } from "./DemandAggregator";
import { GoalIntelligenceEngine } from "./GoalIntelligenceEngine";
import { GoalPressureEngineV2, GoalPressureResult } from "./GoalPressureEngineV2";
import { habitGoalPressureEngine } from "./HabitGoalPressureEngine";
import { unifiedGlobalGoalPressureEngine } from "./UnifiedGlobalGoalPressureEngine";
import { CognitiveStateEngine } from "./CognitiveStateEngine";
import { CognitiveStateEstimate } from "./contracts/CognitiveStateContracts";
import { LifeStateEngine, LifeStateResult } from "./LifeStateEngine";
import { WorldTrendEngine, WorldTrend } from "./WorldTrendEngine";
import { WorldPredictionEngineV2, WorldPrediction } from "./WorldPredictionEngineV2";
import { trajectoryForecaster, TrajectoryForecast } from "./TrajectoryForecaster";
import { ExecutionGraphSummary } from "./WorldSnapshotV2";

export interface CanonicalEvaluatorInput {
  userId?: string;
  generationTimestamp?: number;
  quality?: TelemetryQuality;
  observations?: Observation[];
  dailyLogs?: DailyLogData[];
  tasks?: TaskData[] | any[];
  goals?: GoalData[] | any[];
  personalBaseline?: PersonalBaselineSnapshot | null;
  sleepRecovery?: SleepRecoverySnapshot | null;
  capacity?: CapacitySnapshot | null;
  demand?: DemandSnapshot | null;
  graphSnapshot?: ExecutionGraphSnapshot | null;
  stabilityScore?: number | null;
  profile?: UserBehavioralProfile | null;
  learningSignals?: LearningSignal[];
  activeIncidents?: IncidentRecord[];
  historicalMemories?: PersonalMemoryRecord[];
  contextMode?: ContextModeRecord | null;
}

export interface CanonicalEvaluatorOutput {
  generationTimestamp: number;
  personalBaseline: PersonalBaselineSnapshot | null;
  sleepRecovery: SleepRecoverySnapshot | null;
  capacity: CapacitySnapshot;
  demand: DemandSnapshot;
  goalPressure: GoalPressureResult[];
  canonicalGoalPressures: CanonicalGoalPressure[];
  globalGoalPressure: GlobalGoalPressureResult;
  cognitiveState: CognitiveStateEstimate;
  lifeState: LifeStateResult;
  trends: WorldTrend[];
  predictions: WorldPrediction[];
  trajectoryForecast: TrajectoryForecast;
  graphSummary: ExecutionGraphSummary;
}

function obsToSig(obs: Observation | undefined): SignalValue | null {
  return obs
    ? {
        value: obs.normalizedValue,
        status: "OBSERVED",
        provenance: "DIRECT_USER",
        confidence: obs.confidence,
        observedAtMs: obs.timestamp,
      }
    : null;
}

export function evaluateCanonicalPipeline(input: CanonicalEvaluatorInput): CanonicalEvaluatorOutput {
  const {
    userId = "default",
    generationTimestamp = Date.now(),
    quality = {
      coverage: 1.0,
      completeness: 0.9,
      freshnessDays: 0,
      consistencyScore: 1.0,
      overallConfidence: 0.95,
      defects: { missingLogsCount: 0, hasSkippedDays: false, isStale: false, isSparse: false },
    },
    observations = [],
    dailyLogs = [],
    tasks = [],
    goals = [],
    personalBaseline = null,
    sleepRecovery = null,
    graphSnapshot = null,
    stabilityScore = 100,
    profile = null,
    learningSignals = [],
    contextMode,
  } = input;

  const dateIso = new Date(generationTimestamp).toISOString().slice(0, 10);

  // Wave 0 & 1: Canonical Capacity & Demand
  const latestEnergyObs =
    getLatestObservation(observations, "CheckinEnergy") ||
    getLatestObservation(observations, "MorningEnergy");
  const energySignal: SignalValue | null =
    obsToSig(latestEnergyObs) ??
    (() => {
      const deficit = getLatestObservation(observations, "EnergyDeficit");
      return deficit
        ? {
            value: Math.max(0, Math.min(1, 1 - deficit.normalizedValue)),
            status: "OBSERVED",
            provenance: "DIRECT_USER",
            confidence: deficit.confidence,
            observedAtMs: deficit.timestamp,
          }
        : null;
    })();

  const strainSignal = obsToSig(getLatestObservation(observations, "HighPhysiologicalStress"));

  const completedTasksToday: Array<{ effortPoints: number; completedAtMs: number }> = [];
  for (const t of tasks as any[]) {
    if (t?.status === "completed") {
      const compDate = t.completedAt
        ? new Date(t.completedAt).toISOString().slice(0, 10)
        : t.dueDate
          ? String(t.dueDate).slice(0, 10)
          : null;
      if (compDate === dateIso) {
        const energyScale = coerceCanonicalTaskEnergyScale(
          t.metadata?.actualEnergyCost ?? t.metadata?.energyCost ?? t.energyCost
        );
        const dur = t.metadata?.actualDurationMinutes ?? t.metadata?.estimatedDuration ?? t.estimatedDuration;
        const pts = computeTaskEffortPoints(energyScale ?? 3, dur);
        const completedAtMs = t.completedAt ? new Date(t.completedAt).getTime() : generationTimestamp;
        completedTasksToday.push({ effortPoints: pts, completedAtMs });
      }
    }
  }

  const capacity: CapacitySnapshot =
    input.capacity ??
    capacityEstimator.compute({
      referenceTimestampMs: generationTimestamp,
      latestEnergySignal: energySignal,
      latestStrainSignal: strainSignal,
      sleepRecovery,
      personalBaseline,
      completedTasksToday,
    });

  // Build DemandTaskItem[] from real tasks, falling back to graphSnapshot nodes if tasks omitted
  const demandTasks: DemandTaskItem[] = [];
  if (Array.isArray(tasks) && tasks.length > 0) {
    for (const t of tasks as any[]) {
      const id = String(t?._id ?? t?.id ?? "");
      if (!id) continue;
      demandTasks.push({
        id,
        status: t.status,
        dueDate: t.dueDate ?? null,
        energyCost: t.metadata?.energyCost ?? t.energyCost ?? null,
        estimatedDuration: t.metadata?.estimatedDuration ?? t.estimatedDuration ?? null,
      });
    }
  } else if (graphSnapshot) {
    const graphNodes = [
      ...(graphSnapshot.readyNodes || []),
      ...(graphSnapshot.blockedNodes || []).map((b) => b.node),
    ];
    for (const node of graphNodes) {
      if (node.entityType === "task") {
        demandTasks.push({
          id: node.id,
          status: node.status || "pending",
          dueDate: node.metadata?.dueDate ?? null,
          energyCost: node.metadata?.energyCost ?? null,
          estimatedDuration: node.metadata?.estimatedDuration ?? null,
        });
      }
    }
  }

  const demand: DemandSnapshot =
    input.demand ?? demandAggregator.compute(demandTasks, capacity, dateIso);

  // Wave 2: Finite Deliverable Goals + Habitual Cadence Goals -> Unified Global Goal Pressure
  const goalIntelligence = GoalIntelligenceEngine.getInstance().evaluateGoals({
    graphSnapshot,
    goals,
    capacity,
    activeIncidents: input.activeIncidents,
    historicalMemories: input.historicalMemories,
    contextMode,
    referenceTimestampMs: generationTimestamp,
  });
  const baseGoalPressures: GoalPressureResult[] =
    goalIntelligence.length > 0
      ? goalIntelligence
      : GoalPressureEngineV2.getInstance().calculatePressure(graphSnapshot, generationTimestamp);

  const goalMetaMap = new Map<string, any>();
  for (const g of goals as any[]) {
    const gid = String(g?._id ?? g?.goalId ?? g?.id ?? "");
    if (gid) goalMetaMap.set(gid, g);
  }

  const canonicalGoalPressures: CanonicalGoalPressure[] = [];
  const seenGoalIds = new Set<string>();

  for (const gp of baseGoalPressures as any[]) {
    const meta = goalMetaMap.get(gp.goalId);
    const nature = meta?.nature === "habitual_cadence" ? "habitual_cadence" : "finite_deliverable";
    if (nature === "habitual_cadence" && meta) continue; // evaluated via HabitGoalPressureEngine below

    seenGoalIds.add(gp.goalId);
    const prio =
      meta?.priority === "critical" || meta?.priority === "high" || meta?.priority === "low"
        ? meta.priority
        : "medium";
    const remainingEffortPoints =
      graphSnapshot
        ? [...graphSnapshot.readyNodes, ...graphSnapshot.blockedNodes.map((b) => b.node)]
            .filter((n) => n.metadata?.goalId === gp.goalId)
            .reduce((acc, n) => acc + Math.max(0.5, Number(n.metadata?.estimatedDuration || 30) / 60), 0)
        : 0;
    canonicalGoalPressures.push({
      goalId: gp.goalId,
      goalTitle: gp.goalTitle,
      nature,
      priority: prio,
      eligibility: meta?.status === "paused" ? "PAUSED" : "ACTIVE",
      pressureScore: gp.pressureScore,
      normalizedPressure: Number((gp.pressureScore / 100).toFixed(4)),
      status: gp.status || "aligned",
      trend: gp.trend,
      remainingEffortPoints: Number(remainingEffortPoints.toFixed(2)),
      progressPercent: meta?.deliverableProgressPercent ?? 0,
      confidence: 0.75,
      axes: {
        urgencyOrCadence: gp.axes?.urgency ?? 0,
        frictionOrSignalStrain: gp.axes?.friction ?? 0,
        capacityMismatch: 1 - (gp.axes?.capacityMatch ?? 0.5),
        demandLoad: demand.demandScore,
        strategicConflict: 0,
        momentum: gp.axes?.momentum ?? 0.5,
      },
      factors: gp.factors || [],
      adaptations: gp.adaptations || [],
      explanation: gp.explanation || "",
    });
  }

  for (const g of goals as any[]) {
    const gid = String(g?._id ?? g?.goalId ?? g?.id ?? "");
    if (!gid || seenGoalIds.has(gid)) continue;
    if (g?.nature === "habitual_cadence") {
      const habitPressure = habitGoalPressureEngine.evaluate(
        {
          goalId: gid,
          title: g.title || "Habit Goal",
          status: g.status,
          priority: g.priority,
          linkedHabitKey: g.linkedHabitKey || g.signals?.[0]?.key?.split(".")?.pop() || undefined,
          linkedSignalKeys: Array.isArray(g.signals)
            ? g.signals.map((s: any) => s?.key).filter(Boolean)
            : undefined,
          signals: Array.isArray(g.signals) ? g.signals : undefined,
          cadence: g.cadence,
        },
        dailyLogs,
        capacity,
        generationTimestamp
      );
      canonicalGoalPressures.push(habitPressure);
      seenGoalIds.add(gid);
    }
  }

  const combinedGoalPressureResults: GoalPressureResult[] = [
    ...baseGoalPressures.filter((gp) => goalMetaMap.get(gp.goalId)?.nature !== "habitual_cadence"),
    ...canonicalGoalPressures
      .filter((cp) => cp.nature === "habitual_cadence")
      .map((cp) => ({
        goalId: cp.goalId,
        goalTitle: cp.goalTitle,
        pressureScore: cp.pressureScore,
        trend: cp.trend,
        factors: cp.factors,
        explanation: cp.explanation,
      })),
  ];

  const globalGoalPressure: GlobalGoalPressureResult = unifiedGlobalGoalPressureEngine.compute(
    canonicalGoalPressures,
    demand
  );

  const cognitiveState = CognitiveStateEngine.getInstance().evaluate({
    userId,
    observations,
    currentTime: generationTimestamp,
    capacity,
    demand,
    globalPressure: globalGoalPressure,
    sleepRecovery,
  });

  // Wave 3: Canonical LifeStateEngine
  const lifeState = LifeStateEngine.getInstance().evaluate({
    graphSnapshot,
    profile,
    learningSignals,
    observations,
    telemetryQuality: quality,
    stabilityScore: stabilityScore ?? 100,
    contextMode,
    capacity,
    demand,
    sleepRecovery,
    globalGoalPressure,
    cognitiveState,
  });

  // Wave 4: Trends, Predictions & Trajectory
  const trends = WorldTrendEngine.getInstance().detectTrends({ profile, graphSnapshot });
  const predictions = WorldPredictionEngineV2.getInstance().generatePredictions({
    lifeState,
    goalPressures: combinedGoalPressureResults,
    profile,
    trends,
    generationTimestamp,
  });
  const trajectoryForecast = trajectoryForecaster.forecast({
    capacity,
    demand,
    sleepRecovery,
    baseline: personalBaseline,
    globalPressure: globalGoalPressure,
  });

  const graphSummary: ExecutionGraphSummary = {
    nodeCount: graphSnapshot?.nodeCount || 0,
    edgeCount: graphSnapshot?.edgeCount || 0,
    readyCount: graphSnapshot?.readyNodes.length || 0,
    blockedCount: graphSnapshot?.blockedNodes.length || 0,
    criticalPathLength: graphSnapshot?.criticalPath.length || 0,
    stabilityScore: stabilityScore ?? 100,
  };

  return {
    generationTimestamp,
    personalBaseline,
    sleepRecovery,
    capacity,
    demand,
    goalPressure: combinedGoalPressureResults,
    canonicalGoalPressures,
    globalGoalPressure,
    cognitiveState,
    lifeState,
    trends,
    predictions,
    trajectoryForecast,
    graphSummary,
  };
}
