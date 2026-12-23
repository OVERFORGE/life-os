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
  executionOrder?: string[];
  errorCode?: string;
  seed?: number;
  outboxEventIds?: string[];
  toolResultDigest?: Record<string, any>;
  missingEvidence?: string[];
}

/**
 * Deterministically compares a replay execution outcome against the baseline
 * recorded snapshot and classifies every divergence cleanly by class:
 *  - GENUINE_DIVERGENCE
 *  - EXPECTED_NONDETERMINISTIC
 *  - MISSING_HISTORICAL_EVIDENCE
 *  - UNSUPPORTED_REPLAY_OPERATION
 */
export class ReplayComparator {
  public static compare(
    baseline: ReplaySnapshotPayload["expectedOutcome"],
    replayed: ReplayedOutcomeInput,
    baselineToolResults?: ReplaySnapshotPayload["toolResults"],
    baselineOutboxEventIds?: string[]
  ): ReplayComparisonResult {
    const diffs: ReplayDiffEntry[] = [];

    if (replayed.missingEvidence && replayed.missingEvidence.length > 0) {
      for (const flag of replayed.missingEvidence) {
        diffs.push({
          category: "MISSING_EVIDENCE",
          divergenceClass: "MISSING_HISTORICAL_EVIDENCE",
          field: "evidence",
          baseline: "present",
          replayed: flag,
          summary: `Missing historical evidence required for full replay: ${flag}.`,
        });
      }
    }

    if (baseline.status !== replayed.status) {
      diffs.push({
        category: "STATUS_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "status",
        baseline: baseline.status,
        replayed: replayed.status,
        summary: `Terminal status changed from ${baseline.status} to ${replayed.status}.`,
      });
    }

    if ((baseline.routingStrategy || "") !== (replayed.routingStrategy || "")) {
      diffs.push({
        category: "ROUTING_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "routingStrategy",
        baseline: baseline.routingStrategy || null,
        replayed: replayed.routingStrategy || null,
        summary: `Routing strategy changed from ${baseline.routingStrategy || "none"} to ${replayed.routingStrategy || "none"}.`,
      });
    }

    if (baseline.stepCount !== replayed.stepCount) {
      diffs.push({
        category: "STEP_COUNT_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "stepCount",
        baseline: baseline.stepCount,
        replayed: replayed.stepCount,
        summary: `Step count changed from ${baseline.stepCount} to ${replayed.stepCount}.`,
      });
    }

    if (
      Array.isArray(baseline.executionOrder) &&
      baseline.executionOrder.length > 0 &&
      Array.isArray(replayed.executionOrder) &&
      replayed.executionOrder.length > 0 &&
      JSON.stringify(baseline.executionOrder) !== JSON.stringify(replayed.executionOrder)
    ) {
      diffs.push({
        category: "ORDERING_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "executionOrder",
        baseline: baseline.executionOrder,
        replayed: replayed.executionOrder,
        summary: `Execution order diverged: [${baseline.executionOrder.join(" -> ")}] vs [${replayed.executionOrder.join(" -> ")}].`,
      });
    }

    if ((baseline.errorCode || "") !== (replayed.errorCode || "")) {
      diffs.push({
        category: "ERROR_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "errorCode",
        baseline: baseline.errorCode || null,
        replayed: replayed.errorCode || null,
        summary: `Error code changed from ${baseline.errorCode || "none"} to ${replayed.errorCode || "none"}.`,
      });
    }

    if (
      baseline.seed !== undefined &&
      replayed.seed !== undefined &&
      baseline.seed !== replayed.seed
    ) {
      diffs.push({
        category: "SEED_DIVERGENCE",
        divergenceClass: "EXPECTED_NONDETERMINISTIC",
        field: "seed",
        baseline: baseline.seed,
        replayed: replayed.seed,
        summary: `Replay ran with different RNG seed (${baseline.seed} vs ${replayed.seed}).`,
      });
    }

    if (
      Array.isArray(baselineOutboxEventIds) &&
      Array.isArray(replayed.outboxEventIds) &&
      JSON.stringify([...baselineOutboxEventIds].sort()) !==
        JSON.stringify([...replayed.outboxEventIds].sort())
    ) {
      diffs.push({
        category: "OUTBOX_DIVERGENCE",
        divergenceClass: "GENUINE_DIVERGENCE",
        field: "outboxEventIds",
        baseline: baselineOutboxEventIds,
        replayed: replayed.outboxEventIds,
        summary: `Emitted Outbox event set changed (${baselineOutboxEventIds.length} vs ${replayed.outboxEventIds.length}).`,
      });
    }

    if (baselineToolResults && replayed.toolResultDigest) {
      for (const tool of baselineToolResults) {
        const key = tool.stepId || tool.idempotencyKey;
        const digestKey =
          tool.idempotencyKey in replayed.toolResultDigest
            ? tool.idempotencyKey
            : key in replayed.toolResultDigest
              ? key
              : undefined;
        if (!digestKey) continue;
        const baseStr = JSON.stringify(tool.result ?? null);
        const repStr = JSON.stringify(replayed.toolResultDigest[digestKey] ?? null);
        if (baseStr !== repStr) {
          diffs.push({
            category: "TOOL_RESULT_DIVERGENCE",
            divergenceClass: "GENUINE_DIVERGENCE",
            field: `toolResults.${digestKey}`,
            baseline: tool.result ?? null,
            replayed: replayed.toolResultDigest[digestKey] ?? null,
            summary: `Tool result diverged for ${tool.capabilityURN} (${digestKey}).`,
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
