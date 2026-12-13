/**
 * @life-os/execution-kernel/contracts
 *
 * Hermes-safe, pure-TypeScript contracts, DTOs, and portable validators/helpers
 * safe for React Native / Expo Metro bundling.
 *
 * STRICT INVARIANT: Never re-export Mongoose, Node builtins (`node:*`), LangChain,
 * Groq SDK, MCP SDK, PDF parsers, or ONNX runtime from this entry point.
 */

export * from "../temporal/contracts/TemporalContracts";
export * from "../memory/PersonalMemoryContracts";
export * from "../experience/surface/voice/contracts/WakeWordContracts";
export * from "../context/ContextModeContracts";
export * from "../autonomy/contracts/AutonomyContracts";
export * from "../incidents/IncidentContracts";
export * from "../pipeline/PipelineConstants";
export * from "../pipeline/CanonicalPipelineContracts";
export * from "../worldv2/contracts/CognitiveStateContracts";
export * from "../worldv2/contracts/LifeContextProjectionContracts";
export * from "../experience/surface/contracts/InteractionSurfaceContracts";
export * from "../experience/surface/contracts/WidgetPresentationDTO";

// Portable Read-Only DTOs
export * from "../services/dto/AuditDTO";
export * from "../services/dto/ConversationDTO";
export * from "../services/dto/DashboardDTO";
export * from "../services/dto/DiagnosticsDTO";
export * from "../services/dto/GoalDTO";
export * from "../services/dto/InsightDTO";
export * from "../services/dto/LearningDTO";
export * from "../services/dto/SettingsDTO";
export * from "../services/dto/TaskDTO";
export * from "../services/dto/WorldDTO";
export * from "../services/dto/AssistantContextDTO";

// Pure TS Helpers
export * from "../automation/timeUtils";
export * from "../validation/TaskSchemaValidator";
