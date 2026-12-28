/**
 * Action Proposal & Kernel Mutation Contracts
 * 
 * Invariant 2: Agents never directly mutate authoritative MongoDB domain models.
 * Invariant 11: Every mutation is retry-safe and crash-safe.
 * Invariant 12: No false "exactly once" guarantee is claimed without proof.
 */

import type { CapabilityURN, CapabilityResultMap } from "./ExternalCapabilityContracts";

export type DomainActionType =
  // Productivity actions
  | "create_task"
  | "complete_task"
  | "update_task"
  | "delete_task"
  | "reschedule_task"
  | "adjust_task_priority"
  | "create_goal"
  | "update_goal"
  | "propose_goal"
  | "revise_goal_proposal"
  | "confirm_goal"
  | "discard_goal_proposal"
  | "delete_goal"
  | "propose_task_batch"
  | "revise_task_batch"
  | "confirm_task_batch"
  | "discard_task_batch"
  // Health actions
  | "log_workout"
  | "modify_workout"
  | "log_meal"
  | "update_weight"
  | "propose_diet_mode"
  | "confirm_diet_mode"
  // Wellness actions
  | "log_activity"
  | "log_signal"
  | "record_mental_estimate"
  | "apply_recovery_constraint"
  | "schedule_alarm"
  | "list_alarms"
  | "update_alarm"
  | "cancel_alarm"
  | "record_sleep_transition"
  | "record_morning_checkin"
  // Context / Life Season actions
  | "set_context_mode"
  | "clear_context_mode"
  // Temporal & RoutineAI actions (V3)
  | "schedule_occurrence"
  | "reschedule_occurrence"
  | "cancel_occurrence"
  | "create_temporal_series"
  | "delete_temporal_series"
  | "cancel_schedule_range"
  | "log_execution_interval"
  // Ambient Interaction Layer (V2.1.1)
  | "start_execution"
  | "defer_execution"
  | "pause_execution"
  | "resume_execution"
  | "cancel_execution"
  | "compensate_last_action"
  // Internal LifeOS Read Capabilities (Stage 1)
  | "lifeos.tasks.query"
  | "lifeos.goals.query"
  | "lifeos.schedule.query_occurrences"
  | "lifeos.daily_logs.query_range"
  | "lifeos.telemetry.query_state_history"
  // Internal LifeOS Memory Read Capability (Stage 4)
  // Internal LifeOS Memory Read/Write Capabilities (Stage 4 / WS3)
  | "lifeos.memory.search"
  | "lifeos.memory.save_explicit"
  | "lifeos.memory.correct"
  // Built-in Web Research & Demand-vs-Capacity Planning
  | "lifeos.research.web_search"
  | "lifeos.planning.find_capacity_slots"
  // Sovereign External Capability Action
  | "external_capability_action";

export interface DomainActionCapability {
  actionType: DomainActionType;
  domain: "productivity" | "health" | "wellness" | "context";
  operationKind:
  | "CREATE"
  | "READ"
  | "UPDATE"
  | "DELETE"
  | "COMPLETE"
  | "CANCEL"
  | "RESCHEDULE"
  | "PRIORITIZE"
  | "APPEND_CORRECT"
  | "CONFIRM"
  | "RETRACT"
  | "START"
  | "DEFER"
  | "PAUSE"
  | "RESUME"
  | "COMPENSATE";
  requiresTargetEntity: boolean;
  targetEntityType?: "task" | "goal" | "meal" | "workout" | "activity" | "context_mode" | "weight" | "alarm" | "sleep_session" | "schedule_block";
  supportsContinuation: boolean;
  duplicatePolicy: "DETECT_AND_CLARIFY" | "IDEMPOTENT_IGNORE" | "APPEND_TO_EXISTING" | "ALLOW_ALWAYS" | "DUPLICATE_DETECTED" | "UPDATE_EXISTING";
  idempotencyScope: "GLOBAL_CONTENT" | "TEMPORAL_SLOT" | "TRANSACTION_KEY" | "DAILY_SLOT";
  verbalization: {
    entityNoun: string;
    actionVerbPast: string;
  };
}

export const DOMAIN_CAPABILITIES: Record<DomainActionType, DomainActionCapability> = {
  create_task: {
    actionType: "create_task",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "DETECT_AND_CLARIFY",
    idempotencyScope: "TEMPORAL_SLOT",
    verbalization: { entityNoun: "task", actionVerbPast: "scheduled" },
  },
  complete_task: {
    actionType: "complete_task",
    domain: "productivity",
    operationKind: "COMPLETE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "task", actionVerbPast: "completed" },
  },
  update_task: {
    actionType: "update_task",
    domain: "productivity",
    operationKind: "UPDATE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "task", actionVerbPast: "updated" },
  },
  delete_task: {
    actionType: "delete_task",
    domain: "productivity",
    operationKind: "DELETE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "task", actionVerbPast: "deleted" },
  },
  reschedule_task: {
    actionType: "reschedule_task",
    domain: "productivity",
    operationKind: "RESCHEDULE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "task", actionVerbPast: "rescheduled" },
  },
  adjust_task_priority: {
    actionType: "adjust_task_priority",
    domain: "productivity",
    operationKind: "PRIORITIZE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "task", actionVerbPast: "reprioritized" },
  },
  create_goal: {
    actionType: "create_goal",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: false,
    duplicatePolicy: "DUPLICATE_DETECTED",
    idempotencyScope: "GLOBAL_CONTENT",
    verbalization: { entityNoun: "goal", actionVerbPast: "created" },
  },
  propose_goal: {
    actionType: "propose_goal",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: false,
    duplicatePolicy: "DUPLICATE_DETECTED",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal", actionVerbPast: "proposed" },
  },
  confirm_goal: {
    actionType: "confirm_goal",
    domain: "productivity",
    operationKind: "CONFIRM",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal", actionVerbPast: "confirmed" },
  },
  revise_goal_proposal: {
    actionType: "revise_goal_proposal",
    domain: "productivity",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal proposal", actionVerbPast: "updated" },
  },
  discard_goal_proposal: {
    actionType: "discard_goal_proposal",
    domain: "productivity",
    operationKind: "DELETE",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal proposal", actionVerbPast: "discarded" },
  },
  propose_task_batch: {
    actionType: "propose_task_batch",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "action plan", actionVerbPast: "drafted" },
  },
  revise_task_batch: {
    actionType: "revise_task_batch",
    domain: "productivity",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "action plan", actionVerbPast: "updated" },
  },
  confirm_task_batch: {
    actionType: "confirm_task_batch",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "action plan", actionVerbPast: "scheduled" },
  },
  discard_task_batch: {
    actionType: "discard_task_batch",
    domain: "productivity",
    operationKind: "DELETE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "action plan", actionVerbPast: "discarded" },
  },
  update_goal: {
    actionType: "update_goal",
    domain: "productivity",
    operationKind: "UPDATE",
    requiresTargetEntity: true,
    targetEntityType: "goal",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal", actionVerbPast: "updated" },
  },
  log_signal: {
    actionType: "log_signal",
    domain: "wellness",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "activity",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "signal", actionVerbPast: "logged" },
  },
  delete_goal: {
    actionType: "delete_goal",
    domain: "productivity",
    operationKind: "DELETE",
    requiresTargetEntity: true,
    targetEntityType: "goal",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goal", actionVerbPast: "deleted" },
  },
  log_workout: {
    actionType: "log_workout",
    domain: "health",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "workout",
    supportsContinuation: false,
    duplicatePolicy: "APPEND_TO_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "workout", actionVerbPast: "logged" },
  },
  modify_workout: {
    actionType: "modify_workout",
    domain: "health",
    operationKind: "UPDATE",
    requiresTargetEntity: true,
    targetEntityType: "workout",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "workout", actionVerbPast: "modified" },
  },
  log_meal: {
    actionType: "log_meal",
    domain: "health",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "meal",
    supportsContinuation: false,
    duplicatePolicy: "APPEND_TO_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "meal", actionVerbPast: "logged" },
  },
  update_weight: {
    actionType: "update_weight",
    domain: "health",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "weight",
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "weight", actionVerbPast: "recorded" },
  },
  propose_diet_mode: {
    actionType: "propose_diet_mode",
    domain: "health",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "context_mode",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "diet mode", actionVerbPast: "proposed" },
  },
  confirm_diet_mode: {
    actionType: "confirm_diet_mode",
    domain: "health",
    operationKind: "CONFIRM",
    requiresTargetEntity: true,
    targetEntityType: "context_mode",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "diet mode", actionVerbPast: "confirmed" },
  },
  log_activity: {
    actionType: "log_activity",
    domain: "wellness",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "activity",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "activity", actionVerbPast: "logged" },
  },
  record_mental_estimate: {
    actionType: "record_mental_estimate",
    domain: "wellness",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "mental check-in", actionVerbPast: "recorded" },
  },
  apply_recovery_constraint: {
    actionType: "apply_recovery_constraint",
    domain: "wellness",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "recovery constraint", actionVerbPast: "applied" },
  },
  schedule_alarm: {
    actionType: "schedule_alarm",
    domain: "wellness",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "alarm",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "alarm", actionVerbPast: "scheduled" },
  },
  list_alarms: {
    actionType: "list_alarms",
    domain: "wellness",
    operationKind: "READ",
    requiresTargetEntity: false,
    targetEntityType: "alarm",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "alarms", actionVerbPast: "retrieved" },
  },
  update_alarm: {
    actionType: "update_alarm",
    domain: "wellness",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "alarm",
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "alarm", actionVerbPast: "updated" },
  },
  cancel_alarm: {
    actionType: "cancel_alarm",
    domain: "wellness",
    operationKind: "CANCEL",
    requiresTargetEntity: false,
    targetEntityType: "alarm",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "alarm", actionVerbPast: "cancelled" },
  },
  record_sleep_transition: {
    actionType: "record_sleep_transition",
    domain: "wellness",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "sleep_session",
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "sleep transition", actionVerbPast: "recorded" },
  },
  record_morning_checkin: {
    actionType: "record_morning_checkin",
    domain: "wellness",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "sleep_session",
    supportsContinuation: false,
    duplicatePolicy: "UPDATE_EXISTING",
    idempotencyScope: "DAILY_SLOT",
    verbalization: { entityNoun: "morning check-in", actionVerbPast: "logged" },
  },
  set_context_mode: {
    actionType: "set_context_mode",
    domain: "context",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "context_mode",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "GLOBAL_CONTENT",
    verbalization: { entityNoun: "context mode", actionVerbPast: "set" },
  },
  clear_context_mode: {
    actionType: "clear_context_mode",
    domain: "context",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    targetEntityType: "context_mode",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "GLOBAL_CONTENT",
    verbalization: { entityNoun: "context mode", actionVerbPast: "cleared" },
  },
  schedule_occurrence: {
    actionType: "schedule_occurrence",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "DETECT_AND_CLARIFY",
    idempotencyScope: "TEMPORAL_SLOT",
    verbalization: { entityNoun: "schedule block", actionVerbPast: "scheduled" },
  },
  reschedule_occurrence: {
    actionType: "reschedule_occurrence",
    domain: "productivity",
    operationKind: "RESCHEDULE",
    requiresTargetEntity: true,
    targetEntityType: "schedule_block",
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "schedule block", actionVerbPast: "rescheduled" },
  },
  cancel_occurrence: {
    actionType: "cancel_occurrence",
    domain: "productivity",
    operationKind: "CANCEL",
    requiresTargetEntity: true,
    targetEntityType: "schedule_block",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "schedule block", actionVerbPast: "cancelled" },
  },
  create_temporal_series: {
    actionType: "create_temporal_series",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "DETECT_AND_CLARIFY",
    idempotencyScope: "GLOBAL_CONTENT",
    verbalization: { entityNoun: "recurring schedule", actionVerbPast: "created" },
  },
  delete_temporal_series: {
    actionType: "delete_temporal_series",
    domain: "productivity",
    operationKind: "DELETE",
    requiresTargetEntity: true,
    targetEntityType: "schedule_block",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "recurring schedule", actionVerbPast: "removed" },
  },
  cancel_schedule_range: {
    actionType: "cancel_schedule_range",
    domain: "productivity",
    operationKind: "CANCEL",
    requiresTargetEntity: false,
    targetEntityType: "schedule_block",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "schedule blocks", actionVerbPast: "cancelled" },
  },
  log_execution_interval: {
    actionType: "log_execution_interval",
    domain: "productivity",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "work session", actionVerbPast: "recorded" },
  },
  external_capability_action: {
    actionType: "external_capability_action",
    domain: "productivity",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    supportsContinuation: true,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "external action", actionVerbPast: "executed" },
  },
  // Ambient Interaction Layer (V2.1.1)
  start_execution: {
    actionType: "start_execution",
    domain: "productivity",
    operationKind: "START",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "execution", actionVerbPast: "started" },
  },
  defer_execution: {
    actionType: "defer_execution",
    domain: "productivity",
    operationKind: "DEFER",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "execution", actionVerbPast: "deferred" },
  },
  pause_execution: {
    actionType: "pause_execution",
    domain: "productivity",
    operationKind: "PAUSE",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "execution", actionVerbPast: "paused" },
  },
  resume_execution: {
    actionType: "resume_execution",
    domain: "productivity",
    operationKind: "RESUME",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: true,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "execution", actionVerbPast: "resumed" },
  },
  cancel_execution: {
    actionType: "cancel_execution",
    domain: "productivity",
    operationKind: "CANCEL",
    requiresTargetEntity: true,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "IDEMPOTENT_IGNORE",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "execution", actionVerbPast: "cancelled" },
  },
  compensate_last_action: {
    actionType: "compensate_last_action",
    domain: "productivity",
    operationKind: "COMPENSATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "action", actionVerbPast: "compensated" },
  },
  "lifeos.tasks.query": {
    actionType: "lifeos.tasks.query",
    domain: "productivity",
    operationKind: "READ",
    requiresTargetEntity: false,
    targetEntityType: "task",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "tasks", actionVerbPast: "queried" },
  },
  "lifeos.goals.query": {
    actionType: "lifeos.goals.query",
    domain: "productivity",
    operationKind: "READ",
    requiresTargetEntity: false,
    targetEntityType: "goal",
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "goals", actionVerbPast: "queried" },
  },
  "lifeos.schedule.query_occurrences": {
    actionType: "lifeos.schedule.query_occurrences",
    domain: "productivity",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "schedule occurrences", actionVerbPast: "queried" },
  },
  "lifeos.daily_logs.query_range": {
    actionType: "lifeos.daily_logs.query_range",
    domain: "wellness",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "daily logs", actionVerbPast: "queried" },
  },
  "lifeos.telemetry.query_state_history": {
    actionType: "lifeos.telemetry.query_state_history",
    domain: "wellness",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "telemetry history", actionVerbPast: "queried" },
  },
  "lifeos.memory.search": {
    actionType: "lifeos.memory.search",
    domain: "context",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "personal memories", actionVerbPast: "searched" },
  },
  "lifeos.memory.save_explicit": {
    actionType: "lifeos.memory.save_explicit",
    domain: "context",
    operationKind: "CREATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "personal memory", actionVerbPast: "saved" },
  },
  "lifeos.memory.correct": {
    actionType: "lifeos.memory.correct",
    domain: "context",
    operationKind: "UPDATE",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "personal memory", actionVerbPast: "corrected" },
  },
  "lifeos.research.web_search": {
    actionType: "lifeos.research.web_search",
    domain: "context",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "web research", actionVerbPast: "researched" },
  },
  "lifeos.planning.find_capacity_slots": {
    actionType: "lifeos.planning.find_capacity_slots",
    domain: "productivity",
    operationKind: "READ",
    requiresTargetEntity: false,
    supportsContinuation: false,
    duplicatePolicy: "ALLOW_ALWAYS",
    idempotencyScope: "TRANSACTION_KEY",
    verbalization: { entityNoun: "capacity slots", actionVerbPast: "analyzed" },
  },
};

export type ConversationalModificationKind =
  | "EXPLICIT_RETRACTION"    // "Undo that", "Cancel what you just did", "Don't create that after all"
  | "EXPLICIT_CORRECTION"    // "No, I meant the report", "I meant the other task"
  | "AMBIGUOUS_CORRECTION";  // "Actually, the report", "No, that one", "Wait"

export interface ModificationEvaluationResult {
  action: "COMPENSATE_PREVIOUS" | "CORRECT_AND_REEXECUTE" | "CANCEL_PENDING" | "CLARIFY_INTENT";
  targetOperationId?: string;
  targetEntityId?: string;
  compensationPermitted: boolean;
  clarificationQuestion?: string;
}

export interface ActionPreconditions {
  expectedEntityStatus?: string;
  expectedVersion?: number;
  mustExist?: boolean;
}

export interface ActionProposal<TPayload = any> {
  id: string;
  operationId?: string;
  domain: "productivity" | "health" | "wellness" | "context";
  actionType: DomainActionType;
  targetEntityId?: string;
  payload: TPayload;
  parameters?: any;
  preconditions?: ActionPreconditions;
  rationale: string;
  reversibility: "atomic_single_doc" | "reversible_with_compensation" | "irreversible_external" | "irreversible_local";
  idempotencyKey: string;
}

export interface KernelActionDecision {
  decisionId: string;
  proposalId: string;
  action: ActionProposal;
  approved: boolean;
  rejectionReason?: string;
  executionOrder: number;
}

export type ActionExecutionStatus =
  | "PENDING"
  | "EXECUTING"
  | "SUCCEEDED"
  | "FAILED"
  | "PARTIALLY_SUCCEEDED"
  | "REJECTED"
  | "NEEDS_CLARIFICATION"
  | "RECONCILING"
  | "TIMED_OUT"
  | "COMPENSATING"
  | "COMPENSATED"
  | "COMPENSATION_PARTIAL_MANUAL_REVIEW_REQUIRED"
  | "QUARANTINED";

export interface ICanonicalExecutionEntity {
  entityId: string;
  displayName: string;
  entityType: "task" | "goal" | "meal" | "workout" | "schedule_block" | "activity" | "weight" | "context_mode" | "file" | "email" | "contact";
  domain: "productivity" | "health" | "wellness" | "context";
  status?: string;
  metadata?: Record<string, any>;
}

export type ResultProvenance =
  | "LIVE_VERIFIED"
  | "FIXTURE_PREVIEW"
  | "CACHED_TELEMETRY"
  | "REPLAY_MATCH"
  | "TEST_SIMULATION";

export interface ResultFreshnessMetadata {
  recordedAt: number;
  verifiedAt: number;
  isStale: boolean;
  ttlMs?: number;
}

export interface KernelExecutionResult<TData = any> {
  actionId: string;
  operationId?: string;
  idempotencyKey: string;
  actionType: DomainActionType;
  status: ActionExecutionStatus;
  success: boolean;
  idempotent?: boolean;
  targetEntity?: ICanonicalExecutionEntity;
  data?: TData;
  error?: string;
  targetEntityId?: string;
  timestamp: number;
  compensated?: boolean;

  // External capability metadata
  capabilityURN?: CapabilityURN;
  providerId?: string;
  provenance?: ResultProvenance;
  freshness?: ResultFreshnessMetadata;
}

/**
 * Strongly typed external execution result narrowing payload to exact CapabilityResultMap[C]
 */
export interface ExternalExecutionResult<C extends CapabilityURN = CapabilityURN>
  extends KernelExecutionResult<CapabilityResultMap[C]> {
  actionType: "external_capability_action";
  capabilityURN: C;
  providerId: string;
  provenance: ResultProvenance;
  freshness: ResultFreshnessMetadata;
  data: CapabilityResultMap[C];
}

/**
 * Compile-time and runtime type guard verifying external capability results
 */
export function isExternalExecutionResult<C extends CapabilityURN>(
  res: KernelExecutionResult,
  urn?: C
): res is ExternalExecutionResult<C> {
  if (res.actionType !== "external_capability_action") return false;
  if (!res.capabilityURN) return false;
  if (urn !== undefined && res.capabilityURN !== urn) return false;
  return true;
}
