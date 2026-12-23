import { AsyncLocalStorage } from "node:async_hooks";
import { generateId } from "../../shared/ids";
import { sanitizeTracePayload } from "./TracePrivacy";

export type TraceSurface =
  | "aven_chat"
  | "voice"
  | "desktop_hud"
  | "kernel_dispatch"
  | "direct_api"
  | "approval_resume"
  | "automation"
  | "outbox_consumer"
  | "simulation"
  | "replay"
  | "inngest_worker";

export type TraceEnvironment = "production" | "simulation" | "replay" | "test";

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
  environment?: TraceEnvironment;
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

// ---------------------------------------------------------------------------
// Fail-open incremental Live Span Event Bus (Workstream D6)
// ---------------------------------------------------------------------------

export interface TraceLiveEvent {
  seq: number;
  type: "span_started" | "span_completed" | "span_failed" | "trace_finalized";
  traceId: string;
  parentTraceId?: string;
  executionId: string;
  surface: TraceSurface;
  environment: TraceEnvironment;
  timestampMs: number;
  span?: Partial<TraceStepRecord>;
  status?: string;
}

type TraceLiveListener = (event: TraceLiveEvent) => void;

class TraceLiveEventBusImpl {
  private seq = 0;
  private droppedEvents = 0;
  private readonly buffer: TraceLiveEvent[] = [];
  private readonly MAX_BUFFER = 500;
  private readonly MAX_LISTENERS = 100;
  private readonly listeners = new Set<TraceLiveListener>();

  emit(event: Omit<TraceLiveEvent, "seq">): TraceLiveEvent {
    const full: TraceLiveEvent = { seq: ++this.seq, ...event };
    this.buffer.push(full);
    if (this.buffer.length > this.MAX_BUFFER) {
      this.buffer.shift();
      this.droppedEvents += 1;
    }
    for (const listener of this.listeners) {
      try {
        listener(full);
      } catch {
        // Fail-open: never break execution on subscriber error
      }
    }
    return full;
  }

  subscribe(listener: TraceLiveListener): () => void {
    if (this.listeners.size >= this.MAX_LISTENERS) {
      this.droppedEvents += 1;
      return () => { };
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSince(sinceSeq: number): TraceLiveEvent[] {
    if (!Number.isFinite(sinceSeq) || sinceSeq <= 0) {
      return this.buffer.slice(-50);
    }
    return this.buffer.filter((e) => e.seq > sinceSeq);
  }

  getLatestSeq(): number {
    return this.seq;
  }

  getStats(): { latestSeq: number; bufferSize: number; listenerCount: number; droppedEvents: number } {
    return {
      latestSeq: this.seq,
      bufferSize: this.buffer.length,
      listenerCount: this.listeners.size,
      droppedEvents: this.droppedEvents,
    };
  }

  resetForTests(): void {
    this.buffer.length = 0;
    this.seq = 0;
    this.droppedEvents = 0;
  }
}

const g = globalThis as unknown as { __lifeosTraceLiveBus?: TraceLiveEventBusImpl };
export const traceLiveEventBus: TraceLiveEventBusImpl =
  g.__lifeosTraceLiveBus || (g.__lifeosTraceLiveBus = new TraceLiveEventBusImpl());

// ---------------------------------------------------------------------------
// AsyncLocalStorage Trace Context
// ---------------------------------------------------------------------------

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
  environment?: TraceEnvironment;
  langsmithRunId?: string;
  langsmithUrl?: string;
  replayEvidenceId?: string;
}): ActiveTraceContext {
  const defaultEnv: TraceEnvironment =
    process.env.LIFEOS_RUNTIME_ENV === "simulation"
      ? "simulation"
      : process.env.LIFEOS_RUNTIME_ENV === "replay"
        ? "replay"
        : process.env.NODE_ENV === "test"
          ? "test"
          : "production";

  return {
    traceId: params.traceId || generateId("trc"),
    parentTraceId: params.parentTraceId,
    requestId: params.requestId,
    executionId: params.executionId,
    conversationId: params.conversationId,
    userId: params.userId,
    surface: params.surface,
    environment: params.environment || defaultEnv,
    startedAtMs: Date.now(),
    activeSpanStack: [],
    langsmithRunId: params.langsmithRunId,
    langsmithUrl: params.langsmithUrl,
    replayEvidenceId: params.replayEvidenceId,
    steps: [],
    llmCalls: [],
    kernelActionIds: [],
    outboxEventIds: [],
  };
}

export async function runWithTraceContext<T>(
  ctx: ActiveTraceContext,
  fn: () => Promise<T>
): Promise<T> {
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
  const record: TraceStepRecord = {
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
  };
  ctx.steps.push(record);
  try {
    traceLiveEventBus.emit({
      type: record.status === "FAILED" ? "span_failed" : "span_completed",
      traceId: ctx.traceId,
      parentTraceId: ctx.parentTraceId,
      executionId: ctx.executionId,
      surface: ctx.surface,
      environment: ctx.environment || "production",
      timestampMs: Date.now(),
      span: {
        stepId: record.stepId,
        parentSpanId: record.parentSpanId,
        layer: record.layer,
        component: record.component,
        operation: record.operation,
        status: record.status,
        durationMs: record.durationMs,
        errorCode: record.errorCode,
      },
      status: record.status,
    });
  } catch {
    // Fail-open
  }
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
 * Automatically captures parent/child span relationships, emits incremental live
 * span_started/span_completed events, and never alters the wrapped function's result or error.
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
    try {
      traceLiveEventBus.emit({
        type: "span_started",
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        executionId: ctx.executionId,
        surface: ctx.surface,
        environment: ctx.environment || "production",
        timestampMs: startedAtMs,
        span: {
          stepId: spanId,
          parentSpanId,
          layer: opts.layer,
          component: opts.component,
          operation: opts.operation,
          status: "RUNNING",
          startedAtMs,
        },
        status: "RUNNING",
      });
    } catch {
      // Fail-open
    }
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
