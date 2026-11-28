/**
 * SleepRecoveryEngine.ts
 * Phase 1 — Pure canonical sleep adequacy, quality smoothing, circular regularity,
 * and strain-free sleep recovery modeling.
 *
 * Strictly zero-free imputation: missing inputs are omitted and reweighted by W(...).
 * Catch-up recovery guard prevents penalizing restorative long sleep immediately after deficit.
 */

import { SLEEP_CONSTANTS } from "../pipeline/PipelineConstants";
import {
  PersonalBaselineSnapshot,
  ProvenanceSource,
  SignalValue,
  SleepRecoverySnapshot,
  clamp01,
  clampRange,
  missingSignal,
  normalizeRatingSignal,
  normalizeWearableScore,
  validateSleepDurationHours,
  weightedPresenceAverage,
} from "../pipeline/CanonicalPipelineContracts";

export interface NightSleepRecord {
  date: string; // YYYY-MM-DD ascending
  observedAtMs: number;
  hours?: number | null;
  qualityRaw?: number | null;
  qualityScale?: 5 | 10 | 100;
  sleepTime?: string | null; // "HH:MM"
  wakeTime?: string | null;  // "HH:MM"
  provenance?: ProvenanceSource;
}

const MS_PER_DAY = 86_400_000;
const MINUTES_PER_DAY = 1440;
const TWO_PI = Math.PI * 2;

export function parseClockToMinutes(clock: string | null | undefined): number | null {
  if (!clock || typeof clock !== "string") return null;
  const match = clock.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function computeSleepMidpointMinutes(
  sleepTime?: string | null,
  wakeTime?: string | null,
  durationHours?: number | null
): number | null {
  const sMin = parseClockToMinutes(sleepTime);
  const wMin = parseClockToMinutes(wakeTime);

  if (sMin !== null && wMin !== null) {
    const dur = wMin >= sMin ? wMin - sMin : MINUTES_PER_DAY - sMin + wMin;
    if (dur < 60 || dur > 960) return null;
    return (sMin + dur / 2) % MINUTES_PER_DAY;
  }

  if (sMin !== null && durationHours !== null && durationHours !== undefined) {
    if (durationHours < SLEEP_CONSTANTS.MIN_VALID_HOURS || durationHours > SLEEP_CONSTANTS.MAX_VALID_HOURS) {
      return null;
    }
    return (sMin + (durationHours * 60) / 2) % MINUTES_PER_DAY;
  }

  if (wMin !== null && durationHours !== null && durationHours !== undefined) {
    if (durationHours < SLEEP_CONSTANTS.MIN_VALID_HOURS || durationHours > SLEEP_CONSTANTS.MAX_VALID_HOURS) {
      return null;
    }
    const mid = (wMin - (durationHours * 60) / 2) % MINUTES_PER_DAY;
    return mid < 0 ? mid + MINUTES_PER_DAY : mid;
  }

  return null;
}

function circularAbsDiffMinutes(a: number, b: number): number {
  const d = Math.abs((((a - b) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY);
  return Math.min(d, MINUTES_PER_DAY - d);
}

function normalizeNightQuality(rec: NightSleepRecord): SignalValue {
  if (rec.qualityRaw === null || rec.qualityRaw === undefined) {
    return missingSignal(rec.provenance ?? "DIRECT_USER");
  }
  const scale = rec.qualityScale ?? (rec.provenance === "WEARABLE" ? 100 : 5);
  if (scale === 100) {
    return normalizeWearableScore(rec.qualityRaw, rec.observedAtMs);
  }
  return normalizeRatingSignal(
    rec.qualityRaw,
    scale,
    rec.provenance ?? "DIRECT_USER",
    rec.observedAtMs
  );
}

export class SleepRecoveryEngine {
  public computeDurationAdequacyForNight(
    hours: number,
    optimalTargetHours: number,
    previousNightHours: number | null
  ): { adequacy: number; isCatchupNight: boolean } {
    if (hours <= optimalTargetHours) {
      const denom = Math.max(0.5, optimalTargetHours - SLEEP_CONSTANTS.SHORT_SLEEP_FLOOR_HOURS);
      const u = clamp01((hours - SLEEP_CONSTANTS.SHORT_SLEEP_FLOOR_HOURS) / denom);
      return {
        adequacy: Number(clamp01(Math.pow(u, SLEEP_CONSTANTS.SHORT_SLEEP_EXPONENT)).toFixed(4)),
        isCatchupNight: false,
      };
    }

    const overshoot = hours - optimalTargetHours;
    if (overshoot <= SLEEP_CONSTANTS.LONG_SLEEP_TOLERANCE_HOURS) {
      return { adequacy: 1.0, isCatchupNight: false };
    }

    // Catch-up recovery guard: preceding deficit >= 0.75h protects restorative oversleep
    const prevDeficit =
      previousNightHours !== null ? optimalTargetHours - previousNightHours : 0;
    if (
      prevDeficit >= SLEEP_CONSTANTS.RECOVERY_CATCHUP_PREV_DEFICIT_HOURS &&
      overshoot <= SLEEP_CONSTANTS.LONG_SLEEP_MAX_OVERSHOOT + 0.5
    ) {
      return {
        adequacy: SLEEP_CONSTANTS.RECOVERY_CATCHUP_SCORE,
        isCatchupNight: true,
      };
    }

    const overshootAboveTolerance = overshoot - SLEEP_CONSTANTS.LONG_SLEEP_TOLERANCE_HOURS;
    const rawPenalty =
      1.0 -
      SLEEP_CONSTANTS.LONG_SLEEP_PENALTY_SLOPE *
        Math.min(overshootAboveTolerance, SLEEP_CONSTANTS.LONG_SLEEP_MAX_OVERSHOOT);
    return {
      adequacy: Number(Math.max(SLEEP_CONSTANTS.LONG_SLEEP_MIN_ADEQUACY, rawPenalty).toFixed(4)),
      isCatchupNight: false,
    };
  }

  public compute(
    records: NightSleepRecord[],
    referenceTimestampMs: number,
    baseline?: PersonalBaselineSnapshot | null
  ): SleepRecoverySnapshot {
    const sorted = [...records]
      .filter((r) => r.observedAtMs <= referenceTimestampMs)
      .sort((a, b) => a.observedAtMs - b.observedAtMs);

    const baselineSleepDim = baseline?.dimensions.sleepHours;
    const optimalTargetHours = Number(
      clampRange(
        baselineSleepDim && baselineSleepDim.validObservationsCount >= 5
          ? baselineSleepDim.blendedBaseline
          : SLEEP_CONSTANTS.DEFAULT_OPTIMAL_HOURS,
        SLEEP_CONSTANTS.OPTIMAL_MIN_HOURS,
        SLEEP_CONSTANTS.OPTIMAL_MAX_HOURS
      ).toFixed(2)
    );

    const window7dStart = referenceTimestampMs - 7 * MS_PER_DAY;
    const window14dStart = referenceTimestampMs - 14 * MS_PER_DAY;

    // Validate hours per night and compute duration adequacy series
    const validHourRecords: Array<{
      rec: NightSleepRecord;
      hoursSig: SignalValue;
      adequacy: number;
      isCatchup: boolean;
    }> = [];

    let prevValidHours: number | null = null;
    for (const rec of sorted) {
      const hoursSig = validateSleepDurationHours(
        rec.hours,
        rec.provenance ?? "DIRECT_USER",
        rec.observedAtMs
      );
      if (hoursSig.value !== null && hoursSig.status === "OBSERVED") {
        const { adequacy, isCatchupNight } = this.computeDurationAdequacyForNight(
          hoursSig.value,
          optimalTargetHours,
          prevValidHours
        );
        validHourRecords.push({ rec, hoursSig, adequacy, isCatchup: isCatchupNight });
        prevValidHours = hoursSig.value;
      }
    }

    const latestHourEntry =
      validHourRecords.length > 0 ? validHourRecords[validHourRecords.length - 1] : null;
    const isLatestNight =
      latestHourEntry !== null &&
      referenceTimestampMs - latestHourEntry.rec.observedAtMs <= 2.5 * MS_PER_DAY;

    const durationHoursSig: SignalValue = isLatestNight
      ? latestHourEntry!.hoursSig
      : sorted.length > 0
      ? validateSleepDurationHours(
          sorted[sorted.length - 1].hours,
          sorted[sorted.length - 1].provenance ?? "DIRECT_USER",
          sorted[sorted.length - 1].observedAtMs
        )
      : missingSignal("DIRECT_USER");

    const latestNightAdequacySig: SignalValue =
      isLatestNight && latestHourEntry
        ? {
            value: latestHourEntry.adequacy,
            status: "OBSERVED",
            provenance: latestHourEntry.hoursSig.provenance,
            confidence: latestHourEntry.hoursSig.confidence,
            observedAtMs: latestHourEntry.hoursSig.observedAtMs,
          }
        : missingSignal("DIRECT_USER");

    // 7d smoothed adequacy (half-life = 3d)
    const recent7dHours = validHourRecords.filter((e) => e.rec.observedAtMs >= window7dStart);
    let smoothedAdequacySig: SignalValue = missingSignal("HYBRID");
    if (recent7dHours.length > 0) {
      const lambda = Math.LN2 / SLEEP_CONSTANTS.SMOOTHING_HALF_LIFE_DAYS;
      let wSum = 0;
      let aSum = 0;
      let cSum = 0;
      let latestObs = 0;
      for (const e of recent7dHours) {
        const ageDays = Math.max(0, (referenceTimestampMs - e.rec.observedAtMs) / MS_PER_DAY);
        const w = Math.exp(-lambda * ageDays);
        wSum += w;
        aSum += w * e.adequacy;
        cSum += w * e.hoursSig.confidence;
        latestObs = Math.max(latestObs, e.rec.observedAtMs);
      }
      smoothedAdequacySig = {
        value: Number(clamp01(aSum / wSum).toFixed(4)),
        status: "OBSERVED",
        provenance: "HYBRID",
        confidence: Number(clamp01((cSum / wSum) * Math.min(1, recent7dHours.length / 4)).toFixed(4)),
        observedAtMs: latestObs,
      };
    }

    const durationAdequacy = weightedPresenceAverage(
      [
        { signal: latestNightAdequacySig, weight: SLEEP_CONSTANTS.NIGHT_WEIGHT },
        { signal: smoothedAdequacySig, weight: SLEEP_CONSTANTS.SMOOTH_7D_WEIGHT },
      ],
      "HYBRID"
    );

    // Quality night + 7d smoothed
    const validQualities = sorted
      .map((rec) => ({ rec, sig: normalizeNightQuality(rec) }))
      .filter((x) => x.sig.value !== null && x.sig.status === "OBSERVED");

    const latestQual = validQualities.length > 0 ? validQualities[validQualities.length - 1] : null;
    const isLatestQualRecent =
      latestQual !== null && referenceTimestampMs - latestQual.rec.observedAtMs <= 2.5 * MS_PER_DAY;
    const nightQualSig = isLatestQualRecent ? latestQual!.sig : missingSignal("DIRECT_USER");

    const recent7dQual = validQualities.filter((q) => q.rec.observedAtMs >= window7dStart);
    let smoothedQualSig: SignalValue = missingSignal("HYBRID");
    if (recent7dQual.length > 0) {
      const lambda = Math.LN2 / SLEEP_CONSTANTS.SMOOTHING_HALF_LIFE_DAYS;
      let wSum = 0;
      let qSum = 0;
      let cSum = 0;
      let latestObs = 0;
      for (const q of recent7dQual) {
        const ageDays = Math.max(0, (referenceTimestampMs - q.rec.observedAtMs) / MS_PER_DAY);
        const w = Math.exp(-lambda * ageDays);
        wSum += w;
        qSum += w * (q.sig.value ?? 0);
        cSum += w * q.sig.confidence;
        latestObs = Math.max(latestObs, q.rec.observedAtMs);
      }
      smoothedQualSig = {
        value: Number(clamp01(qSum / wSum).toFixed(4)),
        status: "OBSERVED",
        provenance: "HYBRID",
        confidence: Number(clamp01((cSum / wSum) * Math.min(1, recent7dQual.length / 4)).toFixed(4)),
        observedAtMs: latestObs,
      };
    }

    const sleepQuality = weightedPresenceAverage(
      [
        { signal: nightQualSig, weight: SLEEP_CONSTANTS.QUALITY_NIGHT_WEIGHT },
        { signal: smoothedQualSig, weight: SLEEP_CONSTANTS.QUALITY_7D_WEIGHT },
      ],
      "HYBRID"
    );

    // Circular sleep midpoint & regularity across recent 14d
    const midpointEntries = sorted
      .filter((r) => r.observedAtMs >= window14dStart)
      .map((r) => ({
        rec: r,
        midpointMin: computeSleepMidpointMinutes(r.sleepTime, r.wakeTime, r.hours),
      }))
      .filter((x): x is { rec: NightSleepRecord; midpointMin: number } => x.midpointMin !== null);

    let circularMidpointMin: number | null = null;
    let circularSdMin: number | null = null;
    let sleepRegularity: SignalValue = missingSignal("SYSTEM");

    if (midpointEntries.length >= SLEEP_CONSTANTS.MIN_REGULARITY_NIGHTS) {
      let sinSum = 0;
      let cosSum = 0;
      for (const m of midpointEntries) {
        const theta = TWO_PI * (m.midpointMin / MINUTES_PER_DAY);
        sinSum += Math.sin(theta);
        cosSum += Math.cos(theta);
      }
      const n = midpointEntries.length;
      const meanSin = sinSum / n;
      const meanCos = cosSum / n;
      const rLen = Math.min(1, Math.max(1e-9, Math.hypot(meanSin, meanCos)));
      let meanAngle = Math.atan2(meanSin, meanCos);
      if (meanAngle < 0) meanAngle += TWO_PI;

      circularMidpointMin = Number(((meanAngle / TWO_PI) * MINUTES_PER_DAY).toFixed(2));
      const sdRad = Math.sqrt(Math.max(0, -2 * Math.log(rLen)));
      circularSdMin = Number(((MINUTES_PER_DAY / TWO_PI) * sdRad).toFixed(2));

      const latestMid = midpointEntries[midpointEntries.length - 1];
      const baselineMid = baseline?.dimensions.sleepMidpointMin.blendedBaseline ?? circularMidpointMin;
      const baseDiff = circularAbsDiffMinutes(latestMid.midpointMin, baselineMid);

      const weightedIrregularityMin =
        SLEEP_CONSTANTS.REGULARITY_SD_WEIGHT * circularSdMin +
        SLEEP_CONSTANTS.REGULARITY_BASE_DIFF_WEIGHT * baseDiff;

      const regVal = clamp01(1 - weightedIrregularityMin / SLEEP_CONSTANTS.REGULARITY_SCALE_MINUTES);
      const regConf = clampRange(0.45 + 0.5 * Math.min(1, n / 10), 0.45, 0.95);

      sleepRegularity = {
        value: Number(regVal.toFixed(4)),
        status: "OBSERVED",
        provenance: "HYBRID",
        confidence: Number(regConf.toFixed(4)),
        observedAtMs: latestMid.rec.observedAtMs,
      };
    }

    // Canonical Recovery (zero strain penalty; W(...) reweights present channels)
    const recoveryScore = weightedPresenceAverage(
      [
        { signal: durationAdequacy, weight: SLEEP_CONSTANTS.RECOVERY_WEIGHTS.DURATION },
        { signal: sleepQuality, weight: SLEEP_CONSTANTS.RECOVERY_WEIGHTS.QUALITY },
        { signal: sleepRegularity, weight: SLEEP_CONSTANTS.RECOVERY_WEIGHTS.REGULARITY },
      ],
      "HYBRID"
    );

    return {
      durationHours: durationHoursSig,
      durationAdequacy,
      sleepQuality,
      sleepRegularity,
      recoveryScore,
      optimalTargetHours,
      circularMidpointMin,
      circularSdMin,
      isCatchupRecoveryNight: Boolean(isLatestNight && latestHourEntry?.isCatchup),
      disclaimer:
        "Sleep recovery metrics are adaptive self-tracking heuristics and do not represent clinical sleep diagnoses.",
    };
  }
}

export const sleepRecoveryEngine = new SleepRecoveryEngine();
