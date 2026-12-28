// Canonical LifeOS Execution Kernel Public API Surface
// Pruned in Phase 1: retired Architecture A (KernelEngine / KernelRuntime / brain / world / sync / legacy dispatch) removed.

export { DefaultLLMProvider } from "./shared/llmAdapter";
export { translateErrorForUser, sanitizeAssistantOutputText, isInternalTechnicalError } from "./orchestration/grounding/UserSafeErrorTranslator";
export { isValidObjectId, toSafeObjectIdString } from "./orchestration/kernel/utils/entityIdGuard";
export { normalizeGoalMilestones } from "./orchestration/kernel/utils/goalMilestoneNormalizer";
export { WebResearchService, type WebResearchResult, type WebResearchSource } from "./research/WebResearchService";
export { CapacitySlotFinder, type CapacitySlotReport, type CapacitySlotCandidate } from "./planning/CapacitySlotFinder";
export { getActiveDate, isPastHour, parseLocalToUTC } from "./automation/timeUtils";
export { runAutomation } from "./automation/automationEngine";
export { generateId } from "./shared/ids";
export { KERNEL_CONFIG } from "./shared/KernelConfig";

// Active shared conversation & execution graph infrastructure
export { ConversationManager, type LoadedConversationState } from "./kernel/ConversationManager";
export { ConversationSummarizer, SUMMARIZER_CONFIG } from "./kernel/ConversationSummarizer";
export {
  ExecutionGraph,
  type ExecutionNode,
  type ExecutionEdge,
  type ExecutionPressure,
  type ExecutionGraphSnapshot,
  type BlockedNodeInfo,
  type DependencyType,
} from "./kernel/ExecutionGraph";
export { type GraphVersion, createGraphVersion } from "./kernel/GraphVersion";
export { type HandleInput } from "./contracts/ConversationContracts";
export * from "./persistence/KernelAppBindings";

// Phase 10 Learning Engine Exports (canonical Observation[] path)
export { type BehaviorPattern, type PatternType, type ConfidenceTier } from "./learning/BehaviorPattern";
export { BehaviorPatternLibrary } from "./learning/BehaviorPatternLibrary";
export { ConfidenceEngine, type ConfidenceAssessment } from "./learning/ConfidenceEngine";
export { BehaviorEvolution } from "./learning/BehaviorEvolution";
export { BehavioralProfile, type UserBehavioralProfile } from "./learning/BehaviorProfile";
export { type LearningSignal, type LearningSignalType } from "./learning/LearningSignal";
export { LearningHistory, type LearningRecord } from "./learning/LearningHistory";
export { HabitLearningEngine } from "./learning/HabitLearningEngine";
export { LearningEngine, type LearningEngineOutput } from "./learning/LearningEngine";
export {
  type ExecutionOutcome,
  type ExecutionOutcomeType,
  mapLegacyResultToOutcome,
} from "./reflection/ExecutionOutcome";

// Phase 11 World Model V2 Exports
export {
  LifeStateEngine,
  type LifeState,
  type LifeStateResult,
  type LifeStateInput,
  type EngineEvidence,
  type LifeStateDiagnostics,
} from "./worldv2/LifeStateEngine";
export { LIFE_STATE_WEIGHTS } from "./worldv2/LifeStateWeights";
export { GoalPressureEngineV2, type GoalPressureResult } from "./worldv2/GoalPressureEngineV2";
export {
  ProjectStateEngine,
  type ProjectStateResult,
  type ProjectStatus,
  type RiskLevel,
} from "./worldv2/ProjectStateEngine";
export { RelationshipContextEngine, type RelationshipSummary } from "./worldv2/RelationshipContextEngine";
export { WorldTrendEngine, type WorldTrend, type MetricTrend } from "./worldv2/WorldTrendEngine";
export { WorldPredictionEngineV2, type WorldPrediction } from "./worldv2/WorldPredictionEngineV2";
export { type WorldSnapshotV2, type ExecutionGraphSummary } from "./worldv2/WorldSnapshotV2";
export { WorldModelV2, type ComputeWorldModelInput } from "./worldv2/WorldModelV2";
export {
  type KernelSnapshot,
  type KernelSnapshotMetadata,
  type KernelSnapshotSubsystems,
  type KernelSnapshotDiagnostics,
} from "./worldv2/KernelSnapshot";
export { KernelSnapshotBuilder, deepFreeze } from "./worldv2/KernelSnapshotBuilder";
export { type IKernelProjectionMapper } from "./projections/IKernelProjectionMapper";
export * from "./services/dto/InsightDTO";
export * from "./services/mappers/InsightDTOMapper";
export * from "./services/InsightService";
export * from "./services/dto/SettingsDTO";
export * from "./services/mappers/SettingsDTOMapper";
export * from "./services/SettingsService";
export * from "./services/dto/AssistantContextDTO";
export * from "./services/mappers/AssistantDTOMapper";
export * from "./services/AssistantService";

// Phase 12 Kernel Diagnostics & Observability Exports (backed by real telemetry in Phase 4)
export {
  type SubsystemName,
  type SubsystemDiagnostic,
  type TraceSpan,
  type HealthStatus,
  type HealthSummary,
  type PerformanceMetricSummary,
  type PerformanceSummary,
  type MetricSummary,
  type ResourceUsage,
  type DiagnosticSnapshot,
} from "./diagnostics/DiagnosticSnapshot";
export { PerformanceBudgetManager, DEFAULT_PERFORMANCE_BUDGETS } from "./diagnostics/PerformanceBudgetManager";
export { KernelProfiler } from "./diagnostics/KernelProfiler";
export { KernelMetricsRegistry } from "./diagnostics/KernelMetricsRegistry";
export { KernelHealthEngine, type HealthEvaluationInput } from "./diagnostics/KernelHealthEngine";
export { KernelTraceEngine } from "./diagnostics/KernelTraceEngine";
export { KernelAuditEngine, type AuditQuestionInput, type AuditReport } from "./diagnostics/KernelAuditEngine";
export {
  CANONICAL_SIGNAL_CATALOG,
  SIGNAL_CATALOG,
  getSignalDefinition,
  getDefaultTargetDaysPerWeek,
  resolveCanonicalSignalKey,
  normalizeCustomSignalKey,
  normalizeSignalWeights,
  normalizePressureScore100,
  classifyPressureBand100,
  type SignalDefinition,
  type CanonicalPressureBand,
} from "./signals/SignalCatalog";
export { KernelDiagnosticsEngine } from "./diagnostics/KernelDiagnosticsEngine";

// Application Service Layer Exports (Phase 13)
export * from "./services";
export * from "./telemetry/Observation";
export * from "./telemetry/TelemetryQuality";
export * from "./worldv2/CanonicalPipelineEvaluator";
export * from "./telemetry/TelemetryWindowRegistry";
export * from "./telemetry/ObservationMapper";
export * from "./telemetry/TelemetryIngestionService";
export * from "./repositories/DailyLogRepository";
export * from "./repositories/TaskRepository";
export * from "./repositories/GoalRepository";
export * from "./repositories/EraRepository";
export * from "./repositories/readQueryUtils";
export * from "./repositories/ScheduleQueryRepository";
export * from "./repositories/TelemetryHistoryRepository";

// Phase 1, 2 & 3 Memory & Personal Intelligence Exports
export * from "./memory/PersonalMemoryContracts";
export * from "./memory/SecretScrubber";
export * from "./memory/EmbeddingProvider";
export * from "./memory/MemoryRepository";
export * from "./memory/EpistemicVerificationEngine";
export * from "./memory/ContradictionResolver";
export * from "./memory/MemoryFormationPipeline";
export * from "./memory/DurableMemoryJobQueue";
export * from "./memory/GoalPostMortemEngine";
export * from "./memory/MemoryConsolidationEngine";
export * from "./memory/MemoryEntityResolverService";
export * from "./memory/MemoryGraphProjectionService";
export * from "./memory/MemoryTimelineProjectionService";
export * from "./memory/MemoryOwnershipService";
export * from "./incidents/IncidentContracts";
export * from "./incidents/IncidentService";
export * from "./worldv2/GoalIntelligenceEngine";

// Context Modes (Seasons of Life) Exports
export * from "./context/ContextModeContracts";
export * from "./context/ContextModeService";

// Persona & Identity Layer (Aven)
export * from "./persona";

// Explicit disambiguation for shared export names
export type { VerificationAssessment } from "./memory/EpistemicVerificationEngine";
export type { VerificationAssessment as WorkflowVerificationAssessment } from "./orchestration";

// Semantic Orchestration & Domain Intelligence
export * from "./orchestration";
export * from "./orchestration/observability";
export * from "./nutrition/nutritionEstimator";

// RoutineAI Temporal Reality & Cadence Architecture (V3)
export * from "./temporal/contracts/TemporalContracts";
export * from "./temporal/normalization/temporalNormalizer";
export * from "./temporal/solver/ScheduleSolver";
export * from "./temporal/projection/TemporalTimelineEngine";
export * from "./temporal/cadence/CadenceLearningEngine";
export * from "./temporal/adapters/TemporalActionAdapters";

// Security & Vault Infrastructure
export * from "./shared/CredentialVault";

// Ambient Interaction Layer (V2.1.1 & V2.2.2)
export * from "./experience/surface/contracts/InteractionSurfaceContracts";
export * from "./experience/surface/server/surfaceIdempotency";
export * from "./experience/surface/contracts/WidgetPresentationDTO";
export * from "./experience/surface/InteractionSurfaceService";
export * from "./experience/surface/offline/SurfaceOfflineQueue";
export * from "./experience/surface/voice/contracts/WakeWordContracts";
export * from "./experience/surface/voice/WakeWordEngineFactory";
export * from "./experience/surface/voice/LocalAcousticWakeWordEngine";
export * from "./experience/surface/voice/AmbientVoiceBridge";

// Milestone B — Phase B2: Unified Causal Integration
export * from "./events";

// Milestone B — Phase B4: Autonomous Execution & Compensation Gateway
export * from "./autonomy/AutonomousActionReverser";
export * from "./autonomy/contracts/AutonomyContracts";
export * from "./autonomous/HITLGovernanceEngine";
export * from "./shared/modelRegistry";
export * from "./validation/TaskSchemaValidator";
export * from "./pipeline/PipelineConstants";
export * from "./pipeline/CanonicalPipelineContracts";
export * from "./worldv2/PersonalBaselineEngine";
export * from "./worldv2/SleepRecoveryEngine";
export * from "./worldv2/TaskEnergyEstimator";
export * from "./worldv2/CapacityEstimator";
export * from "./worldv2/DemandAggregator";
export * from "./worldv2/HabitGoalPressureEngine";
export * from "./worldv2/UnifiedGlobalGoalPressureEngine";
export * from "./worldv2/StateHistoryEngine";
export * from "./worldv2/LifeEraEngine";
export * from "./worldv2/TrajectoryForecaster";
export * from "./worldv2/DailyCheckinScheduler";
export * from "./worldv2/CheckinSuppressionEngine";
export * from "./events/consumers/StateHistoryConsumer";
export * from "./telemetry/TelemetryQuality";
export * from "./worldv2/CanonicalPipelineEvaluator";

// Phase 3.3 / Phase 5 / Phase 7: External router, unified simulation runtime & deterministic replay
export * from "./orchestration/external/ExternalCapabilityRouter";
export * from "./simulation/SimulationRuntimeAdapter";
export * from "./simulation/ChaosFaultInjector";
export * from "./replay";
