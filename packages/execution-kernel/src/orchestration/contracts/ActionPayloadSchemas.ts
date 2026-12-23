/**
 * ActionPayloadSchemas.ts
 * 
 * Strongly-typed action payload contracts for all DomainActionTypes.
 * Invariant: No action proposal may utilize unconstrained `any` or ambiguous key shapes.
 */

import { DomainActionType } from "./ActionProposalContracts";

export interface CreateTaskPayload {
  title: string;
  dueDate?: string;               // ISO YYYY-MM-DD
  dueTime?: string;               // 24-hour HH:MM
  priority?: "low" | "medium" | "high" | "urgent";
  reminderOffsetMinutes?: number; // Minutes before due time
  goalId?: string;
  notes?: string;
  taskId?: string;                // Pre-generated ID if created idempotently
}

export interface CompleteTaskPayload {
  taskId?: string;                // Authoritative MongoDB ObjectId
  title?: string;                 // Exact title filter if resolving by title
  resolvedTitle?: string;
}

export interface UpdateTaskPayload {
  taskId: string;                 // Authoritative MongoDB ObjectId
  status?: "pending" | "in_progress" | "completed" | "cancelled";
  dueDate?: string;
  dueTime?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  title?: string;
}

export interface DeleteTaskPayload {
  taskId: string;
  reason?: string;
}

export interface RescheduleTaskPayload {
  taskId: string;
  dueDate: string;                // ISO YYYY-MM-DD
  dueTime?: string;
  reason?: string;
}

export interface AdjustTaskPriorityPayload {
  taskId: string;
  priority: "low" | "medium" | "high" | "urgent";
  reason?: string;
}

export interface MealItemDetail {
  name: string;
  quantity?: number;
  unit?: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export interface LogMealPayload {
  description: string;
  mealType: "breakfast" | "lunch" | "dinner" | "snack";
  date?: string;                  // ISO YYYY-MM-DD (defaults to today)
  items?: MealItemDetail[];
  totalCalories?: number;
  enrichmentSource?: "user_food_library" | "ai_nutrition_estimator" | "manual_user_entry";
  rawQuery?: string;
}

export interface LogWorkoutPayload {
  workoutType: string;
  durationMinutes: number;
  date?: string;                  // ISO YYYY-MM-DD
  exercises?: Array<{
    name: string;
    sets?: number;
    reps?: number;
    weightKg?: number;
  }>;
  intensity?: "low" | "moderate" | "high" | "extreme";
  caloriesBurned?: number;
}

export interface ModifyWorkoutPayload {
  sessionId?: string;
  durationMinutes?: number;
  notes?: string;
}

export interface LogActivityPayload {
  activityType: "hydration" | "walking" | "meditation" | "reading" | "deep_work" | "general";
  amount?: number;                // e.g. 500 for ml of water, or minutes for meditation
  unit?: string;                  // "ml", "oz", "minutes", "pages", "steps"
  date?: string;
  notes?: string;
}

export interface RecordMentalStatePayload {
  date?: string;                  // ISO YYYY-MM-DD
  mood?: number;                  // 1-10
  energy?: number;                // 1-10
  stress?: number;                // 1-10
  focus?: number;                 // 1-10
  anxiety?: number;               // 1-10
  verbatimEvidence?: string;
  notes?: string;
}

export interface ApplyRecoveryConstraintPayload {
  maxWorkloadHours?: number;
  disallowOvertime?: boolean;
  mandatoryRestPeriodHours?: number;
  effectiveUntil?: string;        // ISO timestamp
  reason: string;
}

export interface ProposeGoalPayload {
  title: string;
  type: "performance" | "identity" | "maintenance";
  cadence: "daily" | "weekly" | "flexible";
  targetCount?: number;
  domain?: "productivity" | "health" | "wellness";
}

export interface ConfirmGoalPayload {
  proposalId?: string;
  goalId?: string;
  title?: string;
  adjustments?: Record<string, any>;
}

export interface DeleteGoalPayload {
  goalId: string;
  reason?: string;
}

export interface SetContextModePayload {
  mode: "sprint" | "sanctuary" | "sabbatical" | "standard";
  durationDays?: number;
  reason?: string;
}

export interface ClearContextModePayload {
  reason?: string;
}

// ============================================================
// RoutineAI / Temporal Reality Action Payloads (V3)
// ============================================================

export interface ScheduleOccurrencePayload {
  title: string;
  dateOnly: string;                // YYYY-MM-DD
  startTime: string;               // HH:MM (24-hour format)
  durationMinutes?: number;
  endTime?: string;                // HH:MM (24-hour format)
  timezone?: string;               // IANA timezone
  kind?: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER" | "EPHEMERAL_PING";
  rigidity?: "UNMOVABLE" | "ELASTIC" | "OPTIONAL";
  locationCategory?: "HOME" | "WORK_SITE" | "ACADEMIC" | "GYM" | "TRANSIT" | "THIRD_PLACE" | "VIRTUAL" | "CUSTOM";
  locationLabel?: string;
  linkedEntity?: {
    entityType: "task" | "goal" | "workout" | "none";
    entityId?: string;
    taskTitle?: string;
  };
  occurrenceId?: string;
  seriesId?: string;
}

export interface RescheduleOccurrencePayload {
  occurrenceId: string;
  newDateOnly?: string;            // YYYY-MM-DD
  newStartTime?: string;           // HH:MM
  newEndTime?: string;             // HH:MM
  newDurationMinutes?: number;
  timezone?: string;
  reason?: string;
}

export interface CancelOccurrencePayload {
  occurrenceId?: string;
  title?: string;
  dateOnly?: string;
  status?: "CANCELLED" | "SKIPPED";
  reason?: string;
  cancelSeriesScope?: "THIS_INSTANCE_ONLY" | "ALL_FUTURE_INSTANCES";
}

export interface DeleteTemporalSeriesPayload {
  seriesId?: string;
  seriesIds?: string[];
  matchAll?: boolean;
  startTime?: string;            // HH:MM optional disambiguator
  daysOfWeek?: number[];         // 0=Sun .. 6=Sat optional disambiguator
  title?: string;
  effectiveFromDate?: string;    // YYYY-MM-DD (defaults to today in user timezone)
  preservePastHistory?: boolean; // default true
  reason?: string;
  timezone?: string;
}

export interface CancelScheduleRangePayload {
  startDate: string;             // YYYY-MM-DD
  endDate: string;               // YYYY-MM-DD
  seriesId?: string;
  title?: string;
  daysOfWeek?: number[];         // 0=Sun .. 6=Sat
  kind?: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER" | "EPHEMERAL_PING";
  targetStatus?: "CANCELLED" | "SKIPPED";
  reason?: string;
  timezone?: string;
}

export interface CreateTemporalSeriesPayload {
  title: string;
  kind: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER" | "EPHEMERAL_PING";
  baseStartTime: string;           // HH:MM
  baseDurationMinutes: number;
  recurrence: {
    frequency: "DAILY" | "WEEKLY" | "MONTHLY" | "CUSTOM";
    interval: number;
    daysOfWeek?: number[];         // 0=Sun .. 6=Sat
    effectiveStartDate: string;    // YYYY-MM-DD
    effectiveEndDate?: string;
    count?: number;
  };
  locationCategory?: "HOME" | "WORK_SITE" | "ACADEMIC" | "GYM" | "TRANSIT" | "THIRD_PLACE" | "VIRTUAL" | "CUSTOM";
  locationLabel?: string;
  linkedEntity?: {
    entityType: "task" | "goal" | "none";
    entityId?: string;
  };
}

export interface LogExecutionIntervalPayload {
  title: string;
  startedAtMs: number;
  endedAtMs: number;
  occurrenceId?: string;
  entityType?: "task" | "goal" | "workout" | "routine" | "general";
  entityId?: string;
  interruptionsCount?: number;
  completedWorkUnits?: string[];
  notes?: string;
  source?: "aven_voice" | "web_manual" | "mobile_touch" | "desktop_heartbeat" | "imported";
}

// ============================================================
// Stage 1 Generic LifeOS Read Capability Payloads
// ============================================================

export interface QueryTasksPayload {
  status?: "pending" | "completed" | "skipped" | "in_progress" | "waiting" | "blocked" | "all";
  overdue?: boolean;
  priority?: "low" | "medium" | "high";
  dueDateFrom?: string;           // YYYY-MM-DD
  dueDateTo?: string;             // YYYY-MM-DD
  goalId?: string;
  search?: string;
  includeSubtasks?: boolean;
  sortBy?: "dueDate" | "priority" | "createdAt" | "updatedAt";
  sortOrder?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface QueryGoalsPayload {
  status?: "active" | "proposed" | "archived" | "completed" | "all";
  nature?: "finite_deliverable" | "habitual_cadence";
  cadence?: "daily" | "weekly" | "flexible";
  includeStats?: boolean;
  includeMilestones?: boolean;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface QueryScheduleOccurrencesPayload {
  startDate: string;              // YYYY-MM-DD
  endDate: string;                // YYYY-MM-DD
  timezone?: string;
  status?: "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "SKIPPED" | "CANCELLED" | "RESCHEDULED" | "all";
  kind?: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER" | "EPHEMERAL_PING";
  includeExecutionChronicle?: boolean;
  limit?: number;
  offset?: number;
}

export interface QueryDailyLogsRangePayload {
  startDate: string;              // YYYY-MM-DD
  endDate: string;                // YYYY-MM-DD
  sections?: Array<"mental" | "sleep" | "physical" | "work" | "habits" | "planning" | "signals" | "reflection">;
  includeReflection?: boolean;
  limit?: number;
  offset?: number;
}

export interface QueryTelemetryStateHistoryPayload {
  startDate?: string;             // YYYY-MM-DD
  endDate?: string;               // YYYY-MM-DD
  includeObservations?: boolean;
  observationTypes?: string[];
  limit?: number;
  offset?: number;
}

export interface QueryMemoryPayload {
  query?: string;
  domain?: "productivity" | "health" | "wellness" | "identity" | "general";
  memoryType?:
    | "semantic_fact"
    | "episodic_event"
    | "behavioral_pattern"
    | "goal_intelligence"
    | "incident"
    | "intervention";
  includeStale?: boolean;
  includeSuperseded?: boolean;
  minConfidence?: number;
  referenceTime?: string;         // ISO 8601
  limit?: number;
  offset?: number;
}

/**
 * Mapping from DomainActionType to its strongly-typed payload interface
 */
export interface DomainActionPayloadMap {
  create_task: CreateTaskPayload;
  complete_task: CompleteTaskPayload;
  update_task: UpdateTaskPayload;
  delete_task: DeleteTaskPayload;
  reschedule_task: RescheduleTaskPayload;
  adjust_task_priority: AdjustTaskPriorityPayload;
  create_goal: ProposeGoalPayload;
  propose_goal: ProposeGoalPayload;
  confirm_goal: ConfirmGoalPayload;
  delete_goal: DeleteGoalPayload;
  log_workout: LogWorkoutPayload;
  modify_workout: ModifyWorkoutPayload;
  log_meal: LogMealPayload;
  update_weight: { weightKg: number; date?: string };
  propose_diet_mode: { mode: "bulk" | "cut" | "recomp" | "maintain"; targetCalories?: number };
  confirm_diet_mode: { mode: string; targetCalories?: number };
  log_activity: LogActivityPayload;
  record_mental_estimate: RecordMentalStatePayload;
  apply_recovery_constraint: ApplyRecoveryConstraintPayload;
  set_context_mode: SetContextModePayload;
  clear_context_mode: ClearContextModePayload;
  schedule_occurrence: ScheduleOccurrencePayload;
  reschedule_occurrence: RescheduleOccurrencePayload;
  cancel_occurrence: CancelOccurrencePayload;
  create_temporal_series: CreateTemporalSeriesPayload;
  delete_temporal_series: DeleteTemporalSeriesPayload;
  cancel_schedule_range: CancelScheduleRangePayload;
  log_execution_interval: LogExecutionIntervalPayload;
  schedule_alarm: ScheduleAlarmPayload;
  list_alarms: ListAlarmsPayload;
  update_alarm: UpdateAlarmPayload;
  cancel_alarm: CancelAlarmPayload;
  record_sleep_transition: RecordSleepTransitionPayload;
  record_morning_checkin: RecordMorningCheckinPayload;
  "lifeos.tasks.query": QueryTasksPayload;
  "lifeos.goals.query": QueryGoalsPayload;
  "lifeos.schedule.query_occurrences": QueryScheduleOccurrencesPayload;
  "lifeos.daily_logs.query_range": QueryDailyLogsRangePayload;
  "lifeos.telemetry.query_state_history": QueryTelemetryStateHistoryPayload;
  "lifeos.memory.search": QueryMemoryPayload;
  "lifeos.memory.save_explicit": SaveExplicitMemoryPayload;
  "lifeos.memory.correct": CorrectMemoryPayload;
}

export interface SaveExplicitMemoryPayload {
  content: string;
  summary?: string;
  domain?: "productivity" | "health" | "wellness" | "identity" | "general";
  memoryType?:
    | "semantic_fact"
    | "episodic_event"
    | "behavioral_pattern"
    | "goal_intelligence"
    | "incident"
    | "intervention";
  slotKey?: string;
}

export interface CorrectMemoryPayload {
  memoryId: string;
  content: string;
  summary?: string;
  domain?: "productivity" | "health" | "wellness" | "identity" | "general";
  reason?: string;
}

export interface ScheduleAlarmPayload {
  times?: string[];
  range?: { start: string; end: string; intervalMinutes: number };
  date?: string;
  relativeMinutesFromNow?: number;
  relativeToEventTitle?: string;
  linkedOccurrenceId?: string;
  offsetMinutes?: number;
  count?: number;
  intervalMinutes?: number;
  label?: string;
  purpose?: "WAKE_UP" | "NAP_WAKE" | "REMINDER";
  recurrenceDays?: number[];
  timezone?: string;
}

export interface ListAlarmsPayload {
  includeHistory?: boolean;
}

export interface UpdateAlarmPayload {
  alarmId: string;
  localTime?: string;
  localDate?: string;
  label?: string;
  purpose?: "WAKE_UP" | "NAP_WAKE" | "REMINDER";
  enabled?: boolean;
  recurrenceDays?: number[];
  timezone?: string;
}

export interface CancelAlarmPayload {
  alarmId?: string;
  groupId?: string;
  purpose?: "WAKE_UP" | "NAP_WAKE" | "REMINDER";
  localDate?: string;
  cancelAllUpcoming?: boolean;
}

export interface RecordSleepTransitionPayload {
  sleepKind?: "MAIN_SLEEP" | "NAP" | "AUTO";
  sleepTimestampUtc?: number;
  durationHintMinutes?: number;
  alarmTriggerAtUtc?: number;
  eodMood?: number;
  eodStrain?: number;
  eodEnergy?: number;
  timezone?: string;
}

export interface RecordMorningCheckinPayload {
  wakeKind?: "MAIN_WAKE" | "NAP_WAKE";
  alarmId?: string;
  wakeTimestampUtc?: number;
  sleepQuality?: number;
  morningEnergy?: number;
  refreshedScore?: number;
  timezone?: string;
}

