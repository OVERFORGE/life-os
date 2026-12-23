"use client";

import React, { useEffect, useState } from "react";
import { Play, RefreshCw, Layers } from "lucide-react";

const PRE_STYLE =
  "p-3 rounded-lg bg-stone-900 border border-stone-800 whitespace-pre-wrap break-words text-xs font-mono leading-relaxed";

export function EventExplorerPanel() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const qs = statusFilter !== "ALL" ? `?status=${encodeURIComponent(statusFilter)}` : "";
      const res = await fetch(`/api/admin/observability/events${qs}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to load events");
        return;
      }
      setData(json);
      setErrorMsg(null);
    } catch (e: any) {
      setErrorMsg(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-sky-400">
          <Layers className="w-4 h-4" />
          Event Explorer (Outbox · Consumers · Receipts)
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="PUBLISHED">Published</option>
            <option value="FAILED">Failed</option>
            <option value="DEAD_LETTER">Dead Letter</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono bg-stone-900 border border-stone-700 text-stone-200 hover:bg-stone-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-xs font-mono text-rose-200">
          {errorMsg}
        </div>
      )}

      {data?.summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
          <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
            <div className="text-stone-500">Outbox Events</div>
            <div className="text-lg text-stone-100">{data.summary.outboxCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
            <div className="text-stone-500">Dead Letters</div>
            <div className="text-lg text-rose-300">{data.summary.deadLetterCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
            <div className="text-stone-500">Failed Consumers</div>
            <div className="text-lg text-amber-300">{data.summary.failedConsumers}</div>
          </div>
          <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
            <div className="text-stone-500">Mutation Receipts</div>
            <div className="text-lg text-emerald-300">{data.summary.receiptCount}</div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="p-6 text-xs font-mono text-stone-500 bg-stone-950 border border-stone-800 rounded-xl">
          Loading persisted outbox &amp; consumer records...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-2">
            <div className="text-[11px] font-mono uppercase text-stone-400">
              Outbox Events ({data?.outboxEvents?.length || 0})
            </div>
            <pre className={`${PRE_STYLE} max-h-[38vh] overflow-y-auto`}>
              {JSON.stringify(data?.outboxEvents || [], null, 2)}
            </pre>
          </div>
          <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-2">
            <div className="text-[11px] font-mono uppercase text-stone-400">
              Consumer Processing Ledger ({data?.consumerLedger?.length || 0})
            </div>
            <pre className={`${PRE_STYLE} max-h-[38vh] overflow-y-auto`}>
              {JSON.stringify(data?.consumerLedger || [], null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

const REPLAY_KIND_META: Record<
  string,
  { label: string; style: string; disclaimer: string }
> = {
  GENUINE_EXECUTION_REPLAY: {
    label: "GENUINE_EXECUTION_REPLAY",
    style: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
    disclaimer: "Executed through isolated ReplayHarness + ExecutionCoordinator using recorded evidence.",
  },
  POLICY_RE_EVALUATION: {
    label: "POLICY_RE_EVALUATION",
    style: "text-sky-300 border-sky-500/40 bg-sky-500/10",
    disclaimer: "Re-evaluated against overridden governance/routing policy inside isolated sandbox.",
  },
  DRY_RUN_EXECUTION: {
    label: "DRY_RUN_EXECUTION",
    style: "text-indigo-300 border-indigo-500/40 bg-indigo-500/10",
    disclaimer: "Validated DAG, waves, and resource claims with zero mutations.",
  },
  COUNTERFACTUAL_SIMULATION: {
    label: "COUNTERFACTUAL_SIMULATION",
    style: "text-purple-300 border-purple-500/40 bg-purple-500/10",
    disclaimer: "Simulated alternative inputs/tool outcomes in isolation — NOT a production execution.",
  },
  SNAPSHOT_COMPARISON_ONLY: {
    label: "SNAPSHOT_COMPARISON_ONLY",
    style: "text-amber-300 border-amber-500/40 bg-amber-500/10",
    disclaimer: "NOT a genuine execution replay — plan definition absent; compared stored snapshot only.",
  },
  INSUFFICIENT_REPLAY_EVIDENCE: {
    label: "INSUFFICIENT_REPLAY_EVIDENCE",
    style: "text-rose-300 border-rose-500/40 bg-rose-500/10",
    disclaimer: "Insufficient recorded evidence to replay this trace.",
  },
  REPLAY_FAILED: {
    label: "REPLAY_FAILED",
    style: "text-rose-300 border-rose-500/40 bg-rose-500/10",
    disclaimer: "Replay failed or was blocked by an isolation violation.",
  },
};

export function ReplayExplorerPanel({ defaultTraceId }: { defaultTraceId?: string | null }) {
  const [traceId, setTraceId] = useState(defaultTraceId || "");
  const [mode, setMode] = useState("PURE_RECORDED_REPLAY");
  const [seed, setSeed] = useState("1337");
  const [maxPlanStepsOverride, setMaxPlanStepsOverride] = useState("");
  const [forceRoutingOverride, setForceRoutingOverride] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (defaultTraceId && !traceId) setTraceId(defaultTraceId);
  }, [defaultTraceId, traceId]);

  const runReplay = async () => {
    if (!traceId.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const overridePolicy: Record<string, any> = {};
      if (mode === "POLICY_RE_EVALUATION") {
        if (maxPlanStepsOverride.trim()) {
          const parsed = Number.parseInt(maxPlanStepsOverride.trim(), 10);
          if (Number.isFinite(parsed) && parsed > 0) overridePolicy.maxPlanSteps = parsed;
        }
        if (forceRoutingOverride.trim()) {
          overridePolicy.forceRoutingStrategy = forceRoutingOverride.trim();
        }
      }

      const res = await fetch("/api/admin/observability/replay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          traceId: traceId.trim(),
          mode,
          seed: Number(seed) || 1337,
          overridePolicy: Object.keys(overridePolicy).length > 0 ? overridePolicy : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Replay failed");
        setResult(json.executionKind ? json : null);
        return;
      }
      setResult(json);
    } catch (e: any) {
      setErrorMsg(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  const kindMeta = result?.executionKind
    ? REPLAY_KIND_META[result.executionKind] || {
        label: result.executionKind,
        style: "text-stone-200 border-stone-700 bg-stone-900",
        disclaimer: "Isolated sandbox execution.",
      }
    : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-400">
        <Play className="w-4 h-4" />
        Replay Explorer (Isolated Sandbox · Never Production Execution)
      </div>

      <div className="p-2.5 rounded-lg bg-stone-950 border border-stone-800 text-[11px] font-mono text-stone-400">
        All replay modes run inside an isolated sandbox with zero production database writes, zero live LLM calls, and zero external side effects. Outcomes are never production executions.
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={traceId}
          onChange={(e) => setTraceId(e.target.value)}
          placeholder="Trace ID or Execution ID..."
          className="flex-1 min-w-[220px] px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
        />
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
        >
          <option value="PURE_RECORDED_REPLAY">Pure Recorded Replay</option>
          <option value="POLICY_RE_EVALUATION">Policy Re-Evaluation</option>
          <option value="DRY_RUN_PLANNER">Dry-Run Planner</option>
          <option value="COUNTERFACTUAL_SIMULATION">Counterfactual Simulation</option>
        </select>
        <input
          type="number"
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          placeholder="Seed"
          className="w-24 px-2.5 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
        />
        {mode === "POLICY_RE_EVALUATION" && (
          <>
            <input
              type="number"
              value={maxPlanStepsOverride}
              onChange={(e) => setMaxPlanStepsOverride(e.target.value)}
              placeholder="maxPlanSteps"
              className="w-32 px-2.5 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            />
            <input
              type="text"
              value={forceRoutingOverride}
              onChange={(e) => setForceRoutingOverride(e.target.value)}
              placeholder="routing override..."
              className="w-40 px-2.5 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            />
          </>
        )}
        <button
          type="button"
          disabled={loading || !traceId.trim()}
          onClick={() => void runReplay()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-mono bg-amber-500/20 border border-amber-500/50 text-amber-200 hover:bg-amber-500/30 disabled:opacity-40"
        >
          <Play className="w-3.5 h-3.5" />
          {loading ? "Running..." : "Run Replay"}
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-xs font-mono text-rose-200">
          {errorMsg}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {kindMeta && (
            <div className={`p-3 rounded-xl border text-xs font-mono ${kindMeta.style}`}>
              <div className="font-semibold">{kindMeta.label}</div>
              <div className="text-[11px] opacity-80 mt-0.5">{kindMeta.disclaimer}</div>
            </div>
          )}

          {Array.isArray(result.isolationViolations) && result.isolationViolations.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/50 text-xs font-mono text-rose-200">
              <div className="font-semibold">Isolation Violations Detected</div>
              <ul className="list-disc pl-5 mt-1 space-y-0.5">
                {result.isolationViolations.map((v: string, idx: number) => (
                  <li key={idx}>{v}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Evidence</div>
              <div className="text-stone-100">{result.evidenceCompleteness || "UNKNOWN"}</div>
            </div>
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Coordinator Invoked</div>
              <div className={result.coordinatorInvoked ? "text-emerald-300" : "text-amber-300"}>
                {result.coordinatorInvoked ? "YES" : "NO"}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Primary Divergence</div>
              <div className="text-stone-100">{result.replay?.comparison?.primaryDivergence || "NONE"}</div>
            </div>
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Missing Evidence</div>
              <div className="text-rose-300">{result.missingEvidence?.length || 0}</div>
            </div>
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Actions / LLM</div>
              <div className="text-stone-100">
                {result.replay?.replayedOutcome?.actionsExecuted ?? 0} /{" "}
                {result.replay?.replayedOutcome?.llmCallsReplayed ?? 0}
              </div>
            </div>
          </div>

          {Array.isArray(result.missingEvidence) && result.missingEvidence.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              {result.missingEvidence.map((m: string) => (
                <span
                  key={m}
                  className="px-2 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-200"
                >
                  missing: {m}
                </span>
              ))}
            </div>
          )}

          <pre className={`${PRE_STYLE} max-h-[46vh] overflow-y-auto`}>
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
