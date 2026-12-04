import { LifeStateResult } from "./LifeStateEngine";
import { GoalPressureResult } from "./GoalPressureEngineV2";
import { ProjectStateResult } from "./ProjectStateEngine";
import { RelationshipSummary } from "./RelationshipContextEngine";
import { UserBehavioralProfile } from "../learning/BehaviorProfile";
import { LearningSignal } from "../learning/LearningSignal";
import { WorldTrend } from "./WorldTrendEngine";
import { WorldPrediction } from "./WorldPredictionEngineV2";
import {
  CapacitySnapshot,
  DemandSnapshot,
  GlobalGoalPressureResult,
  PersonalBaselineSnapshot,
  SleepRecoverySnapshot,
} from "../pipeline/CanonicalPipelineContracts";
import { CognitiveStateEstimate } from "./contracts/CognitiveStateContracts";
import { TrajectoryForecast } from "./TrajectoryForecaster";

export interface ExecutionGraphSummary {
  nodeCount: number;
  edgeCount: number;
  readyCount: number;
  blockedCount: number;
  criticalPathLength: number;
  stabilityScore: number;
}

export interface WorldSnapshotV2 {
  version: number;
  timestamp: number;
  lifeState: LifeStateResult;
  goalPressures: GoalPressureResult[];
  projectStates: ProjectStateResult[];
  relationshipContext: RelationshipSummary[];
  behavioralProfile: UserBehavioralProfile | null;
  learningSignals: LearningSignal[];
  executionGraphSummary: ExecutionGraphSummary;
  trends: WorldTrend[];
  predictions: WorldPrediction[];
  insights: string[];
  suggestions: string[];
  personalBaseline?: PersonalBaselineSnapshot | null;
  sleepRecovery?: SleepRecoverySnapshot | null;
  capacity?: CapacitySnapshot | null;
  demand?: DemandSnapshot | null;
  globalGoalPressure?: GlobalGoalPressureResult | null;
  cognitiveState?: CognitiveStateEstimate | null;
  trajectoryForecast?: TrajectoryForecast | null;
}
