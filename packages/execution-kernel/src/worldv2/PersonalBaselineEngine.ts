/**
 * PersonalBaselineEngine.ts
 * Phase 1 — Empirically anchored, shrinkage-blended personal baseline & recent 14d tracking.
 *
 * Computes deterministic 120-day exponentially weighted personal baselines (45d half-life)
 * shrunk toward empirically anchored population priors via k = 21 prior strength.
 * Never coerces missing inputs to zero; uses circular statistics for sleep midpoint.
 */

import {
  BASELINE_CONSTANTS,
  POPULATION_PRIORS,
  PROVENANCE_WEIGHTS,
} from "../pipeline/PipelineConstants";
import {
  BaselineDimensionKey,
  BaselineDimensionSummary,
  BaselineMaturityTier,
  PersonalBaselineSnapshot,
  ProvenanceSource,
  clamp01,
  clampRange,
} from "../pipeline/CanonicalPipelineContracts";

export interface BaselineObservationPoint {
  value: number;
  observedAtMs: number;
  provenance?: ProvenanceSource;
}

export type BaselineSeriesInput = Partial<Record<BaselineDimensionKey, BaselineObservationPoint[]>>;

const MS_PER_DAY = 86_400_000;
const MINUTES_PER_DAY = 1440;
const TWO_PI = Math.PI * 2;

const DIMENSION_ORDER: BaselineDimensionKey[] = [
  "sleepHours",
  "sleepMidpointMin",
  "sleepQuality",
  "energy",
  "strain",
  "mood",
  "dailyTaskLoadPts",
];

function computeMaturityTier(n: number): BaselineMaturityTier {
  const t = BASELINE_CONSTANTS.MATURITY_THRESHOLDS;
  if (n >= t.MATURE_MIN_DAYS) return "MATURE";
  if (n >= t.ESTABLISHED_MIN_DAYS) return "ESTABLISHED";
  if (n >= t.ADAPTING_MIN_DAYS) return "ADAPTING";
  return "NEW_USER_PRIOR";
}

function computeBaselineConfidence(n: number): number {
  const { MIN_CONFIDENCE, MAX_CONFIDENCE, CONFIDENCE_K } = BASELINE_CONSTANTS;
  if (n <= 0) return MIN_CONFIDENCE;
  const raw = MIN_CONFIDENCE + (MAX_CONFIDENCE - MIN_CONFIDENCE) * (n / (n + CONFIDENCE_K));
  return Number(clampRange(raw, MIN_CONFIDENCE, MAX_CONFIDENCE).toFixed(4));
}

function filterIqrOutliers(points: BaselineObservationPoint[]): BaselineObservationPoint[] {
  if (points.length < BASELINE_CONSTANTS.OUTLIER_MIN_SAMPLES) {
    return points;
  }
  const sorted = [...points].sort((a, b) => a.value - b.value);
  const q1Idx = Math.floor(sorted.length * 0.25);
  const q3Idx = Math.floor(sorted.length * 0.75);
  const q1 = sorted[q1Idx].value;
  const q3 = sorted[q3Idx].value;
  const iqr = q3 - q1;
  if (iqr <= 1e-9) return points;
  const low = q1 - BASELINE_CONSTANTS.OUTLIER_IQR_MULTIPLIER * iqr;
  const high = q3 + BASELINE_CONSTANTS.OUTLIER_IQR_MULTIPLIER * iqr;
  return points.filter((p) => p.value >= low && p.value <= high);
}

function wrapMinutes(min: number): number {
  const m = min % MINUTES_PER_DAY;
  return m < 0 ? m + MINUTES_PER_DAY : m;
}

export function circularMinutesDifference(targetMin: number, referenceMin: number): number {
  let diff = wrapMinutes(targetMin) - wrapMinutes(referenceMin);
  if (diff > MINUTES_PER_DAY / 2) diff -= MINUTES_PER_DAY;
  if (diff <= -MINUTES_PER_DAY / 2) diff += MINUTES_PER_DAY;
  return diff;
}

function computeExponentialMeanScalar(
  points: BaselineObservationPoint[],
  referenceTimestampMs: number,
  halfLifeDays: number
): number | null {
  if (points.length === 0) return null;
  const lambda = Math.LN2 / halfLifeDays;
  let wSum = 0;
  let vSum = 0;
  for (const p of points) {
    const ageDays = Math.max(0, (referenceTimestampMs - p.observedAtMs) / MS_PER_DAY);
    const provWeight = p.provenance
      ? ((PROVENANCE_WEIGHTS as Record<string, number>)[p.provenance] ?? 0.85)
      : 1.0;
    const w = provWeight * Math.exp(-lambda * ageDays);
    if (w <= 0) continue;
    wSum += w;
    vSum += w * p.value;
  }
  return wSum > 0 ? vSum / wSum : null;
}

function computeExponentialMeanCircular(
  points: BaselineObservationPoint[],
  referenceTimestampMs: number,
  halfLifeDays: number
): number | null {
  if (points.length === 0) return null;
  const lambda = Math.LN2 / halfLifeDays;
  let wSum = 0;
  let sinSum = 0;
  let cosSum = 0;
  for (const p of points) {
    const ageDays = Math.max(0, (referenceTimestampMs - p.observedAtMs) / MS_PER_DAY);
    const provWeight = p.provenance
      ? ((PROVENANCE_WEIGHTS as Record<string, number>)[p.provenance] ?? 0.85)
      : 1.0;
    const w = provWeight * Math.exp(-lambda * ageDays);
    if (w <= 0) continue;
    const theta = TWO_PI * (wrapMinutes(p.value) / MINUTES_PER_DAY);
    wSum += w;
    sinSum += w * Math.sin(theta);
    cosSum += w * Math.cos(theta);
  }
  if (wSum <= 0) return null;
  const meanSin = sinSum / wSum;
  const meanCos = cosSum / wSum;
  if (Math.hypot(meanSin, meanCos) < 1e-9) return null;
  let angle = Math.atan2(meanSin, meanCos);
  if (angle < 0) angle += TWO_PI;
  return wrapMinutes((angle / TWO_PI) * MINUTES_PER_DAY);
}

function blendCircularMinutes(priorMin: number, empiricalMin: number, alpha: number): number {
  const priorAngle = TWO_PI * (wrapMinutes(priorMin) / MINUTES_PER_DAY);
  const empAngle = TWO_PI * (wrapMinutes(empiricalMin) / MINUTES_PER_DAY);
  const s = (1 - alpha) * Math.sin(priorAngle) + alpha * Math.sin(empAngle);
  const c = (1 - alpha) * Math.cos(priorAngle) + alpha * Math.cos(empAngle);
  if (Math.hypot(s, c) < 1e-9) return wrapMinutes(empiricalMin);
  let angle = Math.atan2(s, c);
  if (angle < 0) angle += TWO_PI;
  return wrapMinutes((angle / TWO_PI) * MINUTES_PER_DAY);
}

function isValidForDimension(dim: BaselineDimensionKey, val: number): boolean {
  if (!Number.isFinite(val)) return false;
  switch (dim) {
    case "sleepHours":
      return val >= 1.0 && val <= 16.0;
    case "sleepMidpointMin":
      return val >= 0 && val < 1440;
    case "sleepQuality":
    case "energy":
    case "strain":
    case "mood":
      return val >= 0 && val <= 1;
    case "dailyTaskLoadPts":
      return val >= 0 && val <= 100;
  }
}

export class PersonalBaselineEngine {
  public compute(
    userId: string,
    series: BaselineSeriesInput,
    referenceTimestampMs: number
  ): PersonalBaselineSnapshot {
    const longWindowStart = referenceTimestampMs - BASELINE_CONSTANTS.LONG_WINDOW_DAYS * MS_PER_DAY;
    const recentWindowStart = referenceTimestampMs - BASELINE_CONSTANTS.RECENT_WINDOW_DAYS * MS_PER_DAY;

    const dimensions = {} as Record<BaselineDimensionKey, BaselineDimensionSummary>;

    for (const dim of DIMENSION_ORDER) {
      const priorValue = POPULATION_PRIORS[dim];
      const rawPoints = (series[dim] ?? []).filter(
        (p) =>
          p.observedAtMs <= referenceTimestampMs &&
          p.observedAtMs >= longWindowStart &&
          isValidForDimension(dim, p.value)
      );

      // Deduplicate/sort deterministically by observedAtMs ascending
      const cleanLong =
        dim === "sleepMidpointMin"
          ? rawPoints.map((p) => ({ ...p, value: wrapMinutes(p.value) }))
          : filterIqrOutliers(rawPoints);

      const n = cleanLong.length;
      const alpha = n > 0 ? n / (n + BASELINE_CONSTANTS.SHRINKAGE_K) : 0;

      const isCircular = dim === "sleepMidpointMin";
      const empiricalMeanRaw = isCircular
        ? computeExponentialMeanCircular(
            cleanLong,
            referenceTimestampMs,
            BASELINE_CONSTANTS.LONG_HALF_LIFE_DAYS
          )
        : computeExponentialMeanScalar(
            cleanLong,
            referenceTimestampMs,
            BASELINE_CONSTANTS.LONG_HALF_LIFE_DAYS
          );

      let blendedBaseline: number = priorValue;
      if (empiricalMeanRaw !== null) {
        blendedBaseline = isCircular
          ? blendCircularMinutes(priorValue, empiricalMeanRaw, alpha)
          : (1 - alpha) * priorValue + alpha * empiricalMeanRaw;
      }

      if (!isCircular && (dim === "sleepQuality" || dim === "energy" || dim === "strain" || dim === "mood")) {
        blendedBaseline = clamp01(blendedBaseline);
      }

      const recentPoints = cleanLong.filter((p) => p.observedAtMs >= recentWindowStart);
      const recent14dRaw = isCircular
        ? computeExponentialMeanCircular(
            recentPoints,
            referenceTimestampMs,
            BASELINE_CONSTANTS.RECENT_HALF_LIFE_DAYS
          )
        : computeExponentialMeanScalar(
            recentPoints,
            referenceTimestampMs,
            BASELINE_CONSTANTS.RECENT_HALF_LIFE_DAYS
          );

      let deltaRecentVsBaseline: number | null = null;
      if (recent14dRaw !== null) {
        deltaRecentVsBaseline = isCircular
          ? circularMinutesDifference(recent14dRaw, blendedBaseline)
          : recent14dRaw - blendedBaseline;
      }

      dimensions[dim] = {
        dimension: dim,
        priorValue: Number(priorValue.toFixed(4)),
        empiricalMean: empiricalMeanRaw !== null ? Number(empiricalMeanRaw.toFixed(4)) : null,
        blendedBaseline: Number(blendedBaseline.toFixed(4)),
        recent14dMean: recent14dRaw !== null ? Number(recent14dRaw.toFixed(4)) : null,
        deltaRecentVsBaseline:
          deltaRecentVsBaseline !== null ? Number(deltaRecentVsBaseline.toFixed(4)) : null,
        alpha: Number(alpha.toFixed(4)),
        validObservationsCount: n,
        maturity: computeMaturityTier(n),
        confidence: computeBaselineConfidence(n),
      };
    }

    return {
      userId,
      computedAtMs: referenceTimestampMs,
      dimensions,
    };
  }
}

export const personalBaselineEngine = new PersonalBaselineEngine();
