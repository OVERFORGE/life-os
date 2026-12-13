import type { ObservationType } from "../../telemetry/contracts/ObservationEventContracts";
import type { BehaviorPattern } from "../../learning/BehaviorPattern";
import type { UserBehavioralProfile } from "../../learning/BehaviorProfile";
import type { LearningSignal } from "../../learning/LearningSignal";

export type LifeState =
  | "Burnout"
  | "Recovery"
  | "HighMomentum"
  | "FocusedExecution"
  | "Stagnant"
  | "Stable"
  | "InsufficientData";

export interface MentalState {
  stressLevel: number | null;     // 0.0 to 1.0 (null if unobserved)
  energyLevel: number | null;     // 0.0 to 1.0 (null if unobserved)
  sleepDebtHours: number | null;  // Accumulated hours (null if unobserved)
  focusIndex: number | null;      // 0.0 to 1.0 (null if unobserved)
}

export interface EngineEvidence {
  metric: string;
  value: number | string;
  weight: number;
  reason: string;
  observationIds: string[];
  confidenceContribution: number;
  candidateStatesInfluenced?: LifeState[];
}

export interface LifeStateDiagnostics {
  observationsConsumed: number;
  missingObservationTypes: ObservationType[];
  candidateScores: Record<LifeState, number>;
  selectedState: LifeState;
  telemetryConfidence: number;
  finalConfidence: number;
  physiologyBreakdown: {
    stressContribution: number | null;
    energyContribution: number | null;
    sleepContribution: number | null;
  };
  executionBreakdown: {
    velocityContribution: number | null;
    habitDecayContribution: number | null;
  };
  confidenceBreakdown: {
    baseConfidence: number;
    telemetryQualityPenalty: number;
    missingTelemetryPenalty: number;
    sparsityPenalty: number;
    finalConfidence: number;
  };
}

export interface LifeStateResult {
  algorithmVersion: "2.0.0";
  state: LifeState;
  stabilityScore: number;            // 0 to 100
  physiologicalScore: number | null; // 0 to 100 (null if insufficient telemetry)
  executionScore: number | null;     // 0 to 100 (null if insufficient telemetry)
  mentalState: MentalState;
  confidence: number;                // 0.0 to 1.0 (Attenuated by TelemetryQuality & missing data)
  skipStateHistoryCommit?: boolean;
  structuredEvidence: EngineEvidence[];
  evidence: string[];                // String representations for backward compatibility
  explanation: string;
  diagnostics: LifeStateDiagnostics;
}

export interface GoalPressureResult {
  goalId: string;
  goalTitle: string;
  pressureScore: number; // 0 - 100
  trend: "rising" | "stable" | "falling";
  factors: string[];
  explanation: string;
}

export type MetricTrend = "Improving" | "Stable" | "Declining";

export interface WorldTrend {
  metricName: string;
  trend: MetricTrend;
  changeDescription: string;
  confidence: number;
}

export interface WorldPrediction {
  predictionId: string;
  type: "BurnoutRisk" | "ExecutionStabilization" | "GoalDelay" | "ProjectCompletion" | string;
  title: string;
  predictionText: string;
  confidence: number;
  evidence: string[];
  targetDate?: string;
}

export interface ExecutionGraphSummary {
  nodeCount: number;
  edgeCount: number;
  readyCount: number;
  blockedCount: number;
  criticalPathLength: number;
  stabilityScore: number;
}

export interface LearningEngineOutput {
  activeProfile: UserBehavioralProfile | null;
  learnedPatterns: BehaviorPattern[];
  emittedSignals: LearningSignal[];
}
