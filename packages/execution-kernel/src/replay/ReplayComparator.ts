import type {
  DivergenceCategory,
  ReplayComparisonResult,
  ReplayDiffEntry,
  ReplaySnapshotPayload,
} from "./ReplayContracts";

export interface ReplayedOutcomeInput {
  status: string;
  routingStrategy?: string;
  stepCount: number;
  errorCode?: string;
  toolResultDigest?: Record<string, any>;
}

/**
 * Deterministically compares a replay execution outcome against the baseline
 * recorded snapshot and classifies every divergence.
 */
export class ReplayComparator {
  public static compare(
    baseline: ReplaySnapshotPayload["expectedOutcome"],
    replayed: ReplayedOutcomeInput,
    baselineToolResults?: ReplaySnapshotPayload["toolResults"]
  ): ReplayComparisonResult {
    const diffs: ReplayDiffEntry[] = [];

    if (baseline.status !== replayed.status) {
      diffs.push({
        category: "STATUS_DIVERGENCE",
        field: "status",
        baseline: baseline.status,
        replayed: replayed.status,
        summary: `Terminal status changed from ${baseline.status} to ${replayed.status}.`,
      });
    }

    if ((baseline.routingStrategy || "") !== (replayed.routingStrategy || "")) {
      diffs.push({
        category: "ROUTING_DIVERGENCE",
        field: "routingStrategy",
        baseline: baseline.routingStrategy || null,
        replayed: replayed.routingStrategy || null,
        summary: `Routing strategy changed from ${baseline.routingStrategy || "none"} to ${replayed.routingStrategy || "none"}.`,
      });
    }

    if (baseline.stepCount !== replayed.stepCount) {
      diffs.push({
        category: "STEP_COUNT_DIVERGENCE",
        field: "stepCount",
        baseline: baseline.stepCount,
        replayed: replayed.stepCount,
        summary: `Recorded step count changed from ${baseline.stepCount} to ${replayed.stepCount}.`,
      });
    }

    if ((baseline.errorCode || "") !== (replayed.errorCode || "")) {
      diffs.push({
        category: "ERROR_DIVERGENCE",
        field: "errorCode",
        baseline: baseline.errorCode || null,
        replayed: replayed.errorCode || null,
        summary: `Error code changed from ${baseline.errorCode || "none"} to ${replayed.errorCode || "none"}.`,
      });
    }

    if (baselineToolResults && replayed.toolResultDigest) {
      for (const tool of baselineToolResults) {
        if (!(tool.idempotencyKey in replayed.toolResultDigest)) continue;
        const baseStr = JSON.stringify(tool.result ?? null);
        const repStr = JSON.stringify(replayed.toolResultDigest[tool.idempotencyKey] ?? null);
        if (baseStr !== repStr) {
          diffs.push({
            category: "TOOL_RESULT_DIVERGENCE",
            field: `toolResults.${tool.idempotencyKey}`,
            baseline: tool.result ?? null,
            replayed: replayed.toolResultDigest[tool.idempotencyKey] ?? null,
            summary: `Tool result diverged for ${tool.capabilityURN} (${tool.idempotencyKey}).`,
          });
        }
      }
    }

    const primaryDivergence: DivergenceCategory =
      diffs.length > 0 ? diffs[0].category : "NONE";

    return {
      matches: diffs.length === 0,
      primaryDivergence,
      diffs,
    };
  }
}
