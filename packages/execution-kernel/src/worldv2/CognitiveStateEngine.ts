/**
 * CognitiveStateEngine.ts
 * Probabilistic Cognitive & Mental State Estimation Engine (Phase 3).
 * 
 * Computes stress, energy, cognitive load, and focus readiness from multi-factor evidence bundles.
 * Enforces Constitutional Rule 8: Probabilistic evidence, confidence, provenance, and freshness.
 * Latency budget: < 10ms.
 */

import { Observation } from "../telemetry/Observation";
import { getLatestObservation } from "../telemetry/ObservationMapper";
import {
  CognitiveStateEstimate,
  CognitiveDimension,
  UserMicroCheckinInput,
  CognitiveProvenanceType,
} from "./contracts/CognitiveStateContracts";
import { IEvidenceProvenance } from "../telemetry/contracts/ObservationEventContracts";
import {
  CapacitySnapshot,
  DemandSnapshot,
  GlobalGoalPressureResult,
  SleepRecoveryResult,
  SignalValue,
  clamp01,
  weightedPresenceAverage,
} from "../pipeline/CanonicalPipelineContracts";

export interface EvaluateCognitiveStateInput {
  userId: string;
  observations: Observation[];
  currentTime?: number;
  recentMicroCheckin?: UserMicroCheckinInput | null;
  capacity?: CapacitySnapshot | null;
  demand?: DemandSnapshot | null;
  globalPressure?: GlobalGoalPressureResult | null;
  sleepRecovery?: SleepRecoveryResult | null;
  personalReadinessBias?: number | null;
}

export class CognitiveStateEngine {
  private static instance: CognitiveStateEngine;
  private static readonly VALIDITY_WINDOW_MS = 4 * 60 * 60 * 1000; // 4 Hours TTL [POLICY DEFAULT]
  private static readonly CONFIDENCE_THRESHOLD_CHECKIN = 0.70; // [POLICY DEFAULT]

  static getInstance(): CognitiveStateEngine {
    if (!CognitiveStateEngine.instance) {
      CognitiveStateEngine.instance = new CognitiveStateEngine();
    }
    return CognitiveStateEngine.instance;
  }

  /**
   * Evaluates current cognitive and mental state from available passive observations
   * and optional user micro-checkins.
   */
  public evaluate(input: EvaluateCognitiveStateInput): CognitiveStateEstimate {
    const {
      userId,
      observations = [],
      currentTime = Date.now(),
      recentMicroCheckin,
      capacity,
      demand,
      globalPressure,
      sleepRecovery,
      personalReadinessBias = 0,
    } = input;

    // Filter observations within 24-hour observation lookback window
    const lookback24h = currentTime - 24 * 60 * 60 * 1000;
    const recentObs = observations.filter((o) => o.timestamp >= lookback24h && o.timestamp <= currentTime);

    // 1. Separate evidence by domain
    const sleepObs = recentObs.filter((o) =>
      o.type === "SleepDurationHours" || o.type === "SleepDeprivation" || o.type === "SleepRecoveryScore" || o.type === "SleepQuality" || o.type === "SleepRegularity"
    );
    const scheduleObs = recentObs.filter((o) =>
      o.type === "ScheduleDensity" || o.type === "CalendarFragmentation" || o.type === "DeepWorkWindow"
    );
    const stressObs = recentObs.filter((o) =>
      o.type === "HighPhysiologicalStress" || o.type === "EnergyDeficit" || o.type === "MorningEnergy" || o.type === "CheckinEnergy" || o.type === "FocusLevel"
    );
    const taskObs = recentObs.filter((o) =>
      o.type === "TaskExecutionVelocity" || o.type === "CadenceDrift"
    );

    // Detect distinct observational sources present
    const hasWearableEvidence = sleepObs.length > 0 || stressObs.some((o) => o.ownership?.sourceCollection === "wearable_telemetry");
    const hasCalendarEvidence = scheduleObs.length > 0;
    const hasTaskEvidence = taskObs.length > 0;

    // Domain presence count (0 to 3)
    let domainCount = 0;
    if (hasWearableEvidence) domainCount++;
    if (hasCalendarEvidence) domainCount++;
    if (hasTaskEvidence) domainCount++;

    // Calculate base epistemic confidence
    let baseConfidence = 0.10; // Default when zero passive evidence
    if (domainCount === 3) baseConfidence = 0.90;
    else if (domainCount === 2) baseConfidence = 0.78;
    else if (domainCount === 1) baseConfidence = 0.60;

    // Outlier rejection for wearable sleep data (use newest valid reading)
    const latestSleepDurationObs = getLatestObservation(sleepObs, "SleepDurationHours");
    const latestSleepRecObs = getLatestObservation(sleepObs, "SleepRecoveryScore");
    const latestSleepDeprObs = getLatestObservation(sleepObs, "SleepDeprivation");
    const latestSleepRegObs = getLatestObservation(sleepObs, "SleepRegularity");

    let validSleepDuration: number | null = null;
    if (latestSleepDurationObs) {
      if (latestSleepDurationObs.rawValue >= 1.0 && latestSleepDurationObs.rawValue <= 16.0) {
        validSleepDuration = latestSleepDurationObs.rawValue;
      } else {
        baseConfidence = Math.max(0.20, baseConfidence - 0.20);
      }
    }
    const sleepRecoveryScore: number | null =
      sleepRecovery?.recoveryScore?.value ??
      (latestSleepRecObs ? latestSleepRecObs.normalizedValue : latestSleepDeprObs ? clamp01(1 - latestSleepDeprObs.normalizedValue) : null);

    // Schedule metrics — ALWAYS pick newest observation in 24h window (recency fix)
    const densityObs = getLatestObservation(scheduleObs, "ScheduleDensity");
    const fragObs = getLatestObservation(scheduleObs, "CalendarFragmentation");
    const deepWorkObs = getLatestObservation(scheduleObs, "DeepWorkWindow");

    const scheduleDensity = densityObs ? densityObs.normalizedValue : 0.25;
    const calendarFragObs = fragObs ? fragObs.normalizedValue : null;
    const deepWorkCapacity = deepWorkObs ? deepWorkObs.normalizedValue : 0.50;

    // Task velocity metric (newest)
    const taskVelocityObs = getLatestObservation(taskObs, "TaskExecutionVelocity");
    const taskVelocity = taskVelocityObs ? taskVelocityObs.normalizedValue : 0.50;

    // Physiological stress / strain (newest)
    const physStressObs = getLatestObservation(stressObs, "HighPhysiologicalStress");
    const physStress = physStressObs ? physStressObs.normalizedValue : 0.30;

    const focusObs = getLatestObservation(stressObs, "FocusLevel");

    const toSig = (val: number | null | undefined, conf = 0.8): SignalValue =>
      typeof val === "number" && Number.isFinite(val)
        ? { value: clamp01(val), status: "OBSERVED", provenance: "PASSIVE_INFERENCE", confidence: conf, observedAtMs: currentTime }
        : { value: null, status: "MISSING", provenance: "PASSIVE_INFERENCE", confidence: 0, observedAtMs: currentTime };

    // --- ESTIMATE COMPUTATIONS ---

    // 1. Cognitive Load
    const loadResult = weightedPresenceAverage([
      { signal: toSig(densityObs?.normalizedValue ?? (scheduleObs.length === 0 ? 0.25 : null)), weight: 0.35 },
      { signal: toSig(calendarFragObs ?? (scheduleObs.length === 0 ? 0.20 : null)), weight: 0.25 },
      { signal: toSig(demand?.demandScore ?? (taskVelocityObs ? taskVelocity : null)), weight: 0.25 },
      { signal: toSig(taskVelocityObs ? taskVelocity * 0.5 : 0.15), weight: 0.15 },
    ]);
    const cognitiveLoadEstimate = Number((loadResult.value ?? 0.25).toFixed(3));
    const cognitiveLoadFactors: string[] = [];
    if (scheduleDensity > 0.5) cognitiveLoadFactors.push("High Meeting Density");
    if ((calendarFragObs ?? 0) > 0.4) cognitiveLoadFactors.push("Fragmented Schedule");
    if (taskVelocity > 0.7 || (demand?.demandScore ?? 0) > 0.7) cognitiveLoadFactors.push("High Task Volume");

    // 2. Strain (stored in `stress` for contract compatibility)
    const sleepDeficitFactor =
      sleepRecoveryScore !== null
        ? clamp01(1 - sleepRecoveryScore)
        : validSleepDuration !== null
          ? Math.max(0.0, (8.0 - validSleepDuration) / 8.0)
          : 0.3;
    const strainResult = weightedPresenceAverage([
      { signal: toSig(physStressObs ? physStress : 0.30), weight: 0.45 },
      { signal: toSig(sleepDeficitFactor), weight: 0.25 },
      { signal: toSig(globalPressure?.normalizedGlobalPressure ?? null), weight: 0.20 },
      { signal: toSig(densityObs ? scheduleDensity : 0.25), weight: 0.10 },
    ]);
    let stressEstimate = Number((strainResult.value ?? 0.30).toFixed(3));
    const stressFactors: string[] = [];
    if (physStress > 0.5) stressFactors.push("Elevated Heart Rate / Strain");
    if (scheduleDensity > 0.5) stressFactors.push("Heavy Schedule");
    if (sleepDeficitFactor > 0.3) stressFactors.push("Sleep Deficit");

    // 3. Energy — Read canonical Capacity.raw when provided (single source of truth)
    let energyEstimate: number;
    const energyFactors: string[] = [];
    if (capacity && typeof capacity.rawCapacity === "number") {
      energyEstimate = Number(clamp01(capacity.rawCapacity).toFixed(3));
      if (energyEstimate >= 0.65) energyFactors.push("Canonical Capacity Ready");
      else if (energyEstimate < 0.35) energyFactors.push("Low Canonical Capacity");
    } else {
      let energyBase = 0.5;
      if (validSleepDuration !== null) {
        const sleepRatio = Math.min(1.0, validSleepDuration / 8.0);
        const recoveryRatio = sleepRecoveryScore !== null ? sleepRecoveryScore : sleepRatio;
        energyBase = (sleepRatio * 0.6) + (recoveryRatio * 0.4);
      } else if (sleepRecoveryScore !== null) {
        energyBase = sleepRecoveryScore;
      }
      const energyPenalty = (scheduleDensity * 0.2) + (physStress * 0.1);
      energyEstimate = Number(Math.min(1.0, Math.max(0.0, energyBase - energyPenalty)).toFixed(3));
      if (validSleepDuration !== null && validSleepDuration >= 7.0) energyFactors.push("Sufficient Sleep");
      if (validSleepDuration !== null && validSleepDuration < 6.0) energyFactors.push("Short Sleep");
      if (sleepRecoveryScore !== null && sleepRecoveryScore > 0.7) energyFactors.push("High Sleep Quality");
    }

    // Incorporate User Micro-Checkin if active and fresh (< 6 hours old)
    // Live subjective feeling ALWAYS calibrates energy even when canonical capacity is present!
    let provenance: CognitiveProvenanceType = "PASSIVE_INFERENCE";
    if (recentMicroCheckin && (currentTime - recentMicroCheckin.timestamp) < 6 * 3600 * 1000) {
      provenance = "HYBRID";
      const ageHours = Math.max(0, (currentTime - recentMicroCheckin.timestamp) / 3600_000);
      if (recentMicroCheckin.perceivedEnergy !== undefined) {
        const liveWeight = ageHours <= 2 ? 0.65 : ageHours <= 4 ? 0.50 : 0.35;
        const effectiveWeight = capacity ? liveWeight * 0.85 : 0.70;
        energyEstimate = Number(
          clamp01(energyEstimate * (1 - effectiveWeight) + recentMicroCheckin.perceivedEnergy * effectiveWeight).toFixed(3)
        );
        energyFactors.push("User Micro-Checkin Calibration");
      }
      if (recentMicroCheckin.perceivedStress !== undefined) {
        stressEstimate = Number((stressEstimate * 0.3 + recentMicroCheckin.perceivedStress * 0.7).toFixed(3));
        stressFactors.push("User Micro-Checkin Calibration");
      }
      baseConfidence = Math.min(1.0, baseConfidence + 0.20);
    }

    // 4. Focus Readiness (with bounded EWMA personal calibration offset [-0.15, +0.15])
    const focusResult = weightedPresenceAverage([
      { signal: toSig(energyEstimate), weight: 0.40 },
      { signal: toSig(deepWorkObs ? deepWorkCapacity : 0.50), weight: 0.25 },
      { signal: toSig(1.0 - cognitiveLoadEstimate), weight: 0.20 },
      { signal: toSig(1.0 - stressEstimate), weight: 0.15 },
    ]);
    const boundedBias =
      typeof personalReadinessBias === "number" && Number.isFinite(personalReadinessBias)
        ? Math.max(-0.15, Math.min(0.15, personalReadinessBias))
        : 0;
    const focusReadinessEstimate = Number(clamp01((focusResult.value ?? 0.5) + boundedBias).toFixed(3));
    const focusFactors: string[] = [];
    if (energyEstimate > 0.65) focusFactors.push("High Energy");
    if (deepWorkCapacity > 0.6) focusFactors.push("Available Deep Work Blocks");
    if (cognitiveLoadEstimate > 0.6) focusFactors.push("Limited by Cognitive Load");

    // 5. Mental Clarity (direct focus self-report + sleep regularity + unfragmented calendar)
    const clarityResult = weightedPresenceAverage([
      { signal: toSig(calendarFragObs !== null ? 1 - calendarFragObs : null), weight: 0.45 },
      { signal: toSig(focusObs?.normalizedValue ?? null), weight: 0.35 },
      { signal: toSig(sleepRecovery?.sleepRegularity?.value ?? latestSleepRegObs?.normalizedValue ?? null), weight: 0.20 },
    ]);
    const mentalClarityEstimate = Number((clarityResult.value ?? focusReadinessEstimate).toFixed(3));
    const clarityFactors: string[] = [];
    if (focusObs && focusObs.normalizedValue >= 0.7) clarityFactors.push("High Self-Reported Focus");
    if ((sleepRecovery?.sleepRegularity?.value ?? 0) >= 0.75) clarityFactors.push("Consistent Sleep Schedule");

    // Assemble evidence provenance list
    const evidenceBundle: IEvidenceProvenance[] = recentObs.map((o) => ({
      source: (o.ownership?.sourceCollection === "calendar_events"
        ? "calendar"
        : o.ownership?.sourceCollection === "wearable_telemetry"
          ? "wearable"
          : o.ownership?.sourceCollection === "tasks"
            ? "tasks"
            : "manual") as any,
      sourceId: o.ownership?.sourceEntityId || o.id,
      subsystem: o.ownership?.originatingSubsystem || "CognitiveStateEngine",
      extractedAt: o.generatedAt,
      fingerprint: o.id,
    }));

    const buildDimension = (est: number, factors: string[]): CognitiveDimension => ({
      estimate: est,
      confidence: Number(baseConfidence.toFixed(2)),
      evidenceBundle,
      primaryFactors: factors,
    });

    const hasCapacityEvidence = capacity !== null && capacity !== undefined && capacity.rawCapacity !== null;
    const hasSleepEvidence =
      sleepRecovery !== null &&
      sleepRecovery !== undefined &&
      sleepRecovery.recoveryScore?.value !== null &&
      sleepRecovery.recoveryScore?.value !== undefined;
    const hasAnyEvidence =
      recentObs.length > 0 || hasCapacityEvidence || hasSleepEvidence || Boolean(recentMicroCheckin);
    const requiresMicroCheckin = baseConfidence < CognitiveStateEngine.CONFIDENCE_THRESHOLD_CHECKIN;

    let checkinPrompt: string | undefined;
    if (requiresMicroCheckin) {
      checkinPrompt = energyEstimate < 0.4
        ? "You might be feeling fatigued today based on available data. How is your energy right now?"
        : "How is your focus capacity feeling today?";
    }

    return {
      userId,
      timestamp: currentTime,
      stress: buildDimension(stressEstimate, stressFactors),
      energy: buildDimension(energyEstimate, energyFactors),
      cognitiveLoad: buildDimension(cognitiveLoadEstimate, cognitiveLoadFactors),
      focusReadiness: buildDimension(focusReadinessEstimate, focusFactors),
      mentalClarity: buildDimension(mentalClarityEstimate, clarityFactors),
      capacityReference: capacity?.rawCapacity ?? null,
      evidenceEvaluationStatus: hasAnyEvidence ? "SUFFICIENT_EVIDENCE" : "INSUFFICIENT_EVIDENCE",
      provenance,
      temporalValidity: {
        validFrom: currentTime,
        validUntil: currentTime + CognitiveStateEngine.VALIDITY_WINDOW_MS,
        freshnessTimestamp: currentTime,
      },
      requiresMicroCheckin,
      checkinPrompt,
      disclaimer: "Operational readiness estimate only; not a medical assessment.",
    };
  }
}
