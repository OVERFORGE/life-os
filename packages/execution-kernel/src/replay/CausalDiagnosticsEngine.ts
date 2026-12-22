import type {
  CausalChainNode,
  CausalDiagnosticReport,
} from "./ReplayContracts";

/**
 * Reconstructs a single ordered causal timeline across spans, audits,
 * outbox events, mutation receipts, consumer ledger rows, and HITL approvals.
 */
export class CausalDiagnosticsEngine {
  public static reconstruct(params: {
    trace: any;
    audits?: any[];
    outboxEvents?: any[];
    mutationReceipts?: any[];
    consumerLedger?: any[];
    pendingApprovals?: any[];
  }): CausalDiagnosticReport {
    const {
      trace,
      audits = [],
      outboxEvents = [],
      mutationReceipts = [],
      consumerLedger = [],
      pendingApprovals = [],
    } = params;

    const rawNodes: Array<Omit<CausalChainNode, "seq">> = [];
    const baseMs = trace?.startedAt ? new Date(trace.startedAt).getTime() : 0;

    rawNodes.push({
      kind: "INGRESS",
      id: String(trace?.requestId || trace?.traceId || "ingress"),
      label: `${trace?.surface || "unknown"} ingress`,
      status: String(trace?.status || "UNKNOWN"),
      timestampMs: baseMs,
    });

    for (const s of Array.isArray(trace?.steps) ? trace.steps : []) {
      const isFailed = s.status === "FAILED" || Boolean(s.error);
      rawNodes.push({
        kind: isFailed ? "FAILURE" : "SPAN",
        id: String(s.stepId || `${s.component}.${s.operation}`),
        label: `${s.component}.${s.operation}`,
        status: String(s.status || "UNKNOWN"),
        timestampMs: Number(s.startedAtMs || baseMs),
        detail: {
          durationMs: s.durationMs,
          errorCode: s.errorCode,
          error: s.error,
        },
      });
    }

    for (const a of audits) {
      rawNodes.push({
        kind: "ACTION_AUDIT",
        id: String(a.idempotencyKey || a.actionId || "audit"),
        label: `audit:${a.toolName || a.capabilityURN || a.actionId}`,
        status: String(a.status || "UNKNOWN"),
        timestampMs: a.timestamp ? new Date(a.timestamp).getTime() : baseMs,
      });
    }

    for (const ev of outboxEvents) {
      rawNodes.push({
        kind: "OUTBOX_EVENT",
        id: String(ev.eventId || "event"),
        label: `outbox:${ev.type || "domain_event"}`,
        status: String(ev.deliveryStatus || "PENDING"),
        timestampMs: ev.recordedAt ? new Date(ev.recordedAt).getTime() : baseMs,
      });
    }

    for (const r of mutationReceipts) {
      rawNodes.push({
        kind: "MUTATION_RECEIPT",
        id: String(r.receiptId || "receipt"),
        label: `receipt:${r.eventId || r.receiptId}`,
        status: "APPLIED",
        timestampMs: r.appliedAt ? new Date(r.appliedAt).getTime() : baseMs,
      });
    }

    for (const c of consumerLedger) {
      rawNodes.push({
        kind:
          c.status === "FAILED_RETRYABLE" || c.status === "FAILED_TERMINAL"
            ? "FAILURE"
            : "CONSUMER_LEDGER",
        id: `${c.consumerName || "consumer"}:${c.eventId || ""}`,
        label: `consumer:${c.consumerName}`,
        status: String(c.status || "UNKNOWN"),
        timestampMs: c.updatedAt ? new Date(c.updatedAt).getTime() : baseMs,
        detail: c.lastError ? { error: c.lastError } : undefined,
      });
    }

    for (const ap of pendingApprovals) {
      rawNodes.push({
        kind: "APPROVAL",
        id: String(ap.approvalId || "approval"),
        label: `approval:${ap.status || "PENDING"}`,
        status: String(ap.status || "PENDING"),
        timestampMs: ap.createdAt ? new Date(ap.createdAt).getTime() : baseMs,
      });
    }

    rawNodes.sort((a, b) => a.timestampMs - b.timestampMs);
    const chain: CausalChainNode[] = rawNodes.map((n, i) => ({ seq: i + 1, ...n }));
    const rootFailureNode = chain.find((n) => n.kind === "FAILURE") || null;

    const observedFacts: string[] = [
      `Reconstructed ${chain.length} causal node(s) for trace ${trace?.traceId || "unknown"}.`,
      `Terminal trace status: ${trace?.status || "UNKNOWN"}.`,
    ];
    if (rootFailureNode) {
      observedFacts.push(
        `First failure node in causal order: #${rootFailureNode.seq} (${rootFailureNode.label}, status=${rootFailureNode.status}).`
      );
    }

    const hypotheses: string[] = [];
    if (rootFailureNode) {
      hypotheses.push(
        `[Hypothesis] Root cause is most likely at or immediately upstream of #${rootFailureNode.seq} (${rootFailureNode.label}).`
      );
    } else {
      hypotheses.push(`[Hypothesis] No failure nodes were recorded in the causal chain.`);
    }

    return {
      traceId: String(trace?.traceId || ""),
      executionId: String(trace?.executionId || ""),
      status: String(trace?.status || "UNKNOWN"),
      chain,
      rootFailureNode,
      observedFacts,
      hypotheses,
    };
  }
}
