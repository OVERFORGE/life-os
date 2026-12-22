"use client";

import React, { useMemo } from "react";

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
  steps,
  totalDurationMs,
  activeStepIdx,
  onSelectStep,
}: {
  steps: SpanLike[];
  totalDurationMs: number;
  activeStepIdx: number;
  onSelectStep: (idx: number) => void;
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

  const componentEdges = useMemo(() => {
    const nodes = new Map<string, { component: string; count: number; failed: number; totalMs: number }>();
    const edges = new Map<string, { from: string; to: string; count: number }>();

    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const existing = nodes.get(s.component) || {
        component: s.component,
        count: 0,
        failed: 0,
        totalMs: 0,
      };
      existing.count += 1;
      if (s.status === "FAILED" || s.error) existing.failed += 1;
      existing.totalMs += Number(s.durationMs || 0);
      nodes.set(s.component, existing);

      if (i > 0) {
        const prev = steps[i - 1].component;
        if (prev !== s.component) {
          const edgeKey = `${prev}=>${s.component}`;
          const e = edges.get(edgeKey) || { from: prev, to: s.component, count: 0 };
          e.count += 1;
          edges.set(edgeKey, e);
        }
      }
    }

    return {
      nodes: Array.from(nodes.values()),
      edges: Array.from(edges.values()),
    };
  }, [steps]);

  if (steps.length === 0) {
    return null;
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* Waterfall Timeline */}
      <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
            Waterfall Timeline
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

      {/* Dynamic Runtime Component Graph */}
      <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
            Dynamic Component Graph
          </div>
          <div className="text-[10px] font-mono text-stone-500">
            {componentEdges.nodes.length} nodes · {componentEdges.edges.length} edges
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-h-[14vh] overflow-y-auto">
          {componentEdges.nodes.map((node) => (
            <div
              key={node.component}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono ${
                node.failed > 0
                  ? "bg-rose-500/10 border-rose-500/40 text-rose-200"
                  : "bg-stone-900 border-stone-800 text-stone-200"
              }`}
            >
              <div className="font-semibold">{node.component}</div>
              <div className="text-[10px] text-stone-400">
                {node.count}× · {node.totalMs}ms
                {node.failed > 0 ? ` · ${node.failed} err` : ""}
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-1 max-h-[12vh] overflow-y-auto border-t border-stone-800/80 pt-2">
          {componentEdges.edges.map((edge) => (
            <div
              key={`${edge.from}->${edge.to}`}
              className="text-[10px] font-mono text-stone-400 flex items-center justify-between"
            >
              <span className="truncate">
                <span className="text-stone-200">{edge.from}</span> →{" "}
                <span className="text-amber-300">{edge.to}</span>
              </span>
              <span>×{edge.count}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
