import type {
  LifeStateResult,
  GoalPressureResult,
  LearningEngineOutput,
  WorldTrend,
  WorldPrediction,
  ExecutionGraphSummary,
} from "../../worldv2/contracts/WorldMetricsContracts";
import type { TelemetryQuality } from "../../telemetry/TelemetryQuality";

/**
 * AssistantContextDTO (Phase C6 Baseline)
 *
 * Canonical read-only projection of KernelSnapshot intelligence
 * exposed to the AI Assistant chat layer.
 *
 * CONSTITUTIONAL RULES:
 * - Pure read-only. All fields are directly projected from KernelSnapshot.
 * - Zero computed fields. Zero derived intelligence.
 * - schemaVersion is always 1 for V1 kernel.
 */
export interface AssistantContextDTO {
  schemaVersion: 1;
  snapshotId: string;
  userId: string;
  generationTimestamp: number;
  telemetryQuality: TelemetryQuality;
  lifeState: LifeStateResult;
  goalPressure: GoalPressureResult[];
  learning: LearningEngineOutput;
  trends: WorldTrend[];
  predictions: WorldPrediction[];
  executionGraphSummary: ExecutionGraphSummary;
  diagnosticsSealed: boolean;
}
