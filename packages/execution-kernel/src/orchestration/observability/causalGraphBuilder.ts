/**
 * causalGraphBuilder.ts
 *
 * Deterministic causal graph builder constructed STRICTLY from persisted causal IDs.
 * NEVER fabricates edges from adjacent array positions.
 * Explicitly reports unlinked roots, missing parent span references, and unknown relationships.
 */

export type CausalNodeKind =
  | "TRACE"
  | "SPAN"
  | "ACTION_AUDIT"
  | "OUTBOX_EVENT"
  | "MUTATION_RECEIPT"
  | "CONSUMER"
  | "APPROVAL"
  | "WORKER_TRACE";

export type CausalEdgeKind =
  | "PARENT_TRACE"
  | "SPAN_PARENT"
  | "TRACE_ROOT"
  | "ACTION_AUDIT"
  | "OUTBOX_CONSUMER"
  | "MUTATION_RECEIPT"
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
  relationshipStatus?: "LINKED" | "UNKNOWN";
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
  unknownRelationshipNodeIds: string[];
}

export function buildCausalGraph(params: {
  traceId?: string;
  parentTraceId?: string;
  executionId?: string;
  steps: Array<{
    stepId: string;
    parentSpanId?: string;
    component: string;
    operation: string;
    status: string;
    durationMs?: number;
    error?: string;
  }>;
  audits?: Array<{
    actionId?: string;
    idempotencyKey?: string;
    executionId?: string;
    actionType?: string;
    capabilityURN?: string;
    status?: string;
  }>;
  outboxEvents?: Array<{ eventId: string; type?: string; deliveryStatus?: string }>;
  mutationReceipts?: Array<{ receiptId: string; eventId?: string }>;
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
  const unknownRelationshipNodeIds: string[] = [];

  const rootId = params.traceId ? `trace:${params.traceId}` : null;
  if (params.parentTraceId && params.parentTraceId !== params.traceId) {
    const parentTraceNodeId = `trace:${params.parentTraceId}`;
    nodes.push({
      id: parentTraceNodeId,
      kind: "TRACE",
      label: params.parentTraceId,
      status: "PARENT",
      relationshipStatus: "LINKED",
    });
    if (rootId) {
      edges.push({
        from: parentTraceNodeId,
        to: rootId,
        kind: "PARENT_TRACE",
      });
    }
  }

  if (rootId) {
    nodes.push({
      id: rootId,
      kind: "TRACE",
      label: params.traceId!,
      status: "ROOT",
      relationshipStatus: "LINKED",
    });
  }

  const stepIds = new Set(params.steps.map((s) => s.stepId));

  // 1. Spans + true parentSpanId edges (NEVER adjacent array edges!)
  for (const s of params.steps) {
    const nodeId = `span:${s.stepId}`;
    const isFailed = s.status === "FAILED" || Boolean(s.error);
    let missingParentSpanId: string | undefined;
    let unlinkedRoot = false;
    let relationshipStatus: "LINKED" | "UNKNOWN" = "LINKED";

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
        relationshipStatus = "UNKNOWN";
        unknownRelationshipNodeIds.push(nodeId);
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
      relationshipStatus = "UNKNOWN";
      unknownRelationshipNodeIds.push(nodeId);
    }

    nodes.push({
      id: nodeId,
      kind: "SPAN",
      label: `${s.component}.${s.operation}`,
      status: isFailed ? "FAILED" : s.status,
      durationMs: s.durationMs,
      unlinkedRoot,
      missingParentSpanId,
      relationshipStatus,
    });
  }

  // 2. Action audits linked strictly by executionId
  for (const a of params.audits || []) {
    const auditKey = a.actionId || a.idempotencyKey;
    if (!auditKey) continue;
    const aNodeId = `audit:${auditKey}`;
    const linked = Boolean(
      rootId && params.executionId && (!a.executionId || a.executionId === params.executionId)
    );
    if (linked && rootId) {
      edges.push({ from: rootId, to: aNodeId, kind: "ACTION_AUDIT" });
    } else {
      unknownRelationshipNodeIds.push(aNodeId);
    }
    nodes.push({
      id: aNodeId,
      kind: "ACTION_AUDIT",
      label: a.capabilityURN || a.actionType || auditKey,
      status: a.status || "RECORDED",
      relationshipStatus: linked ? "LINKED" : "UNKNOWN",
    });
  }

  // 3. Outbox events, mutation receipts & consumer processing ledger links by eventId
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
      relationshipStatus: rootId ? "LINKED" : "UNKNOWN",
    });
    if (rootId) {
      edges.push({ from: rootId, to: evNodeId, kind: "CROSS_PROCESS" });
    } else {
      unknownRelationshipNodeIds.push(evNodeId);
    }
  }

  for (const r of params.mutationReceipts || []) {
    if (!r.receiptId) continue;
    const rNodeId = `receipt:${r.receiptId}`;
    const linked = Boolean(r.eventId && outboxIds.has(r.eventId));
    if (linked) {
      edges.push({
        from: `outbox:${r.eventId}`,
        to: rNodeId,
        kind: "MUTATION_RECEIPT",
      });
    } else {
      unknownRelationshipNodeIds.push(rNodeId);
    }
    nodes.push({
      id: rNodeId,
      kind: "MUTATION_RECEIPT",
      label: `receipt:${r.receiptId}`,
      status: "APPLIED",
      relationshipStatus: linked ? "LINKED" : "UNKNOWN",
    });
  }

  for (const c of params.consumerLedger || []) {
    const cNodeId = `consumer:${c.consumerName}:${c.eventId}`;
    const linked = outboxIds.has(c.eventId);
    nodes.push({
      id: cNodeId,
      kind: "CONSUMER",
      label: c.consumerName,
      status: c.status,
      relationshipStatus: linked ? "LINKED" : "UNKNOWN",
    });
    if (linked) {
      edges.push({
        from: `outbox:${c.eventId}`,
        to: cNodeId,
        kind: "OUTBOX_CONSUMER",
      });
    } else {
      unknownRelationshipNodeIds.push(cNodeId);
    }
  }

  // 4. PendingApproval causal links (originTraceId -> approval -> resumedTraceId)
  for (const ap of params.pendingApprovals || []) {
    const apNodeId = `approval:${ap.approvalId}`;
    let linked = false;
    if (ap.originTraceId && rootId && `trace:${ap.originTraceId}` === rootId) {
      edges.push({ from: rootId, to: apNodeId, kind: "APPROVAL_LINK" });
      linked = true;
    }
    if (ap.resumedTraceId && rootId && `trace:${ap.resumedTraceId}` === rootId) {
      edges.push({ from: apNodeId, to: rootId, kind: "APPROVAL_LINK" });
      linked = true;
    }
    if (!linked) {
      unknownRelationshipNodeIds.push(apNodeId);
    }
    nodes.push({
      id: apNodeId,
      kind: "APPROVAL",
      label: `approval:${ap.approvalId}`,
      status: ap.status,
      relationshipStatus: linked ? "LINKED" : "UNKNOWN",
    });
  }

  // 5. Linked worker traces (parentTraceId -> worker traceId)
  for (const w of params.linkedWorkerTraces || []) {
    const wNodeId = `worker:${w.traceId}`;
    const linked = Boolean(w.parentTraceId && rootId && `trace:${w.parentTraceId}` === rootId);
    if (linked && rootId) {
      edges.push({ from: rootId, to: wNodeId, kind: "CROSS_PROCESS" });
    } else {
      unknownRelationshipNodeIds.push(wNodeId);
    }
    nodes.push({
      id: wNodeId,
      kind: "WORKER_TRACE",
      label: `${w.surface || "worker"}:${w.traceId}`,
      status: w.status || "UNKNOWN",
      durationMs: w.durationMs,
      relationshipStatus: linked ? "LINKED" : "UNKNOWN",
    });
  }

  return {
    nodes,
    edges,
    missingParentRefs,
    unlinkedRootStepIds,
    unknownRelationshipNodeIds,
  };
}
