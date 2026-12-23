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

export function ReplayExplorerPanel({ defaultTraceId }: { defaultTraceId?: string | null }) {
  const [traceId, setTraceId] = useState(defaultTraceId || "");
  const [mode, setMode] = useState("PURE_RECORDED_REPLAY");
  const [seed, setSeed] = useState("1337");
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
      const res = await fetch("/api/admin/observability/replay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          traceId: traceId.trim(),
          mode,
          seed: Number(seed) || 1337,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Replay failed");
        setResult(null);
        return;
      }
      setResult(json);
    } catch (e: any) {
      setErrorMsg(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-400">
        <Play className="w-4 h-4" />
        Replay Explorer (Isolated · Fail-Closed · Zero Prod Side Effects)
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
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800">
              <div className="text-stone-500">Execution Kind</div>
              <div className="text-amber-300 text-[11px] break-all">{result.executionKind}</div>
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
              <div className="text-stone-500">Prod Side Effects</div>
              <div className="text-emerald-300">BLOCKED</div>
            </div>
          </div>

          <pre className={`${PRE_STYLE} max-h-[46vh] overflow-y-auto`}>
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
