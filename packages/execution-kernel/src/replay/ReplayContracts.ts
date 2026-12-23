/**
 * ReplayContracts.ts
 *
 * Contracts for genuine deterministic replay and causal diagnostics.
 * Explicitly distinguishes all 7 execution classifications so snapshot
 * comparison or incomplete evidence is NEVER presented as genuine replay.
 */

import type { ActionProposal } from "../orchestration/contracts/ActionProposalContracts";
import type { WorkflowExecutionPlan } from "../orchestration/contracts/WorkflowExecutionContracts";
import type { GovernancePolicy } from "../orchestration/runtime/RequestContext";

export type ReplayMode =
  | "PURE_RECORDED_REPLAY"
  | "POLICY_RE_EVALUATION"
  | "DRY_RUN_PLANNER"
  | "COUNTERFACTUAL_SIMULATION";

export type ReplayExecutionKind =
  | "GENUINE_EXECUTION_REPLAY"
  | "POLICY_RE_EVALUATION"
  | "DRY_RUN_EXECUTION"
  | "COUNTERFACTUAL_SIMULATION"
  | "SNAPSHOT_COMPARISON_ONLY"
  | "INSUFFICIENT_REPLAY_EVIDENCE"
  | "REPLAY_FAILED";

export type ReplayEvidenceCompleteness = "COMPLETE" | "PARTIAL" | "INSUFFICIENT";

export type DivergenceClass =
  | "EXPECTED_NONDETERMINISTIC"
  | "GENUINE_DIVERGENCE"
  | "MISSING_HISTORICAL_EVIDENCE"
  | "UNSUPPORTED_REPLAY_OPERATION";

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

export interface ReplayLlmExchange {
  key: string;
  promptHash: string;
  messages?: Array<{ role: string; content: string }>;
  model?: string;
  provider?: string;
  parameters?: Record<string, any>;
  response: string;
}

export interface ReplayToolResultRecord {
  stepId?: string;
  idempotencyKey: string;
  capabilityURN: string;
  actionType?: string;
  providerId?: string;
  input?: Record<string, any>;
  result: any;
  status: string;
  error?: string;
}

export interface ReplaySnapshotPayload {
  snapshotId: string;
  sourceTraceId: string;
  executionId: string;
  requestId?: string;
  userId: string;
  environment: string;
  schemaVersion?: number;
  softwareVersion?: string;
  seed?: number;
  capturedAtMs: number;
  clockInfo?: {
    capturedAtMs: number;
    timezone?: string;
  };
  capabilityVersions?: Record<string, string>;
  evidenceCompleteness?: ReplayEvidenceCompleteness;
  redacted: boolean;
  sanitizedInput: Record<string, any>;
  contextSummary: Record<string, any>;
  routingDecision?: Record<string, any>;
  plan?: WorkflowExecutionPlan;
  proposals?: ActionProposal[];
  approvalDecisions?: Array<{ approvalId: string; status: string; decision?: string }>;
  outboxEventIds?: string[];
  stateRevisions?: Record<string, number>;
  executionOrder?: string[];
  worldModelSummary?: Record<string, any>;
  memorySummary?: Record<string, any>;
  missingEvidenceFlags?: string[];
  llmExchanges: ReplayLlmExchange[];
  toolResults: ReplayToolResultRecord[];
  expectedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
    executionOrder?: string[];
    errorCode?: string;
    seed?: number;
  };
  policySnapshot?: Partial<GovernancePolicy> & {
    forceRoutingStrategy?: string;
    forceStatus?: string;
  };
}

export type DivergenceCategory =
  | "NONE"
  | "STATUS_DIVERGENCE"
  | "ROUTING_DIVERGENCE"
  | "PLAN_STRUCTURE_DIVERGENCE"
  | "ORDERING_DIVERGENCE"
  | "STEP_COUNT_DIVERGENCE"
  | "ERROR_DIVERGENCE"
  | "TOOL_RESULT_DIVERGENCE"
  | "OUTBOX_DIVERGENCE"
  | "SEED_DIVERGENCE"
  | "MISSING_EVIDENCE";

export interface ReplayDiffEntry {
  category: Exclude<DivergenceCategory, "NONE">;
  divergenceClass: DivergenceClass;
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

export interface PolicyDecisionDiff {
  field: string;
  baseline: any;
  replayed: any;
}

export interface ReplayExecutionResult {
  replayId: string;
  replayTraceId: string;
  parentTraceId: string;
  mode: ReplayMode;
  executionKind: ReplayExecutionKind;
  evidenceCompleteness: ReplayEvidenceCompleteness;
  isolationViolations: string[];
  coordinatorInvoked: boolean;
  policyDecisionDiffs?: PolicyDecisionDiff[];
  sourceTraceId: string;
  snapshotId: string;
  executedAtMs: number;
  seed: number;
  sideEffectPolicy: {
    productionDbWritesAllowed: false;
    externalMutationsAllowed: false;
    liveLlmCallsAllowed: false;
    realDeliveryAllowed: false;
    blockedCapabilities: string[];
  };
  missingEvidence: string[];
  dryRunPlanReport?: {
    valid: boolean;
    errorCode?: string;
    errors: string[];
    plannedWaves: string[][];
    resourceClaims: Record<string, string[]>;
  };
  replayedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
    executionOrder: string[];
    errorCode?: string;
    toolCallsReplayed: number;
    llmCallsReplayed: number;
    actionsExecuted: number;
    pendingApprovalId?: string;
    seededSample?: number;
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
