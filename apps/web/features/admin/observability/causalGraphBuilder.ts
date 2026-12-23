/**
 * causalGraphBuilder.ts
 *
 * Deterministic causal graph builder constructed STRICTLY from persisted causal IDs.
 * NEVER fabricates edges from adjacent array positions.
 * Explicitly reports unlinked roots and missing parent span references.
 */

export type CausalNodeKind =
  | "TRACE"
  | "SPAN"
  | "OUTBOX_EVENT"
  | "CONSUMER"
  | "APPROVAL"
  | "WORKER_TRACE";

export type CausalEdgeKind =
  | "SPAN_PARENT"
  | "TRACE_ROOT"
  | "OUTBOX_CONSUMER"
  | "APPROVAL_LINK"
  | "CROSS_PROCESS";

export interface CausalGraphNode {
  id: string;
  kind: CausalNodeKind;
  label: string;
  status: string;
  durationMs?: number;
  unlinkedRoot?: boolean;
  missingParentSpanId?: string;
}

export interface CausalGraphEdge {
  from: string;
  to: string;
  kind: CausalEdgeKind;
}

export interface CausalGraphResult {
  nodes: CausalGraphNode[];
  edges: CausalGraphEdge[];
  missingParentRefs: Array<{ stepId: string; parentSpanId: string }>;
  unlinkedRootStepIds: string[];
}

export function buildCausalGraph(params: {
  traceId?: string;
  steps: Array<{
    stepId: string;
    parentSpanId?: string;
    component: string;
    operation: string;
    status: string;
    durationMs?: number;
    error?: string;
  }>;
  outboxEvents?: Array<{ eventId: string; type?: string; deliveryStatus?: string }>;
  consumerLedger?: Array<{ eventId: string; consumerName: string; status: string }>;
  pendingApprovals?: Array<{
    approvalId: string;
    status: string;
    originTraceId?: string;
    resumedTraceId?: string;
  }>;
  linkedWorkerTraces?: Array<{
    traceId: string;
    parentTraceId?: string;
    surface?: string;
    status?: string;
    durationMs?: number;
  }>;
}): CausalGraphResult {
  const nodes: CausalGraphNode[] = [];
  const edges: CausalGraphEdge[] = [];
  const missingParentRefs: Array<{ stepId: string; parentSpanId: string }> = [];
  const unlinkedRootStepIds: string[] = [];

  const rootId = params.traceId ? `trace:${params.traceId}` : null;
  if (rootId) {
    nodes.push({
      id: rootId,
      kind: "TRACE",
      label: params.traceId!,
      status: "ROOT",
    });
  }

  const stepIds = new Set(params.steps.map((s) => s.stepId));

  // 1. Spans + true parentSpanId edges (NEVER adjacent array edges!)
  for (const s of params.steps) {
    const nodeId = `span:${s.stepId}`;
    const isFailed = s.status === "FAILED" || Boolean(s.error);
    let missingParentSpanId: string | undefined;
    let unlinkedRoot = false;

    if (s.parentSpanId) {
      if (stepIds.has(s.parentSpanId)) {
        edges.push({
          from: `span:${s.parentSpanId}`,
          to: nodeId,
          kind: "SPAN_PARENT",
        });
      } else {
        missingParentSpanId = s.parentSpanId;
        missingParentRefs.push({ stepId: s.stepId, parentSpanId: s.parentSpanId });
      }
    } else if (rootId) {
      unlinkedRoot = true;
      unlinkedRootStepIds.push(s.stepId);
      edges.push({
        from: rootId,
        to: nodeId,
        kind: "TRACE_ROOT",
      });
    } else {
      unlinkedRoot = true;
      unlinkedRootStepIds.push(s.stepId);
    }

    nodes.push({
      id: nodeId,
      kind: "SPAN",
      label: `${s.component}.${s.operation}`,
      status: isFailed ? "FAILED" : s.status,
      durationMs: s.durationMs,
      unlinkedRoot,
      missingParentSpanId,
    });
  }

  // 2. Outbox events & Consumer processing ledger links by eventId
  const outboxIds = new Set<string>();
  for (const ev of params.outboxEvents || []) {
    if (!ev.eventId) continue;
    const evNodeId = `outbox:${ev.eventId}`;
    outboxIds.add(ev.eventId);
    nodes.push({
      id: evNodeId,
      kind: "OUTBOX_EVENT",
      label: ev.type || ev.eventId,
      status: ev.deliveryStatus || "PENDING",
    });
    if (rootId) {
      edges.push({ from: rootId, to: evNodeId, kind: "CROSS_PROCESS" });
    }
  }

  for (const c of params.consumerLedger || []) {
    const cNodeId = `consumer:${c.consumerName}:${c.eventId}`;
    nodes.push({
      id: cNodeId,
      kind: "CONSUMER",
      label: c.consumerName,
      status: c.status,
    });
    if (outboxIds.has(c.eventId)) {
      edges.push({
        from: `outbox:${c.eventId}`,
        to: cNodeId,
        kind: "OUTBOX_CONSUMER",
      });
    }
  }

  // 3. PendingApproval causal links (originTraceId -> approval -> resumedTraceId)
  for (const ap of params.pendingApprovals || []) {
    const apNodeId = `approval:${ap.approvalId}`;
    nodes.push({
      id: apNodeId,
      kind: "APPROVAL",
      label: `approval:${ap.approvalId}`,
      status: ap.status,
    });
    if (ap.originTraceId && rootId && `trace:${ap.originTraceId}` === rootId) {
      edges.push({ from: rootId, to: apNodeId, kind: "APPROVAL_LINK" });
    }
    if (ap.resumedTraceId && rootId && `trace:${ap.resumedTraceId}` === rootId) {
      edges.push({ from: apNodeId, to: rootId, kind: "APPROVAL_LINK" });
    }
  }

  // 4. Linked worker traces (parentTraceId -> worker traceId)
  for (const w of params.linkedWorkerTraces || []) {
    const wNodeId = `worker:${w.traceId}`;
    nodes.push({
      id: wNodeId,
      kind: "WORKER_TRACE",
      label: `${w.surface || "worker"}:${w.traceId}`,
      status: w.status || "UNKNOWN",
      durationMs: w.durationMs,
    });
    if (w.parentTraceId && rootId && `trace:${w.parentTraceId}` === rootId) {
      edges.push({ from: rootId, to: wNodeId, kind: "CROSS_PROCESS" });
    }
  }

  return { nodes, edges, missingParentRefs, unlinkedRootStepIds };
}
