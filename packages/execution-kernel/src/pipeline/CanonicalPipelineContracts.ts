/**
 * CanonicalPipelineContracts.ts
 * Phase 0 — Frozen TypeScript DTO contracts & pure normalization/presence operators
 * for the Unified Calculation Pipeline (V1.1).
 */

import {
  PROVENANCE_WEIGHTS,
  SLEEP_CONSTANTS,
  TASK_EFFORT_INTENSITY,
} from "./PipelineConstants";

export type SignalStatus =
  | "OBSERVED"
  | "ESTIMATED"
  | "LEARNED"
  | "PRIOR_DEFAULT"
  | "MISSING"
  | "INVALID";

export type ProvenanceSource =
  | "DIRECT_USER"
  | "WEARABLE"
  | "HYBRID"
  | "CONVERSATION_EXPLICIT"
  | "LEARNED_PERSONAL"
  | "LEARNED_BEHAVIORAL"
  | "ESTIMATED"
  | "PASSIVE_INFERENCE"
  | "PRIOR_DEFAULT"
  | "SYSTEM";

export interface SignalValue {
  value: number | null;
  status: SignalStatus;
  provenance: ProvenanceSource;
  confidence: number; // [0, 1]
  observedAtMs: number | null;
  rawScale?: 5 | 10 | 100 | "hours" | "minutes" | "boolean";
  rawValue?: number | boolean | null;
}

export interface WeightedInputItem {
  signal: SignalValue;
  weight: number;
}

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(1, Math.max(0, val));
}

export function clampRange(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function missingSignal(provenance: ProvenanceSource = "SYSTEM"): SignalValue {
  return {
    value: null,
    status: "MISSING",
    provenance,
    confidence: 0,
    observedAtMs: null,
  };
}

export function invalidSignal(
  rawValue: number | boolean | null | undefined,
  provenance: ProvenanceSource = "DIRECT_USER",
  observedAtMs: number | null = null
): SignalValue {
  return {
    value: null,
    status: "INVALID",
    provenance,
    confidence: 0,
    observedAtMs,
    rawValue: rawValue ?? null,
  };
}

/**
 * Canonical Presence-Weighted Average Operator W(...)
 * Strictly ignores MISSING and INVALID inputs and redistributes weights across present signals.
 * Never coerces missing data to zero.
 */
export function weightedPresenceAverage(
  items: WeightedInputItem[],
  outputProvenance: ProvenanceSource = "HYBRID"
): SignalValue {
  let totalDeclaredWeight = 0;
  let availableWeight = 0;
  let weightedValueSum = 0;
  let weightedConfSum = 0;
  let latestObservedAt: number | null = null;
  let allPriorOrMissing = true;
  let hasLearned = false;
  let hasEstimated = false;

  for (const item of items) {
    if (item.weight <= 0) continue;
    totalDeclaredWeight += item.weight;

    const sig = item.signal;
    if (
      sig.value === null ||
      !Number.isFinite(sig.value) ||
      sig.status === "MISSING" ||
      sig.status === "INVALID"
    ) {
      continue;
    }

    availableWeight += item.weight;
    weightedValueSum += item.weight * sig.value;
    weightedConfSum += item.weight * clamp01(sig.confidence);

    if (sig.observedAtMs !== null) {
      latestObservedAt =
        latestObservedAt === null ? sig.observedAtMs : Math.max(latestObservedAt, sig.observedAtMs);
    }

    if (sig.status !== "PRIOR_DEFAULT") {
      allPriorOrMissing = false;
    }
    if (sig.status === "LEARNED") hasLearned = true;
    if (sig.status === "ESTIMATED") hasEstimated = true;
  }

  if (availableWeight <= 0) {
    return missingSignal(outputProvenance);
  }

  const normalizedVal = weightedValueSum / availableWeight;
  const meanInputConf = weightedConfSum / availableWeight;
  const presenceFactor =
    totalDeclaredWeight > 0 ? Math.pow(availableWeight / totalDeclaredWeight, 0.25) : 1;

  const status: SignalStatus = allPriorOrMissing
    ? "PRIOR_DEFAULT"
    : hasEstimated
      ? "ESTIMATED"
      : hasLearned
        ? "LEARNED"
        : "OBSERVED";

  return {
    value: Number(normalizedVal.toFixed(4)),
    status,
    provenance: outputProvenance,
    confidence: Number(clamp01(meanInputConf * presenceFactor).toFixed(4)),
    observedAtMs: latestObservedAt,
  };
}

/**
 * Normalizes 1-5 (canonical) or 1-10 (legacy) ordinal ratings cleanly onto [0, 1].
 * Invalid or out-of-range inputs return status="INVALID" (never clamped/masked into valid observations).
 */
export function normalizeRatingSignal(
  raw: unknown,
  scale: 5 | 10,
  provenance: ProvenanceSource = "DIRECT_USER",
  observedAtMs: number | null = null,
  statusOverride?: "OBSERVED" | "ESTIMATED" | "CONVERSATION_EXPLICIT"
): SignalValue {
  if (raw === null || raw === undefined || raw === "") {
    return missingSignal(provenance);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1 || num > scale) {
    return invalidSignal(Number.isFinite(num) ? num : null, provenance, observedAtMs);
  }

  const norm = scale === 5 ? (num - 1) / 4 : (num - 1) / 9;
  const baseWeight = (PROVENANCE_WEIGHTS as Record<string, number>)[provenance] ?? 0.85;
  const effectiveStatus: SignalStatus =
    statusOverride === "ESTIMATED" || provenance === "ESTIMATED" || provenance === "PASSIVE_INFERENCE"
      ? "ESTIMATED"
      : "OBSERVED";

  return {
    value: Number(clamp01(norm).toFixed(4)),
    status: effectiveStatus,
    provenance,
    confidence: Number(clamp01(baseWeight).toFixed(4)),
    observedAtMs,
    rawScale: scale,
    rawValue: num,
  };
}

/**
 * Normalizes wearable 0-100 scores cleanly onto [0, 1].
 */
export function normalizeWearableScore(
  raw: unknown,
  observedAtMs: number | null = null
): SignalValue {
  if (raw === null || raw === undefined || raw === "") {
    return missingSignal("WEARABLE");
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return invalidSignal(Number.isFinite(num) ? num : null, "WEARABLE", observedAtMs);
  }
  return {
    value: Number((num / 100).toFixed(4)),
    status: "OBSERVED",
    provenance: "WEARABLE",
    confidence: PROVENANCE_WEIGHTS.WEARABLE,
    observedAtMs,
    rawScale: 100,
    rawValue: num,
  };
}

/**
 * Validates raw sleep duration hours in [1.0, 16.0] (preserving hour units before U-curve adequacy).
 */
export function validateSleepDurationHours(
  raw: unknown,
  provenance: ProvenanceSource = "DIRECT_USER",
  observedAtMs: number | null = null
): SignalValue {
  if (raw === null || raw === undefined || raw === "") {
    return missingSignal(provenance);
  }
  const num = Number(raw);
  if (
    !Number.isFinite(num) ||
    num < SLEEP_CONSTANTS.MIN_VALID_HOURS ||
    num > SLEEP_CONSTANTS.MAX_VALID_HOURS
  ) {
    return invalidSignal(Number.isFinite(num) ? num : null, provenance, observedAtMs);
  }
  return {
    value: Number(num.toFixed(2)),
    status: "OBSERVED",
    provenance,
    confidence: (PROVENANCE_WEIGHTS as Record<string, number>)[provenance] ?? 0.9,
    observedAtMs,
    rawScale: "hours",
    rawValue: num,
  };
}

/**
 * Normalizes task energy cost onto canonical 1-5 scale (remaps legacy >5 inputs via ceil(v/2)).
 */
export function coerceCanonicalTaskEnergyScale(raw: unknown): 1 | 2 | 3 | 4 | 5 | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1 || num > 10) return null;
  const scaled = num > 5 ? Math.ceil(num / 2) : Math.round(num);
  return clampRange(scaled, 1, 5) as 1 | 2 | 3 | 4 | 5;
}

export function computeTaskEffortPoints(
  energyCost: 1 | 2 | 3 | 4 | 5,
  durationMinutes: number
): number {
  const safeDuration = clampRange(durationMinutes, 5, 480);
  const intensity = TASK_EFFORT_INTENSITY[energyCost] ?? TASK_EFFORT_INTENSITY[3];
  return Number((intensity * (safeDuration / 30)).toFixed(3));
}

// ============================================================================
// DOWNSTREAM CANONICAL CONTRACTS
// ============================================================================

export interface TelemetryQualityReport {
  dayCoverage: number;       // C_days in [0, 1]
  fieldCompleteness: number; // C_fields in [0, 1]
  freshnessRetention: number; // R_fresh in [0, 1]
  freshnessDays: number;
  provenanceReliability: number; // R_prov in [0.25, 1]
  overallConfidence: number; // Q_telemetry in [0.05, 1.0]
  defects: {
    observedDaysCount: number;
    missingDaysCount: number;
    invalidReadingsCount: number;
    isSparse: boolean;
    isStale: boolean;
  };
}

export type BaselineMaturityTier =
  | "NEW_USER_PRIOR"
  | "ADAPTING"
  | "ESTABLISHED"
  | "MATURE";

export type BaselineDimensionKey =
  | "sleepHours"
  | "sleepMidpointMin"
  | "sleepQuality"
  | "energy"
  | "strain"
  | "mood"
  | "dailyTaskLoadPts";

export interface BaselineDimensionSummary {
  dimension: BaselineDimensionKey;
  priorValue: number;
  empiricalMean: number | null;
  blendedBaseline: number;
  recent14dMean: number | null;
  deltaRecentVsBaseline: number | null;
  alpha: number; // shrinkage weight n / (n + 21)
  validObservationsCount: number;
  maturity: BaselineMaturityTier;
  confidence: number;
}

export interface PersonalBaselineSnapshot {
  userId: string;
  computedAtMs: number;
  dimensions: Record<BaselineDimensionKey, BaselineDimensionSummary>;
}

export interface SleepRecoverySnapshot {
  durationHours: SignalValue;
  durationAdequacy: SignalValue;
  sleepQuality: SignalValue;
  sleepRegularity: SignalValue;
  recoveryScore: SignalValue;
  optimalTargetHours: number;
  circularMidpointMin: number | null;
  circularSdMin: number | null;
  isCatchupRecoveryNight: boolean;
  disclaimer: string;
}

export type EnergyCostSource =
  | "USER_EXPLICIT"
  | "LEARNED_PERSONAL"
  | "RESEARCH_HEURISTIC"
  | "LLM_PREDICTED";

export interface TaskEnergyEstimate {
  energyCost: 1 | 2 | 3 | 4 | 5;
  normalizedCost: number; // [0, 1]
  estimatedDuration: number;
  effortPoints: number;
  source: EnergyCostSource;
  archetypeKey: string;
  confidence: number;
  learnedObservationCount?: number;
}

export interface LearnedArchetypeStats {
  archetypeKey: string;
  categoryKey: string;
  durationBucket: "short" | "medium" | "deep";
  learnedCost: number;
  observationCount: number;
  m2VarianceAccum: number;
  standardDeviation: number;
  confidence: number;
  manualOverride: boolean;
  pendingOutlierValue?: number | null;
  lastObservedAtMs: number;
}

export interface CapacitySnapshot {
  acuteEnergy: SignalValue;
  recovery: SignalValue;
  strainReserve: SignalValue;
  baselineOffset: number;
  intraDayDrain: number;
  rawCapacity: number | null; // [0, 1] user-facing; null if all channels MISSING
  safeDivisor: number;        // max(0.05, rawCapacity ?? 0.55)
  effortBudgetPts: number;
  status: "PEAK" | "HEALTHY" | "MODERATE" | "LOW" | "DEPLETED" | "MISSING";
  confidence: number;
}

export interface DemandSnapshot {
  uniquePendingTaskCount: number;
  immediateEffortPts: number;
  nearHorizonEffortPts: number;
  scheduleDensityFactor: number;
  demandToCapacityRatio: number;
  demandScore: number; // [0, 1]
}

export type CanonicalGoalTensionStatus = "aligned" | "strained" | "conflicting" | "toxic";

export interface CanonicalGoalPressure {
  goalId: string;
  goalTitle: string;
  nature: "habitual_cadence" | "finite_deliverable";
  priority: "low" | "medium" | "high" | "critical";
  eligibility: "ACTIVE" | "PAUSED" | "ARCHIVED" | "COMPLETED";
  pressureScore: number; // 0..100
  normalizedPressure: number; // [0, 1]
  status: CanonicalGoalTensionStatus;
  trend: "rising" | "stable" | "falling";
  remainingEffortPoints: number;
  progressPercent: number;
  confidence: number;
  axes: {
    urgencyOrCadence: number;
    frictionOrSignalStrain: number;
    capacityMismatch: number;
    demandLoad: number;
    strategicConflict: number;
    momentum: number;
  };
  factors: string[];
  adaptations: string[];
  explanation: string;
}

export interface GlobalGoalPressureResult {
  globalPressureScore: number; // 0..100
  normalizedGlobalPressure: number; // [0, 1]
  weightedMeanPressure: number;
  rmsPressure: number;
  peakPressure: number;
  overloadExcess: number;
  mode: "idle" | "underutilized" | "stable" | "overloaded";
  activeGoalCount: number;
  highPressureGoalCount: number;
  perGoal: CanonicalGoalPressure[];
}

export interface CognitiveStateEstimateV2 {
  userId: string;
  timestamp: number;
  capacityReference: number | null;
  cognitiveLoad: SignalValue;
  strain: SignalValue;
  focusReadiness: SignalValue;
  mentalClarity: SignalValue;
  stateLabel: "DEEP_FOCUS" | "NORMAL" | "DEPLETED" | "OVERLOADED" | "FRAGMENTED" | "UNKNOWN";
  overallConfidence: number;
  validUntilMs: number;
  requiresCheckinPrompt: boolean;
  disclaimer: string;
}

export type CanonicalLifeState =
  | "Burnout"
  | "Recovery"
  | "HighMomentum"
  | "FocusedExecution"
  | "Stable"
  | "Stagnant"
  | "InsufficientData";

export interface LifeStateResultV3 {
  algorithmVersion: "3.0.0";
  state: CanonicalLifeState;
  candidateWinner: Exclude<CanonicalLifeState, "InsufficientData">;
  candidateScores: Record<Exclude<CanonicalLifeState, "InsufficientData">, number>;
  confidence: number;
  hysteresisHeld: boolean;
  consecutiveCandidateDays: number;
  previousCommittedState: CanonicalLifeState | null;
  evidence: string[];
  explanation: string;
  disclaimer: string;
}

export interface StateDailySnapshotDTO {
  userId: string;
  date: string;
  committedState: CanonicalLifeState;
  candidateState: Exclude<CanonicalLifeState, "InsufficientData">;
  confidence: number;
  hysteresisHeld: boolean;
  recoveryScore: number | null;
  capacityScore: number | null;
  demandScore: number;
  globalGoalPressure: number;
  focusReadiness: number | null;
  executionVelocity: number | null;
  habitConsistency: number | null;
  metrics: {
    sleepHours: number | null;
    sleepQuality: number | null;
    energy: number | null;
    strain: number | null;
    mood: number | null;
  };
}

export interface StateHistoryBlockDTO {
  id: string;
  userId: string;
  state: CanonicalLifeState;
  startDate: string;
  endDate: string | null;
  durationDays: number;
  reason: string;
  confidence: number;
  origin: "canonical" | "migrated_legacy_phase";
  legacyPhaseName?: string;
}

export interface LifeEraChapterDTO {
  eraId: string;
  userId: string;
  from: string;
  to: string | null;
  dominantState: CanonicalLifeState;
  direction: "up" | "down" | "chaotic" | "flat";
  volatility: number;
  stability: number;
  confidence: number;
  narrativeTitle: string;
  narrativeSubtitle: string;
  narrativeStory: string;
  stateBlockIds: string[];
}

export type CheckinSlotType = "morning_sleep_energy" | "energy_pulse" | "eod_mood_strain";

export type CheckinSlotStatus =
  | "PENDING"
  | "SENT"
  | "COMPLETED"
  | "SNOOZED"
  | "SKIPPED"
  | "SUPPRESSED"
  | "MISSED"
  | "CANCELLED_BY_RESCHEDULE";

export interface CheckinScheduleSlotDTO {
  slotId: string;
  slotIndex: number;
  type: CheckinSlotType;
  scheduledAtUtc: number;
  expiresAtUtc: number;
  status: CheckinSlotStatus;
  snoozeCount: number;
  completedAtUtc?: number | null;
  suppressedByEventId?: string | null;
  suppressReason?: string | null;
}

export interface SuppressionRecordDTO {
  eventId: string;
  sourceType: "morning_energy" | "manual_energy_log" | "chat_energy" | "task_energy_feedback";
  timestampUtc: number;
  windowStartUtc: number;
  windowEndUtc: number;
  suppressedSlotIds: string[];
}

export type SignalProvenance = ProvenanceSource;
export type PersonalBaseline = PersonalBaselineSnapshot;
export type SleepRecoveryResult = SleepRecoverySnapshot;

export interface DailyCheckinScheduleDTO {
  userId: string;
  date: string;
  timezone: string;
  wakeTimestampUtc: number;
  targetSleepUtc: number;
  wakingWindowMinutes: number;
  configuredCheckinCount: number;
  intervalMinutes: number;
  slots: CheckinScheduleSlotDTO[];
  suppressions: SuppressionRecordDTO[];
  dayClosed: boolean;
  autoClosed: boolean;
}
