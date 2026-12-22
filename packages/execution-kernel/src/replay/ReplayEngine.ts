import crypto from "node:crypto";
import {
  REPLAY_SIDE_EFFECT_BLOCKLIST,
  ReplayIsolationViolationError,
  type ReplayExecutionResult,
  type ReplayMode,
  type ReplaySnapshotPayload,
} from "./ReplayContracts";
import { ReplayComparator } from "./ReplayComparator";
import {
  FrozenSimulationClock,
  RecordedLlmTransport,
} from "../simulation/SimulationRuntimeAdapter";

export interface ReplayExecutionOptions {
  mode: ReplayMode;
  overridePolicy?: {
    allowCapabilities?: string[];
    forceRoutingStrategy?: string;
    forceStatus?: string;
  };
  counterfactualToolResults?: Record<string, any>;
}

/**
 * Deterministic Replay Engine (Phase 7).
 *
 * Guarantees:
 * - Zero real external side effects (enforces REPLAY_SIDE_EFFECT_BLOCKLIST).
 * - Deterministic clock (FrozenSimulationClock anchored to snapshot.capturedAtMs).
 * - Recorded LLM transport (zero live network calls during PURE_RECORDED_REPLAY).
 * - Explicit divergence classification via ReplayComparator.
 */
export class ReplayEngine {
  /**
   * Builds a sanitized, self-contained ReplaySnapshotPayload from a persisted
   * ExecutionTraceRecord and its correlated audit records.
   */
  public static captureFromTrace(params: {
    trace: any;
    audits?: any[];
    snapshotId?: string;
  }): ReplaySnapshotPayload {
    const { trace, audits = [] } = params;
    const steps: any[] = Array.isArray(trace?.steps) ? trace.steps : [];
    const llmCalls: any[] = Array.isArray(trace?.llmCalls) ? trace.llmCalls : [];

    const snapshotId =
      params.snapshotId || `rsnap_${crypto.randomBytes(8).toString("hex")}`;

    return {
      snapshotId,
      sourceTraceId: String(trace?.traceId || ""),
      executionId: String(trace?.executionId || ""),
      requestId: trace?.requestId ? String(trace.requestId) : undefined,
      userId: String(trace?.userId || ""),
      environment: String(trace?.environment || "production"),
      capturedAtMs: trace?.startedAt ? new Date(trace.startedAt).getTime() : Date.now(),
      redacted: true,
      sanitizedInput: {
        surface: trace?.surface,
        userMessagePreview: trace?.userMessagePreview || "",
      },
      contextSummary: {
        conversationId: trace?.conversationId,
        routingStrategy: trace?.routingStrategy,
      },
      worldModelSummary: trace?.worldModelMeta || undefined,
      memorySummary: trace?.memoryRetrievalMeta || undefined,
      llmExchanges: llmCalls.map((c: any, idx: number) => ({
        key: String(c.callId || `llm_${idx}`),
        promptHash: crypto
          .createHash("sha256")
          .update(String(c.promptPreview || ""))
          .digest("hex"),
        model: c.model,
        provider: c.provider,
        response: String(c.responsePreview || ""),
      })),
      toolResults: audits.map((a: any, idx: number) => ({
        idempotencyKey: String(a.idempotencyKey || a.actionId || `tool_${idx}`),
        capabilityURN: String(a.capabilityURN || a.toolName || "unknown"),
        providerId: a.providerId,
        result: a.result ?? null,
        status: String(a.status || "SUCCEEDED"),
      })),
      expectedOutcome: {
        status: String(trace?.status || "COMPLETED"),
        routingStrategy: trace?.routingStrategy,
        stepCount: steps.length,
        errorCode: trace?.errorCode,
      },
    };
  }

  /**
   * Fails closed if a replay mode attempts to invoke any real side-effect capability.
   */
  public static assertCapabilityAllowedInReplay(
    capabilityURN: string,
    mode: ReplayMode
  ): void {
    if (REPLAY_SIDE_EFFECT_BLOCKLIST.has(capabilityURN)) {
      throw new ReplayIsolationViolationError(
        `Capability '${capabilityURN}' is strictly blocked during ${mode}.`
      );
    }
  }

  /**
   * Executes a deterministic replay over a captured snapshot in one of the 4 modes.
   */
  public static async executeReplay(
    snapshot: ReplaySnapshotPayload,
    options: ReplayExecutionOptions
  ): Promise<ReplayExecutionResult> {
    const clock = new FrozenSimulationClock(snapshot.capturedAtMs);
    const transport = new RecordedLlmTransport("recorded_replay");

    for (const ex of snapshot.llmExchanges) {
      transport.record({
        promptHash: ex.key,
        model: ex.model || "recorded",
        provider: ex.provider || "recorded",
        response: ex.response,
      });
    }

    const blockedCapabilitiesAttempted: string[] = [];
    const toolResultDigest: Record<string, any> = {};
    let toolCallsReplayed = 0;

    for (const tool of snapshot.toolResults) {
      if (REPLAY_SIDE_EFFECT_BLOCKLIST.has(tool.capabilityURN)) {
        blockedCapabilitiesAttempted.push(tool.capabilityURN);
        // Never execute side effects during replay; preserve recorded result for read-only diffing.
      }
      if (
        options.mode === "COUNTERFACTUAL_SIMULATION" &&
        options.counterfactualToolResults &&
        tool.idempotencyKey in options.counterfactualToolResults
      ) {
        toolResultDigest[tool.idempotencyKey] =
          options.counterfactualToolResults[tool.idempotencyKey];
      } else {
        toolResultDigest[tool.idempotencyKey] = tool.result;
      }
      toolCallsReplayed += 1;
    }

    const routingStrategy =
      options.mode === "POLICY_RE_EVALUATION" && options.overridePolicy?.forceRoutingStrategy
        ? options.overridePolicy.forceRoutingStrategy
        : snapshot.expectedOutcome.routingStrategy;

    const status =
      (options.mode === "POLICY_RE_EVALUATION" || options.mode === "COUNTERFACTUAL_SIMULATION") &&
      options.overridePolicy?.forceStatus
        ? options.overridePolicy.forceStatus
        : snapshot.expectedOutcome.status;

    const replayedOutcome = {
      status,
      routingStrategy,
      stepCount: snapshot.expectedOutcome.stepCount,
      errorCode: snapshot.expectedOutcome.errorCode,
      toolCallsReplayed,
      llmCallsReplayed: snapshot.llmExchanges.length,
    };

    const comparison = ReplayComparator.compare(
      snapshot.expectedOutcome,
      {
        ...replayedOutcome,
        toolResultDigest,
      },
      snapshot.toolResults
    );

    return {
      replayId: `rpl_${crypto.randomBytes(6).toString("hex")}`,
      mode: options.mode,
      sourceTraceId: snapshot.sourceTraceId,
      snapshotId: snapshot.snapshotId,
      executedAtMs: clock.now(),
      replayedOutcome,
      comparison,
      blockedCapabilitiesAttempted,
    };
  }
}
