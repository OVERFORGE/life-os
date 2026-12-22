const SECRET_KEY_PATTERN =
  /(authorization|cookie|set-cookie|token|secret|password|apikey|api_key|privatekey|private_key|signature|hmac|credential)/i;

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const SK_KEY_PATTERN = /\b(sk|gsk|pk|xox[baprs])-[A-Za-z0-9_\-]{12,}/g;

/**
 * Redacts credentials, tokens, cookies, signatures, and API keys from any payload
 * returned by admin observability endpoints.
 */
export function sanitizeTracePayload<T = any>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) return value;

  if (typeof value === "string") {
    return value
      .replace(BEARER_PATTERN, "Bearer [REDACTED]")
      .replace(SK_KEY_PATTERN, "$1-[REDACTED]") as unknown as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeTracePayload(item, depth + 1)) as unknown as T;
  }

  if (value instanceof Date) return value;

  if (typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(value as Record<string, any>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeTracePayload(val, depth + 1);
      }
    }
    return out as T;
  }

  return value;
}

export interface DeterministicRcaResult {
  observedFacts: string[];
  hypotheses: string[];
  failedSteps: Array<{
    stepId: string;
    component: string;
    operation: string;
    errorCode?: string;
    error?: string;
    durationMs: number;
  }>;
  slowestStep: {
    stepId: string;
    component: string;
    operation: string;
    durationMs: number;
  } | null;
  integrityChecks: {
    hasOutboxEvents: boolean;
    hasMutationReceipts: boolean;
    failedConsumers: number;
    pendingApprovals: number;
    orphanOutboxDetected: boolean;
  };
}

/**
 * Builds an honest, deterministic Facts-vs-Hypotheses root cause summary from
 * durable trace records without fabricating AI certainty.
 */
export function buildDeterministicRca(params: {
  trace: any;
  audits: any[];
  outboxEvents: any[];
  mutationReceipts: any[];
  consumerLedger: any[];
  pendingApprovals: any[];
}): DeterministicRcaResult {
  const { trace, audits, outboxEvents, mutationReceipts, consumerLedger, pendingApprovals } = params;
  const steps: any[] = Array.isArray(trace?.steps) ? trace.steps : [];

  const failedSteps = steps
    .filter((s) => s.status === "FAILED" || Boolean(s.error))
    .map((s) => ({
      stepId: String(s.stepId || ""),
      component: String(s.component || "unknown"),
      operation: String(s.operation || "unknown"),
      errorCode: s.errorCode,
      error: s.error,
      durationMs: Number(s.durationMs || 0),
    }));

  let slowestStep: DeterministicRcaResult["slowestStep"] = null;
  for (const s of steps) {
    const dur = Number(s.durationMs || 0);
    if (!slowestStep || dur > slowestStep.durationMs) {
      slowestStep = {
        stepId: String(s.stepId || ""),
        component: String(s.component || "unknown"),
        operation: String(s.operation || "unknown"),
        durationMs: dur,
      };
    }
  }

  const failedConsumers = consumerLedger.filter(
    (c) => c.status === "FAILED_RETRYABLE" || c.status === "FAILED_TERMINAL"
  ).length;
  const orphanOutboxDetected =
    outboxEvents.length > 0 && consumerLedger.length === 0 && trace?.status !== "RUNNING";

  const observedFacts: string[] = [];
  observedFacts.push(`Trace status is ${trace?.status || "UNKNOWN"} (${Number(trace?.durationMs || 0)}ms total).`);
  observedFacts.push(`Recorded ${steps.length} span(s), ${audits.length} action audit(s), ${outboxEvents.length} outbox event(s), and ${mutationReceipts.length} mutation receipt(s).`);
  if (failedSteps.length > 0) {
    observedFacts.push(`${failedSteps.length} span(s) failed; first failure at ${failedSteps[0].component}.${failedSteps[0].operation}.`);
  }
  if (failedConsumers > 0) {
    observedFacts.push(`${failedConsumers} consumer ledger entry/entries reported FAILED_RETRYABLE or FAILED_TERMINAL.`);
  }
  if (pendingApprovals.length > 0) {
    observedFacts.push(`${pendingApprovals.length} pending/resolved HITL approval record(s) linked to this execution.`);
  }
  if (orphanOutboxDetected) {
    observedFacts.push(`Outbox events exist without corresponding consumer processing ledger records.`);
  }

  const hypotheses: string[] = [];
  if (failedSteps.length > 0) {
    const first = failedSteps[0];
    hypotheses.push(
      `[Hypothesis] Primary failure likely originated in ${first.component}.${first.operation}${first.errorCode ? ` (errorCode=${first.errorCode})` : ""}.`
    );
  }
  if (orphanOutboxDetected) {
    hypotheses.push(
      `[Hypothesis] Background worker or Inngest dispatch may not have drained the outbox events yet or failed before claiming leases.`
    );
  }
  if (failedConsumers > 0) {
    hypotheses.push(
      `[Hypothesis] Downstream projection may be stale until failed consumer ledger entries succeed on retry.`
    );
  }
  if (slowestStep && trace?.durationMs && slowestStep.durationMs > trace.durationMs * 0.6 && slowestStep.durationMs > 500) {
    hypotheses.push(
      `[Hypothesis] Latency is dominated by ${slowestStep.component}.${slowestStep.operation} (${slowestStep.durationMs}ms of ${trace.durationMs}ms).`
    );
  }
  if (hypotheses.length === 0) {
    hypotheses.push(
      `[Hypothesis] No anomalies detected in recorded spans, receipts, or consumer ledger entries.`
    );
  }

  return {
    observedFacts,
    hypotheses,
    failedSteps,
    slowestStep,
    integrityChecks: {
      hasOutboxEvents: outboxEvents.length > 0,
      hasMutationReceipts: mutationReceipts.length > 0,
      failedConsumers,
      pendingApprovals: pendingApprovals.length,
      orphanOutboxDetected,
    },
  };
}
