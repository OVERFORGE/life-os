/**
 * SnapshotHasher — Recursive Canonical SHA-256 Hashing Service (V1.1)
 *
 * Implements Section E Canonical Hashing & Replay Contract:
 * - Lexicographical key sorting
 * - Date -> ISO-8601 UTC string
 * - Finite numbers -> Number(v.toFixed(6)) (normalizing -0 to 0)
 * - undefined omitted on objects, null preserved explicitly
 */

import { createHash } from "crypto";

export interface CanonicalDayProjection {
  header: {
    dayIndex: number;
    date: string;
    timezone: string;
    simReferenceTimestampMs: number;
    mode: string;
    kernelVersion: string;
    generatorVersion: string;
  };
  generatedInputs: {
    wakeTimestampUtc: number;
    sleepTimestampUtc: number;
    sleepHours: number;
    sleepQuality: number;
    sleepTimeLocal: string;
    wakeTimeLocal: string;
    scheduledEnergyCheckins: Array<{
      slotIndex: number;
      kind: string;
      scheduledAtUtc: number;
      expireAtUtc: number;
      status: string;
      snoozeCount: number;
      completedAtUtc: number | null;
      energyValue: number | null;
      sleepQualityValue: number | null;
      suppressedByLogicalEventKey: string | null;
    }>;
    eodSessionClosure: {
      status: string;
      closedAtUtc: number | null;
      eodMood: number | null;
      eodStrain: number | null;
    };
    tasks: Array<{
      simTaskKey: string;
      title: string;
      categoryKey: string;
      estimatedDuration: number;
      assignedEnergyCost: number;
      energyCostSource: string;
      outcome: string;
      completedAtUtc: number | null;
      deferredToDate: string | null;
    }>;
    taskEnergyFeedback: Array<{
      simTaskKey: string;
      taskDifficulty: number;
      currentEnergy: number | null;
      actualDurationMinutes: number | null;
      suppressedSlotIndex: number | null;
    }>;
    habits: Array<{
      habitKey: string;
      completed: boolean;
    }>;
    exercise: {
      performed: boolean;
      durationMin: number;
      intensity: string | null;
    };
    disruptions: string[];
  };
  canonicalOutputs: {
    telemetryQuality: {
      overallConfidence: number;
      dayCoverage: number;
      fieldCompleteness: number;
      freshnessRetention: number;
      provenanceReliability: number;
    };
    personalBaseline: Record<
      string,
      {
        blendedBaseline: number;
        empiricalMean: number | null;
        alpha: number;
        maturity: string;
        validObservationsCount: number;
        confidence: number;
      }
    >;
    sleepRecovery: {
      durationHours: number | null;
      durationAdequacy: number | null;
      sleepQuality: number | null;
      sleepRegularity: number | null;
      recoveryScore: number | null;
      optimalTargetHours: number;
      isCatchupRecoveryNight: boolean;
    };
    capacity: {
      rawCapacity: number | null;
      safeDivisor: number;
      effortBudgetPts: number;
      intraDayDrain: number;
      status: string;
      confidence: number;
    };
    demand: {
      uniquePendingTaskCount: number;
      immediateEffortPts: number;
      nearHorizonEffortPts: number;
      scheduleDensityFactor: number;
      demandToCapacityRatio: number | null;
      demandScore: number;
    };
    goalPressure: {
      globalPressureScore: number;
      normalizedGlobalPressure: number;
      mode: string;
      perGoal: Array<{
        simGoalKey: string;
        nature: string;
        priority: string;
        eligibility: string;
        pressureScore: number;
        normalizedPressure: number;
        status: string;
      }>;
    };
    cognitiveState: {
      cognitiveLoad: number | null;
      strain: number | null;
      focusReadiness: number | null;
      mentalClarity: number | null;
      capacityReference: number | null;
      stateLabel: string;
      overallConfidence: number;
    };
    lifeState: {
      state: string;
      candidateWinner: string | null;
      candidateScores: Record<string, number>;
      confidence: number;
      skipStateHistoryCommit: boolean;
    };
    stateHistory: {
      activeBlockState: string | null;
      startDate: string | null;
      durationDays: number;
      pendingCandidateState: string | null;
      pendingDays: number;
      avgCapacity: number | null;
      avgStrain: number | null;
      avgSleepRecovery: number | null;
      avgMood: number | null;
    };
    lifeEra: {
      eraCount: number;
      activeEraDominantState: string | null;
      direction: string | null;
      volatility: number | null;
      stability: number | null;
    };
    trajectory: {
      horizonDays: number;
      projectedCapacity: number | null;
      projectedDemandRatio: number | null;
      burnoutRisk: number;
      recoveryReadiness: number | null;
      trajectoryLabel: string;
    };
    learningState: {
      learnedTaskArchetypes: Array<{
        archetypeKey: string;
        learnedCost: number;
        observationCount: number;
        standardDeviation: number;
        confidence: number;
        pendingOutlierValue: number | null;
      }>;
    };
  };
  anomalies: Array<{
    code: string;
    severity: string;
    metric: string;
    message: string;
  }>;
}

export interface ProjectionDiffItem {
  path: string;
  expected: unknown;
  actual: unknown;
}

function normalizeNumberForHash(num: number): number | null {
  if (!Number.isFinite(num)) return null;
  const rounded = Number(num.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export class SnapshotHasher {
  /**
   * Recursively canonicalizes any JS value into a key-sorted JSON string.
   * - Date -> ISO-8601 UTC string
   * - Finite number -> 6 decimal places (-0 -> 0)
   * - Object keys sorted lexicographically; undefined values omitted; null preserved
   */
  public static canonicalSerialize(val: unknown): string {
    if (val === null || val === undefined) {
      return "null";
    }
    if (val instanceof Date) {
      return JSON.stringify(val.toISOString());
    }
    if (typeof val === "number") {
      const normalized = normalizeNumberForHash(val);
      return normalized === null ? "null" : JSON.stringify(normalized);
    }
    if (typeof val !== "object") {
      return JSON.stringify(val);
    }

    if (Array.isArray(val)) {
      const items = val.map((item) =>
        item === undefined ? "null" : SnapshotHasher.canonicalSerialize(item)
      );
      return `[${items.join(",")}]`;
    }

    const obj = val as Record<string, unknown>;
    const sortedKeys = Object.keys(obj)
      .filter((key) => obj[key] !== undefined)
      .sort();
    const keyPairs = sortedKeys.map(
      (key) => `${JSON.stringify(key)}:${SnapshotHasher.canonicalSerialize(obj[key])}`
    );
    return `{${keyPairs.join(",")}}`;
  }

  public static sha256(payload: string): string {
    return createHash("sha256").update(payload, "utf8").digest("hex");
  }

  public static computeRunConfigHash(config: {
    personaSnapshot: unknown;
    seed: number;
    startDate: string;
    timezone: string;
    durationDays: number;
    mode: string;
    disruptionProfile: unknown;
    kernelVersion: string;
    generatorVersion: string;
  }): string {
    return SnapshotHasher.sha256(SnapshotHasher.canonicalSerialize(config));
  }

  public static computeDayHash(projection: CanonicalDayProjection): string {
    return SnapshotHasher.sha256(SnapshotHasher.canonicalSerialize(projection));
  }

  public static computeCumulativeHash(prevHashOrRunConfigHash: string, dayHash: string): string {
    return SnapshotHasher.sha256(`${prevHashOrRunConfigHash}:${dayHash}`);
  }

  /**
   * Deterministic recursive diff between two canonical projections (or sub-objects).
   */
  public static diffCanonicalProjections(
    expected: unknown,
    actual: unknown,
    basePath: string = ""
  ): ProjectionDiffItem[] {
    const diffs: ProjectionDiffItem[] = [];

    const normExpected =
      expected instanceof Date
        ? expected.toISOString()
        : typeof expected === "number"
          ? normalizeNumberForHash(expected)
          : expected;
    const normActual =
      actual instanceof Date
        ? actual.toISOString()
        : typeof actual === "number"
          ? normalizeNumberForHash(actual)
          : actual;

    if (normExpected === normActual) return diffs;

    if (
      normExpected === null ||
      normActual === null ||
      normExpected === undefined ||
      normActual === undefined ||
      typeof normExpected !== "object" ||
      typeof normActual !== "object" ||
      Array.isArray(normExpected) !== Array.isArray(normActual)
    ) {
      diffs.push({
        path: basePath || "$",
        expected: normExpected ?? null,
        actual: normActual ?? null,
      });
      return diffs;
    }

    if (Array.isArray(normExpected) && Array.isArray(normActual)) {
      const maxLen = Math.max(normExpected.length, normActual.length);
      for (let i = 0; i < maxLen; i++) {
        diffs.push(
          ...SnapshotHasher.diffCanonicalProjections(
            normExpected[i],
            normActual[i],
            `${basePath}[${i}]`
          )
        );
      }
      return diffs;
    }

    const expObj = normExpected as Record<string, unknown>;
    const actObj = normActual as Record<string, unknown>;
    const allKeys = Array.from(
      new Set([
        ...Object.keys(expObj).filter((k) => expObj[k] !== undefined),
        ...Object.keys(actObj).filter((k) => actObj[k] !== undefined),
      ])
    ).sort();

    for (const key of allKeys) {
      const nextPath = basePath ? `${basePath}.${key}` : key;
      diffs.push(
        ...SnapshotHasher.diffCanonicalProjections(expObj[key], actObj[key], nextPath)
      );
    }

    return diffs;
  }

  /**
   * Computes SHA-256 hash of a world state object using canonical key ordering.
   */
  public static computeWorldHash(worldState: Record<string, unknown>): string {
    const canonical = SnapshotHasher.canonicalSerialize(worldState);
    return SnapshotHasher.sha256(canonical);
  }

  /**
   * Computes SHA-256 hash of a snapshot diff payload using canonical key ordering.
   */
  public static computeDiffHash(diffPayload: Record<string, unknown>): string {
    const canonical = SnapshotHasher.canonicalSerialize(diffPayload);
    return SnapshotHasher.sha256(canonical);
  }
}
