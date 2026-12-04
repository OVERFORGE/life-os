"use client";

import React, { useState, useEffect } from "react";
import { CheckCircle2, AlertTriangle, GitCompare, Loader2 } from "lucide-react";
import { RunComparisonDTO, SimulationRunDTO } from "../../types";
import { runtimeService } from "../../services/runtimeService";

interface RunComparisonViewProps {
  runs: SimulationRunDTO[];
  activeRun: SimulationRunDTO | null;
}

export function RunComparisonView({ runs, activeRun }: RunComparisonViewProps) {
  const completedOrStarted = runs.filter((r) => (r.currentDay ?? 0) > 0);
  const [runAUid, setRunAUid] = useState<string>(activeRun?.runUid ?? completedOrStarted[0]?.runUid ?? "");
  const [runBUid, setRunBUid] = useState<string>(completedOrStarted[1]?.runUid ?? completedOrStarted[0]?.runUid ?? "");
  const [result, setResult] = useState<RunComparisonDTO | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!runAUid && activeRun?.runUid) setRunAUid(activeRun.runUid);
    if (!runBUid && completedOrStarted.length > 1) {
      const other = completedOrStarted.find((r) => r.runUid !== (runAUid || activeRun?.runUid));
      if (other) setRunBUid(other.runUid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs.length, activeRun?.runUid]);

  const handleCompare = async () => {
    if (!runAUid || !runBUid) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await runtimeService.compareRuns(runAUid, runBUid);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Run comparison failed.");
    } finally {
      setIsLoading(false);
    }
  };

  if (completedOrStarted.length < 1) {
    return (
      <div className="rounded-xl border border-[#27272A] border-dashed bg-[#0F0F10] p-8 text-center font-mono text-xs text-[#71717A]">
        Execute at least one simulation run to compare runs or check Cross-Mode Parity.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#27272A] bg-[#0F0F10] p-4 space-y-4 font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#27272A]">
        <div className="flex items-center gap-2 text-white font-semibold">
          <GitCompare className="w-4 h-4 text-[#E8414A]" />
          <span>Run Comparison &amp; Cross-Mode Parity Diff</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Run A"
            value={runAUid}
            onChange={(e) => setRunAUid(e.target.value)}
            className="h-8 px-2.5 rounded bg-[#18181B] border border-[#27272A] text-white max-w-[240px]"
          >
            {completedOrStarted.map((r) => (
              <option key={r.runUid} value={r.runUid}>
                {r.runUid} ({r.mode}, {r.currentDay}d)
              </option>
            ))}
          </select>
          <span className="text-[#71717A]">vs</span>
          <select
            aria-label="Run B"
            value={runBUid}
            onChange={(e) => setRunBUid(e.target.value)}
            className="h-8 px-2.5 rounded bg-[#18181B] border border-[#27272A] text-white max-w-[240px]"
          >
            {completedOrStarted.map((r) => (
              <option key={r.runUid} value={r.runUid}>
                {r.runUid} ({r.mode}, {r.currentDay}d)
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCompare}
            disabled={!runAUid || !runBUid || isLoading}
            className="h-8 px-3 rounded bg-[#E8414A] hover:bg-[#D62C35] text-white font-semibold disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Compare Runs"}
          </button>
        </div>
      </div>

      {error && <div className="text-red-400">{error}</div>}

      {result && (
        <div className="space-y-4">
          <div
            className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 ${
              result.passed
                ? "border-emerald-800/50 bg-emerald-950/30 text-emerald-300"
                : "border-amber-800/50 bg-amber-950/30 text-amber-300"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {result.passed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              )}
              <span>
                {result.isCrossMode ? "Cross-Mode Parity" : "Same-Mode Comparison"}:{" "}
                {result.passed ? "PASSED" : "DIVERGENCE DETECTED"} ({result.daysCompared} days compared)
              </span>
            </div>
            <span className="text-[10px]">
              Mismatches: {result.categoricalMismatches.length} | Violations: {result.toleranceViolations.length}
            </span>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3 space-y-2">
            <div className="text-[10px] text-[#71717A] uppercase">
              Max Numeric Deltas Across {result.daysCompared} Days
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {Object.entries(result.maxNumericDeltas).map(([field, delta]) => (
                <div key={field} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#0F0F10] border border-[#27272A]">
                  <span className="text-[#A1A1AA] truncate mr-2">{field}</span>
                  <span className="text-emerald-400 font-semibold">{delta}</span>
                </div>
              ))}
            </div>
          </div>

          {result.categoricalMismatches.length > 0 && (
            <div className="rounded-lg border border-red-900/40 bg-red-950/20 p-3 space-y-1">
              <div className="text-[10px] text-red-300 uppercase">Categorical Mismatches</div>
              {result.categoricalMismatches.map((m, i) => (
                <div key={i} className="text-[11px] text-[#E4E4E7]">
                  Day {m.dayIndex} · {m.field}: {JSON.stringify(m.runA)} vs {JSON.stringify(m.runB)}
                </div>
              ))}
            </div>
          )}

          {result.toleranceViolations.length > 0 && (
            <div className="rounded-lg border border-amber-900/40 bg-amber-950/20 p-3 space-y-1">
              <div className="text-[10px] text-amber-300 uppercase">Tolerance Violations</div>
              {result.toleranceViolations.map((v, i) => (
                <div key={i} className="text-[11px] text-[#E4E4E7]">
                  Day {v.dayIndex} · {v.field}: delta={v.delta} (limit {v.tolerance})
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
