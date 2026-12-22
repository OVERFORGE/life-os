import { AsyncLocalStorage } from "node:async_hooks";
import { generateId } from "../../shared/ids";
import { sanitizeTracePayload } from "./TracePrivacy";

export type TraceSurface =
  | "aven_chat"
  | "voice"
  | "desktop_hud"
  | "kernel_dispatch"
  | "direct_api"
  | "inngest_worker";

export type TraceLayer =
  | "ingress"
  | "context"
  | "langgraph"
  | "llm"
  | "routing"
  | "kernel"
  | "outbox"
  | "synthesis"
  | "delivery";

export interface TraceStepRecord {
  stepId: string;
  parentSpanId?: string;
  layer: TraceLayer;
  component: string;
  operation: string;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  startedAtMs: number;
  durationMs: number;
  inputs?: any;
  decision?: any;
  outputs?: any;
  error?: string;
  errorCode?: string;
}

export interface TraceLlmCallRecord {
  callId: string;
  provider: string;
  model: string;
  startedAtMs: number;
  durationMs: number;
  promptPreview?: string;
  responsePreview?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  timestampMs?: number;
  error?: string;
}

export interface ProviderTelemetrySnapshot {
  provider: string;
  model: string;
  requestedModel?: string;
  attemptedModels?: string[];
  fallbackCount?: number;
  quotaDegraded?: boolean;
  latencyMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  timestamp?: number;
}

export interface ActiveTraceContext {
  traceId: string;
  parentTraceId?: string;
  requestId: string;
  executionId: string;
  conversationId?: string;
  userId: string;
  surface: TraceSurface;
  environment?: "production" | "simulation" | "test";
  startedAtMs: number;
  activeSpanStack: string[];
  langsmithRunId?: string;
  langsmithUrl?: string;
  errorCode?: string;
  providerTelemetry?: ProviderTelemetrySnapshot;
  worldModelMeta?: Record<string, any>;
  memoryRetrievalMeta?: Record<string, any>;
  replayEvidenceId?: string;
  steps: TraceStepRecord[];
  llmCalls: TraceLlmCallRecord[];
  kernelActionIds: string[];
  outboxEventIds: string[];
}

const traceStorage = new AsyncLocalStorage<ActiveTraceContext>();

export function getActiveTraceContext(): ActiveTraceContext | undefined {
  return traceStorage.getStore();
}

export function createTraceContext(params: {
  traceId?: string;
  parentTraceId?: string;
  requestId: string;
  executionId: string;
  conversationId?: string;
  userId: string;
  surface: TraceSurface;
  environment?: "production" | "simulation" | "test";
  langsmithRunId?: string;
  langsmithUrl?: string;
}): ActiveTraceContext {
  return {
    traceId: params.traceId || generateId("trc"),
    parentTraceId: params.parentTraceId,
    requestId: params.requestId,
    executionId: params.executionId,
    conversationId: params.conversationId,
    userId: params.userId,
    surface: params.surface,
    environment:
      params.environment ||
      (process.env.LIFEOS_RUNTIME_ENV === "simulation"
        ? "simulation"
        : process.env.NODE_ENV === "test"
          ? "test"
          : "production"),
    startedAtMs: Date.now(),
    activeSpanStack: [],
    langsmithRunId: params.langsmithRunId,
    langsmithUrl: params.langsmithUrl,
    steps: [],
    llmCalls: [],
    kernelActionIds: [],
    outboxEventIds: [],
  };
}

export function runWithTraceContext<T>(
  ctx: ActiveTraceContext,
  fn: () => Promise<T> | T
): Promise<T> | T {
  return traceStorage.run(ctx, fn);
}

export function recordTraceStep(step: Omit<TraceStepRecord, "stepId"> & { stepId?: string }): void {
  const ctx = traceStorage.getStore();
  if (!ctx) return;
  const parentSpanId =
    step.parentSpanId ??
    (ctx.activeSpanStack.length > 0
      ? ctx.activeSpanStack[ctx.activeSpanStack.length - 1]
      : undefined);
  ctx.steps.push({
    stepId: step.stepId || generateId("stp"),
    parentSpanId,
    layer: step.layer,
    component: step.component,
    operation: step.operation,
    status: step.status,
    startedAtMs: step.startedAtMs,
    durationMs: Math.max(0, step.durationMs),
    inputs: step.inputs !== undefined ? sanitizeTracePayload(step.inputs) : undefined,
    decision: step.decision !== undefined ? sanitizeTracePayload(step.decision) : undefined,
    outputs: step.outputs !== undefined ? sanitizeTracePayload(step.outputs) : undefined,
    error: step.error ? String(sanitizeTracePayload(step.error)) : undefined,
    errorCode: step.errorCode,
  });
}

export interface ActiveSpanHandle {
  spanId: string;
  parentSpanId?: string;
  setDecision: (decision: any) => void;
  setOutput: (output: any) => void;
  setErrorCode: (code: string) => void;
}

/**
 * Standard fail-open nested span wrapper.
 * Automatically captures parent/child span relationships, duration, sanitized payloads,
 * and error classification without ever altering the wrapped function's result or error.
 */
export async function withSpan<T>(
  opts: {
    layer: TraceLayer;
    component: string;
    operation: string;
    inputs?: any;
  },
  fn: (span: ActiveSpanHandle) => Promise<T> | T
): Promise<T> {
  const ctx = traceStorage.getStore();
  const spanId = generateId("stp");
  const parentSpanId =
    ctx && ctx.activeSpanStack.length > 0
      ? ctx.activeSpanStack[ctx.activeSpanStack.length - 1]
      : undefined;
  const startedAtMs = Date.now();
  let decision: any;
  let output: any;
  let errorCode: string | undefined;

  const handle: ActiveSpanHandle = {
    spanId,
    parentSpanId,
    setDecision: (d) => {
      decision = d;
    },
    setOutput: (o) => {
      output = o;
    },
    setErrorCode: (code) => {
      errorCode = code;
    },
  };

  if (ctx) {
    ctx.activeSpanStack.push(spanId);
  }
  try {
    const result = await fn(handle);
    try {
      recordTraceStep({
        stepId: spanId,
        parentSpanId,
        layer: opts.layer,
        component: opts.component,
        operation: opts.operation,
        status: "COMPLETED",
        startedAtMs,
        durationMs: Math.max(0, Date.now() - startedAtMs),
        inputs: opts.inputs,
        decision,
        outputs: output,
      });
    } catch {
      // Fail-open observability
    }
    return result;
  } catch (err: any) {
    try {
      const code = errorCode || err?.code || err?.name || "SPAN_ERROR";
      if (ctx && !ctx.errorCode) {
        ctx.errorCode = String(code);
      }
      recordTraceStep({
        stepId: spanId,
        parentSpanId,
        layer: opts.layer,
        component: opts.component,
        operation: opts.operation,
        status: "FAILED",
        startedAtMs,
        durationMs: Math.max(0, Date.now() - startedAtMs),
        inputs: opts.inputs,
        decision,
        error: err?.message || String(err),
        errorCode: String(code),
      });
    } catch {
      // Fail-open observability
    }
    throw err;
  } finally {
    if (ctx) {
      const idx = ctx.activeSpanStack.lastIndexOf(spanId);
      if (idx !== -1) {
        ctx.activeSpanStack.splice(idx, 1);
      }
    }
  }
}

export function recordTraceLlmCall(call: Omit<TraceLlmCallRecord, "callId"> & { callId?: string }): void {
  const ctx = traceStorage.getStore();
  if (!ctx) return;
  ctx.llmCalls.push({
    callId: call.callId || generateId("llm"),
    model: call.model,
    provider: call.provider,
    promptPreview: call.promptPreview !== undefined ? sanitizeTracePayload(call.promptPreview) : undefined,
    responsePreview: call.responsePreview !== undefined ? sanitizeTracePayload(call.responsePreview) : undefined,
    startedAtMs: call.startedAtMs,
    durationMs: Math.max(0, call.durationMs),
    error: call.error ? String(sanitizeTracePayload(call.error)) : undefined,
  });
}

export function linkTraceAction(actionId?: string): void {
  if (!actionId) return;
  const ctx = traceStorage.getStore();
  if (!ctx) return;
  if (!ctx.kernelActionIds.includes(actionId)) {
    ctx.kernelActionIds.push(actionId);
  }
}

export function linkTraceOutboxEvent(eventId?: string): void {
  if (!eventId) return;
  const ctx = traceStorage.getStore();
  if (!ctx) return;
  if (!ctx.outboxEventIds.includes(eventId)) {
    ctx.outboxEventIds.push(eventId);
  }
}
