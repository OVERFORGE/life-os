import { WorldSnapshotV2, ExecutionGraphSummary } from "./WorldSnapshotV2";
import { LifeStateEngine } from "./LifeStateEngine";
import { GoalPressureEngineV2, GoalPressureResult } from "./GoalPressureEngineV2";
import { GoalIntelligenceEngine } from "./GoalIntelligenceEngine";
import { ProjectStateEngine } from "./ProjectStateEngine";
import { RelationshipContextEngine } from "./RelationshipContextEngine";
import { WorldTrendEngine, WorldTrend } from "./WorldTrendEngine";
import { WorldPredictionEngineV2, WorldPrediction } from "./WorldPredictionEngineV2";
import { capacityEstimator } from "./CapacityEstimator";
import { demandAggregator } from "./DemandAggregator";
import { CognitiveStateEngine } from "./CognitiveStateEngine";
import { unifiedGlobalGoalPressureEngine } from "./UnifiedGlobalGoalPressureEngine";
import { getLatestObservation } from "../telemetry/ObservationMapper";
import {
  CapacitySnapshot,
  DemandSnapshot,
  GlobalGoalPressureResult,
  PersonalBaselineSnapshot,
  SleepRecoverySnapshot,
  SignalValue,
} from "../pipeline/CanonicalPipelineContracts";
import { ExecutionGraphSnapshot } from "../kernel/ExecutionGraph";
import { RepairDiagnostics } from "../kernel/AdaptiveRepairEngine";
import { UserBehavioralProfile } from "../learning/BehaviorProfile";
import { LearningSignal } from "../learning/LearningSignal";
import { Observation } from "../telemetry/Observation";
import { TelemetryQuality } from "../telemetry/TelemetryQuality";
import { IncidentRecord } from "../incidents/IncidentContracts";
import { PersonalMemoryRecord } from "../memory/PersonalMemoryContracts";
import { ContextModeRecord } from "../context/ContextModeContracts";
import { KernelSnapshot } from "./KernelSnapshot";
import { KernelSnapshotBuilder } from "./KernelSnapshotBuilder";
import { evaluateCanonicalPipeline } from "./CanonicalPipelineEvaluator";

export interface ComputeWorldModelInput {
  userId?: string;
  generationTimestamp?: number;
  quality?: TelemetryQuality;
  observations?: Observation[];
  dailyLogs?: any[];
  tasks?: any[];
  goals?: any[];
  personalBaseline?: PersonalBaselineSnapshot | null;
  sleepRecovery?: SleepRecoverySnapshot | null;
  capacity?: CapacitySnapshot | null;
  demand?: DemandSnapshot | null;
  graphSnapshot?: ExecutionGraphSnapshot | null;
  repairDiagnostics?: RepairDiagnostics | null;
  stabilityScore?: number | null;
  profile?: UserBehavioralProfile | null;
  learningSignals?: LearningSignal[];
  activeIncidents?: IncidentRecord[];
  historicalMemories?: PersonalMemoryRecord[];
  contextMode?: ContextModeRecord | null;
}

/**
 * WorldModelV2 Subsystem (Phase B3 Sovereign World Orchestrator)
 * 
 * SOLE OWNER of orchestrating subsystem engine execution waves and invoking KernelSnapshotBuilder.
 * 
 * ARCHITECTURAL RULES:
 * - READ-ONLY: Never mutates execution graph, memory, or database.
 * - 100% deterministic, explainable, incremental, causal.
 * - Delegates snapshot assembly & deep freezing strictly to KernelSnapshotBuilder.
 */
export class WorldModelV2 {
  private static instance: WorldModelV2;
  private version: number = 1;

  static getInstance(): WorldModelV2 {
    if (!WorldModelV2.instance) {
      WorldModelV2.instance = new WorldModelV2();
    }
    return WorldModelV2.instance;
  }

  computeKernelSnapshot(input: ComputeWorldModelInput): KernelSnapshot {
    const {
      userId = "default",
      generationTimestamp = Date.now(),
      quality = {
        coverage: 1.0,
        completeness: 0.90,
        freshnessDays: 0,
        consistencyScore: 1.0,
        overallConfidence: 0.95,
        defects: { missingLogsCount: 0, hasSkippedDays: false, isStale: false, isSparse: false },
      },
      observations = [],
      profile = null,
      learningSignals = [],
    } = input;

    const evaluated = evaluateCanonicalPipeline({
      ...input,
      userId,
      generationTimestamp,
      quality,
      observations,
    });

    return KernelSnapshotBuilder.build({
      userId,
      generationTimestamp,
      quality,
      observations,
      executionGraphSummary: evaluated.graphSummary,
      lifeState: evaluated.lifeState,
      goalPressure: evaluated.goalPressure,
      learning: { activeProfile: profile, learnedPatterns: [], emittedSignals: learningSignals },
      trends: evaluated.trends,
      predictions: evaluated.predictions,
      personalBaseline: evaluated.personalBaseline,
      sleepRecovery: evaluated.sleepRecovery,
      capacity: evaluated.capacity,
      demand: evaluated.demand,
      globalGoalPressure: evaluated.globalGoalPressure,
      cognitiveState: evaluated.cognitiveState,
      trajectoryForecast: evaluated.trajectoryForecast,
    });
  }

  /**
   * Legacy Backward Compatibility Wrapper
   */
  computeSnapshot(input: ComputeWorldModelInput): WorldSnapshotV2 {
    const kernelSnapshot = this.computeKernelSnapshot(input);
    const legacyGoalPressures = kernelSnapshot.subsystems.goalPressure;
    const legacyTrends = kernelSnapshot.subsystems.trends;
    const legacyPredictions = kernelSnapshot.subsystems.predictions;

    return {
      version: this.version++,
      timestamp: kernelSnapshot.metadata.generationTimestamp,
      lifeState: kernelSnapshot.subsystems.lifeState,
      goalPressures: legacyGoalPressures,
      projectStates: ProjectStateEngine.getInstance().evaluateProjects(input.graphSnapshot),
      relationshipContext: RelationshipContextEngine.getInstance().getRelationshipContextSync(),
      behavioralProfile: input.profile ?? null,
      learningSignals: input.learningSignals || [],
      executionGraphSummary: kernelSnapshot.executionGraphSummary,
      trends: legacyTrends,
      predictions: legacyPredictions,
      insights: [`User is in [${kernelSnapshot.subsystems.lifeState.state}] state.`],
      suggestions: legacyPredictions.map((p) => p.predictionText),
      personalBaseline: kernelSnapshot.subsystems.personalBaseline ?? null,
      sleepRecovery: kernelSnapshot.subsystems.sleepRecovery ?? null,
      capacity: kernelSnapshot.subsystems.capacity ?? null,
      demand: kernelSnapshot.subsystems.demand ?? null,
      globalGoalPressure: kernelSnapshot.subsystems.globalGoalPressure ?? null,
      cognitiveState: kernelSnapshot.subsystems.cognitiveState ?? null,
      trajectoryForecast: kernelSnapshot.subsystems.trajectoryForecast ?? null,
    };
  }
}
