"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, GitCompare, RefreshCw } from "lucide-react";

export function ErrorExplorerPanel({
  environmentFilter,
  onOpenTrace,
}: {
  environmentFilter: string;
  onOpenTrace: (traceId: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<any[]>([]);
  const [recent, setRecent] = useState<any[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const qs = environmentFilter !== "ALL" ? `?environment=${encodeURIComponent(environmentFilter)}` : "";
      const res = await fetch(`/api/admin/observability/errors${qs}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to load errors");
        return;
      }
      setGroups(data.groups || []);
      setRecent(data.recent || []);
      setErrorMsg(null);
    } catch (e: any) {
      setErrorMsg(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [environmentFilter]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-rose-400">
          <AlertTriangle className="w-4 h-4" />
          Error Explorer (Last 7 Days)
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono bg-stone-900 border border-stone-700 text-stone-200 hover:bg-stone-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-xs font-mono text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="bg-stone-950 border border-stone-800 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-stone-800 text-[11px] font-mono uppercase text-stone-400">
          Grouped Failures ({groups.length})
        </div>
        {loading ? (
          <div className="p-6 text-xs font-mono text-stone-500">Loading error groups...</div>
        ) : groups.length === 0 ? (
          <div className="p-6 text-xs font-mono text-stone-500">No failed spans recorded in the selected window.</div>
        ) : (
          <div className="divide-y divide-stone-900">
            {groups.map((g, idx) => (
              <div key={idx} className="p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-mono text-rose-300 font-semibold">
                    {g.component}.{g.operation} · <span className="text-amber-300">{g.errorCode}</span>
                  </div>
                  <div className="text-xs text-stone-400 truncate">
                    {g.sampleError || "No error detail recorded"}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200">
                    ×{g.count}
                  </span>
                  {g.sampleTraceId && (
                    <button
                      type="button"
                      onClick={() => onOpenTrace(g.sampleTraceId)}
                      className="text-xs font-mono text-amber-300 hover:underline"
                    >
                      Inspect Trace
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {recent.length > 0 && (
        <div className="bg-stone-950 border border-stone-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-stone-800 text-[11px] font-mono uppercase text-stone-400">
            Recent Failed Traces ({recent.length})
          </div>
          <div className="divide-y divide-stone-900 max-h-[36vh] overflow-y-auto">
            {recent.map((t) => (
              <button
                key={t.traceId}
                type="button"
                onClick={() => onOpenTrace(t.traceId)}
                className="w-full text-left p-3 hover:bg-stone-900/70 transition flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono text-stone-200 truncate">
                    {t.traceId} · {t.surface} · {t.errorCode || "UNCLASSIFIED"}
                  </div>
                  <div className="text-[11px] text-stone-400 truncate">
                    {t.userMessagePreview || t.terminationReason}
                  </div>
                </div>
                <span className="text-[10px] font-mono text-stone-500 shrink-0">
                  {new Date(t.startedAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function SimulationComparePanel() {
  const [runs, setRuns] = useState<any[]>([]);
  const [runA, setRunA] = useState("");
  const [runB, setRunB] = useState("");
  const [comparison, setComparison] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRuns = async (a?: string, b?: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (a && b) {
        params.set("runA", a);
        params.set("runB", b);
      }
      const res = await fetch(`/api/admin/observability/simulations/compare?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Simulation database unavailable");
        setRuns([]);
        return;
      }
      setRuns(data.runs || []);
      setComparison(data.comparison || null);
      setErrorMsg(null);
    } catch (e: any) {
      setErrorMsg(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRuns();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-400">
          <GitCompare className="w-4 h-4" />
          Simulation Persona Comparator (lifeos_simulation)
        </div>
        <button
          type="button"
          onClick={() => void loadRuns(runA, runB)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono bg-stone-900 border border-stone-700 text-stone-200 hover:bg-stone-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Compare
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 text-xs font-mono text-amber-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <select
          value={runA}
          onChange={(e) => setRunA(e.target.value)}
          className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
        >
          <option value="">Select Run A...</option>
          {runs.map((r) => (
            <option key={r.runUid} value={r.runUid}>
              {r.personaName} · {r.runUid} ({r.status})
            </option>
          ))}
        </select>
        <select
          value={runB}
          onChange={(e) => setRunB(e.target.value)}
          className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
        >
          <option value="">Select Run B...</option>
          {runs.map((r) => (
            <option key={r.runUid} value={r.runUid}>
              {r.personaName} · {r.runUid} ({r.status})
            </option>
          ))}
        </select>
      </div>

      {comparison && (
        <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-2 text-xs font-mono">
          <div className="text-amber-300 font-semibold">
            Hash Match: {comparison.hashMatch ? "IDENTICAL" : "DIVERGED"} · Day Delta: {comparison.dayDelta}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-stone-300">
            <div className="p-3 rounded bg-stone-900 border border-stone-800">
              <div>Run A: {comparison.runA.runUid}</div>
              <div>Snapshots: {comparison.snapshotCountA}</div>
              <div className="truncate text-stone-500">Hash: {comparison.runA.runHash || "—"}</div>
            </div>
            <div className="p-3 rounded bg-stone-900 border border-stone-800">
              <div>Run B: {comparison.runB.runUid}</div>
              <div>Snapshots: {comparison.snapshotCountB}</div>
              <div className="truncate text-stone-500">Hash: {comparison.runB.runHash || "—"}</div>
            </div>
          </div>
        </div>
      )}

      <div className="bg-stone-950 border border-stone-800 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-stone-800 text-[11px] font-mono uppercase text-stone-400">
          Recent Simulation Runs ({runs.length})
        </div>
        {loading ? (
          <div className="p-6 text-xs font-mono text-stone-500">Loading simulation runs...</div>
        ) : runs.length === 0 ? (
          <div className="p-6 text-xs font-mono text-stone-500">No runs found in lifeos_simulation.</div>
        ) : (
          <div className="divide-y divide-stone-900">
            {runs.map((r) => (
              <div key={r.runUid} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <div>
                  <div className="text-stone-200">{r.personaName} · {r.runUid}</div>
                  <div className="text-[10px] text-stone-500">
                    Day {r.currentDay} · Tick {r.tick} · Hash {r.runHash ? r.runHash.slice(0, 12) : "—"}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-stone-900 border border-stone-700 text-stone-300">
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
