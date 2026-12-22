/**
 * ReplayContracts.ts
 *
 * Phase 7 contracts for deterministic replay and causal diagnostics.
 * Defines 4 explicit replay modes and the fail-closed side-effect blocklist.
 */

export type ReplayMode =
  | "PURE_RECORDED_REPLAY"
  | "POLICY_RE_EVALUATION"
  | "DRY_RUN_PLANNER"
  | "COUNTERFACTUAL_SIMULATION";

export const REPLAY_SIDE_EFFECT_BLOCKLIST = new Set<string>([
  "productivity.email.send_message",
  "productivity.calendar.create_event",
  "productivity.calendar.update_event",
  "productivity.calendar.delete_event",
  "productivity.storage.write_file",
  "productivity.git.create_issue",
  "mobility.rides.request",
  "commerce.food.order_checkout",
  "commerce.quick.checkout",
  "external.webhook.dispatch",
  "notification.push.send",
]);

export class ReplayIsolationViolationError extends Error {
  constructor(message: string) {
    super(`[REPLAY_ISOLATION_VIOLATION]: ${message}`);
    this.name = "ReplayIsolationViolationError";
  }
}

export interface ReplaySnapshotPayload {
  snapshotId: string;
  sourceTraceId: string;
  executionId: string;
  requestId?: string;
  userId: string;
  environment: string;
  capturedAtMs: number;
  redacted: boolean;
  sanitizedInput: Record<string, any>;
  contextSummary: Record<string, any>;
  worldModelSummary?: Record<string, any>;
  memorySummary?: Record<string, any>;
  llmExchanges: Array<{
    key: string;
    promptHash: string;
    model?: string;
    provider?: string;
    response: string;
  }>;
  toolResults: Array<{
    idempotencyKey: string;
    capabilityURN: string;
    providerId?: string;
    result: any;
    status: string;
  }>;
  expectedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
    errorCode?: string;
  };
  policySnapshot?: Record<string, any>;
}

export type DivergenceCategory =
  | "NONE"
  | "STATUS_DIVERGENCE"
  | "ROUTING_DIVERGENCE"
  | "STEP_COUNT_DIVERGENCE"
  | "ERROR_DIVERGENCE"
  | "TOOL_RESULT_DIVERGENCE";

export interface ReplayDiffEntry {
  category: Exclude<DivergenceCategory, "NONE">;
  field: string;
  baseline: any;
  replayed: any;
  summary: string;
}

export interface ReplayComparisonResult {
  matches: boolean;
  primaryDivergence: DivergenceCategory;
  diffs: ReplayDiffEntry[];
}

export interface ReplayExecutionResult {
  replayId: string;
  mode: ReplayMode;
  sourceTraceId: string;
  snapshotId: string;
  executedAtMs: number;
  replayedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
    errorCode?: string;
    toolCallsReplayed: number;
    llmCallsReplayed: number;
  };
  comparison: ReplayComparisonResult;
  blockedCapabilitiesAttempted: string[];
}

export interface CausalChainNode {
  seq: number;
  kind:
    | "INGRESS"
    | "SPAN"
    | "ACTION_AUDIT"
    | "OUTBOX_EVENT"
    | "MUTATION_RECEIPT"
    | "CONSUMER_LEDGER"
    | "APPROVAL"
    | "FAILURE";
  id: string;
  label: string;
  status: string;
  timestampMs: number;
  detail?: Record<string, any>;
}

export interface CausalDiagnosticReport {
  traceId: string;
  executionId: string;
  status: string;
  chain: CausalChainNode[];
  rootFailureNode: CausalChainNode | null;
  observedFacts: string[];
  hypotheses: string[];
}
