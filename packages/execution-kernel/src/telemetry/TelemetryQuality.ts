/**
 * TelemetryQuality.ts
 * Canonical orthogonal non-double-counting telemetry quality model.
 *
 * Orthogonal factors:
 *   baseQuality = 0.55 * dayCoverage + 0.45 * fieldCompleteness
 *   freshnessRetention = freshnessDays <= 1 ? 1.0 : max(0.35, 1.0 - (freshnessDays - 1) * 0.15)
 *   provenanceReliability = clamp(mean(provenanceWeights), 0.25, 1.0)
 *   overallConfidence = clamp(baseQuality * freshnessRetention * provenanceReliability, 0.05, 1.0)
 */

import { TELEMETRY_QUALITY_CONSTANTS } from "../pipeline/PipelineConstants";
import {
  TelemetryQualityReport,
  clamp01,
  clampRange,
} from "../pipeline/CanonicalPipelineContracts";

export interface TelemetryQualityDefects {
  missingLogsCount: number;
  hasSkippedDays: boolean;
  isStale: boolean;
  isSparse: boolean;
}

export interface TelemetryQuality {
  coverage: number;
  completeness: number;
  freshnessDays: number;
  consistencyScore: number;
  overallConfidence: number;
  defects: TelemetryQualityDefects;
}

const MS_PER_DAY = 86_400_000;

export function calculateCanonicalTelemetryQuality(input: {
  logDates: Date[];
  fieldCompletenessRatio: number;
  referenceTimestamp: number;
  requiredWindowDays?: number;
  provenanceWeights?: number[];
  invalidReadingsCount?: number;
}): TelemetryQualityReport {
  const windowDays = Math.max(1, input.requiredWindowDays ?? TELEMETRY_QUALITY_CONSTANTS.WINDOW_DAYS);
  const uniqueDays = new Set<string>();
  let latestDateMs: number | null = null;

  for (const d of input.logDates) {
    const ms = d.getTime();
    if (!Number.isFinite(ms)) continue;
    uniqueDays.add(d.toISOString().slice(0, 10));
    if (latestDateMs === null || ms > latestDateMs) {
      latestDateMs = ms;
    }
  }

  const observedDaysCount = Math.min(windowDays, uniqueDays.size);
  const missingDaysCount = Math.max(0, windowDays - observedDaysCount);
  const dayCoverage = clamp01(observedDaysCount / windowDays);
  const fieldCompleteness = clamp01(input.fieldCompletenessRatio);

  const freshnessDays =
    latestDateMs !== null
      ? Math.max(0, Math.floor((input.referenceTimestamp - latestDateMs) / MS_PER_DAY))
      : windowDays;

  const grace = TELEMETRY_QUALITY_CONSTANTS.FRESHNESS_GRACE_DAYS;
  const freshnessRetention =
    freshnessDays <= grace
      ? 1.0
      : Math.max(
          0.35,
          1.0 - (freshnessDays - grace) * TELEMETRY_QUALITY_CONSTANTS.FRESHNESS_DECAY_PER_DAY
        );

  const weights = input.provenanceWeights ?? [];
  const provenanceReliability =
    weights.length > 0
      ? clampRange(
          weights.reduce((acc, w) => acc + w, 0) / weights.length,
          0.25,
          1.0
        )
      : 1.0;

  const baseQuality =
    dayCoverage *
    (TELEMETRY_QUALITY_CONSTANTS.DAY_COVERAGE_BASE_WEIGHT +
      TELEMETRY_QUALITY_CONSTANTS.FIELD_COMPLETENESS_WEIGHT * fieldCompleteness);

  const overallConfidence =
    observedDaysCount === 0
      ? TELEMETRY_QUALITY_CONSTANTS.MIN_CONFIDENCE_FLOOR
      : clampRange(
          baseQuality * freshnessRetention * provenanceReliability,
          TELEMETRY_QUALITY_CONSTANTS.MIN_CONFIDENCE_FLOOR,
          1.0
        );

  return Object.freeze({
    dayCoverage: Number(dayCoverage.toFixed(4)),
    fieldCompleteness: Number(fieldCompleteness.toFixed(4)),
    freshnessRetention: Number(freshnessRetention.toFixed(4)),
    freshnessDays,
    provenanceReliability: Number(provenanceReliability.toFixed(4)),
    overallConfidence: Number(overallConfidence.toFixed(4)),
    defects: Object.freeze({
      observedDaysCount,
      missingDaysCount,
      invalidReadingsCount: input.invalidReadingsCount ?? 0,
      isSparse: dayCoverage < TELEMETRY_QUALITY_CONSTANTS.SPARSITY_DIAGNOSTIC_THRESHOLD,
      isStale: freshnessDays > TELEMETRY_QUALITY_CONSTANTS.STALENESS_DIAGNOSTIC_DAYS,
    }),
  });
}

/**
 * Backward-compatible TelemetryQuality wrapper backed by the canonical orthogonal formula.
 */
export function calculateTelemetryQuality(
  logDates: Date[],
  requiredWindowDays: number = 14,
  fieldCompletenessRatio: number = 0.9,
  referenceTimestamp?: number
): TelemetryQuality {
  const refTime = referenceTimestamp
    ? referenceTimestamp
    : logDates.length > 0
    ? Math.max(...logDates.map((d) => d.getTime()))
    : 1785096398950;

  const report = calculateCanonicalTelemetryQuality({
    logDates,
    fieldCompletenessRatio,
    referenceTimestamp: refTime,
    requiredWindowDays,
  });

  const consistencyScore = Number(
    clamp01(report.freshnessRetention * report.provenanceReliability).toFixed(2)
  );

  return Object.freeze({
    coverage: Number(report.dayCoverage.toFixed(2)),
    completeness: Number(report.fieldCompleteness.toFixed(2)),
    freshnessDays: report.freshnessDays,
    consistencyScore,
    overallConfidence: Number(report.overallConfidence.toFixed(2)),
    defects: {
      missingLogsCount: report.defects.missingDaysCount,
      hasSkippedDays: report.defects.missingDaysCount > 0,
      isStale: report.defects.isStale,
      isSparse: report.defects.isSparse,
    },
  });
}
