"use client";

import React, { useMemo } from "react";
import { buildCausalGraph } from "@/features/admin/observability/causalGraphBuilder";

export interface SpanLike {
  stepId: string;
  parentSpanId?: string;
  layer: string;
  component: string;
  operation: string;
  status: string;
  startedAtMs: number;
  durationMs: number;
  errorCode?: string;
  error?: string;
}

export function TraceWaterfallAndGraph({
  traceId,
  parentTraceId,
  executionId,
  steps,
  totalDurationMs,
  activeStepIdx,
  onSelectStep,
  audits,
  outboxEvents,
  mutationReceipts,
  consumerLedger,
  pendingApprovals,
  linkedWorkerTraces,
}: {
  traceId?: string;
  parentTraceId?: string;
  executionId?: string;
  steps: SpanLike[];
  totalDurationMs: number;
  activeStepIdx: number;
  onSelectStep: (idx: number) => void;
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
}) {
  const { minStart, spanWindow, depths } = useMemo(() => {
    if (steps.length === 0) {
      return { minStart: 0, spanWindow: 1, depths: [] as number[] };
    }
    const starts = steps.map((s) => Number(s.startedAtMs || 0)).filter((v) => v > 0);
    const minS = starts.length ? Math.min(...starts) : 0;
    const maxEnd = Math.max(
      minS + Math.max(1, totalDurationMs),
      ...steps.map((s) => Number(s.startedAtMs || minS) + Number(s.durationMs || 0))
    );
    const byId = new Map<string, SpanLike>();
    steps.forEach((s) => byId.set(s.stepId, s));

    const computeDepth = (s: SpanLike, seen = new Set<string>()): number => {
      if (!s.parentSpanId || seen.has(s.stepId)) return 0;
      const parent = byId.get(s.parentSpanId);
      if (!parent) return 0;
      seen.add(s.stepId);
      return 1 + computeDepth(parent, seen);
    };

    return {
      minStart: minS,
      spanWindow: Math.max(1, maxEnd - minS),
      depths: steps.map((s) => Math.min(5, computeDepth(s))),
    };
  }, [steps, totalDurationMs]);

  const causalGraph = useMemo(
    () =>
      buildCausalGraph({
        traceId,
        parentTraceId,
        executionId,
        steps,
        audits,
        outboxEvents,
        mutationReceipts,
        consumerLedger,
        pendingApprovals,
        linkedWorkerTraces,
      }),
    [
      traceId,
      parentTraceId,
      executionId,
      steps,
      audits,
      outboxEvents,
      mutationReceipts,
      consumerLedger,
      pendingApprovals,
      linkedWorkerTraces,
    ]
  );

  if (steps.length === 0 && causalGraph.nodes.length === 0) {
    return null;
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* Waterfall Timeline */}
      <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
            Causal Waterfall Timeline
          </div>
          <div className="text-[10px] font-mono text-stone-500">
            Window: {spanWindow}ms
          </div>
        </div>
        <div className="space-y-1.5 max-h-[28vh] overflow-y-auto pr-1">
          {steps.map((s, idx) => {
            const startOffset = s.startedAtMs && minStart ? Math.max(0, s.startedAtMs - minStart) : 0;
            const leftPct = Math.min(96, (startOffset / spanWindow) * 100);
            const widthPct = Math.max(2, Math.min(100 - leftPct, ((s.durationMs || 1) / spanWindow) * 100));
            const depth = depths[idx] || 0;
            const isFailed = s.status === "FAILED" || Boolean(s.error);

            return (
              <button
                key={s.stepId || idx}
                type="button"
                onClick={() => onSelectStep(idx)}
                className={`w-full text-left rounded px-2 py-1 transition ${
                  idx === activeStepIdx ? "bg-stone-900 ring-1 ring-amber-500/40" : "hover:bg-stone-900/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono mb-0.5">
                  <span
                    className="truncate text-stone-300"
                    style={{ paddingLeft: `${depth * 10}px` }}
                  >
                    {depth > 0 ? "└ " : ""}
                    {s.component}.{s.operation}
                  </span>
                  <span className={isFailed ? "text-rose-400" : "text-stone-400"}>
                    {s.durationMs}ms
                  </span>
                </div>
                <div className="h-1.5 w-full bg-stone-900 rounded overflow-hidden relative">
                  <div
                    className={`h-full rounded absolute ${
                      isFailed ? "bg-rose-500" : idx === activeStepIdx ? "bg-amber-400" : "bg-emerald-500/80"
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* True Causal Relationship Graph */}
      <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
            Causal Relationship Graph
          </div>
          <div className="text-[10px] font-mono text-stone-500">
            {causalGraph.nodes.length} nodes · {causalGraph.edges.length} causal edges
          </div>
        </div>
        {causalGraph.missingParentRefs.length > 0 && (
          <div className="px-2.5 py-1.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-mono text-amber-200">
            {causalGraph.missingParentRefs.length} missing parentSpanId reference(s) detected (no edge fabricated).
          </div>
        )}
        {causalGraph.unknownRelationshipNodeIds.length > 0 && (
          <div className="px-2.5 py-1.5 rounded bg-stone-900 border border-stone-700 text-[10px] font-mono text-stone-300">
            {causalGraph.unknownRelationshipNodeIds.length} node(s) have UNKNOWN causal linkage.
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 max-h-[14vh] overflow-y-auto">
          {causalGraph.nodes.map((node) => (
            <div
              key={node.id}
              className={`px-2 py-1 rounded border text-[10px] font-mono ${
                node.status === "FAILED"
                  ? "bg-rose-500/10 border-rose-500/40 text-rose-200"
                  : node.kind === "OUTBOX_EVENT" || node.kind === "CONSUMER"
                    ? "bg-sky-500/10 border-sky-500/30 text-sky-200"
                    : node.kind === "APPROVAL"
                      ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                      : "bg-stone-900 border-stone-800 text-stone-200"
              }`}
            >
              <span className="opacity-60">{node.kind}:</span> {node.label}
              {node.missingParentSpanId ? " [missing parent]" : ""}
            </div>
          ))}
        </div>
        <div className="space-y-1 max-h-[12vh] overflow-y-auto border-t border-stone-800/80 pt-2">
          {causalGraph.edges.length === 0 ? (
            <div className="text-[10px] font-mono text-stone-500">
              No explicit causal edges recorded.
            </div>
          ) : (
            causalGraph.edges.map((edge, idx) => (
              <div
                key={`${edge.from}->${edge.to}:${idx}`}
                className="text-[10px] font-mono text-stone-400 flex items-center justify-between gap-2"
              >
                <span className="truncate">
                  <span className="text-stone-200">{edge.from}</span> →{" "}
                  <span className="text-amber-300">{edge.to}</span>
                </span>
                <span className="shrink-0 text-stone-500">{edge.kind}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
