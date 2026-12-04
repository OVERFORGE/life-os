"use client";

import React from "react";
import { ShieldCheck, ShieldAlert, RefreshCw, Loader2 } from "lucide-react";
import { ReplayVerificationDTO, SimulationRunDTO } from "../../types";

interface ReplayVerificationBadgeProps {
  activeRun: SimulationRunDTO | null;
  replayResult: ReplayVerificationDTO | null;
  isReplaying: boolean;
  onReplay: () => void;
}

export function ReplayVerificationBadge({
  activeRun,
  replayResult,
  isReplaying,
  onReplay,
}: ReplayVerificationBadgeProps) {
  const canReplay = Boolean(activeRun && (activeRun.currentDay ?? 0) > 0);

  return (
    <div className="rounded-lg border border-[#27272A] bg-[#0F0F10] p-3.5 space-y-2.5 font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {replayResult ? (
            replayResult.verified ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-950/50 border border-emerald-800/50 text-emerald-300 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                HASH MATCH ({replayResult.daysVerified}d Verified)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-red-950/50 border border-red-800/50 text-red-300 font-semibold">
                <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                HASH MISMATCH (Day {replayResult.firstDivergentDay})
              </span>
            )
          ) : (
            <span className="text-[#A1A1AA]">
              Deterministic Replay: {activeRun?.runHash ? `runHash ${activeRun.runHash.slice(0, 14)}…` : "Not yet run"}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onReplay}
          disabled={!canReplay || isReplaying}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded bg-[#18181B] hover:bg-[#27272A] text-white border border-[#27272A] transition-colors disabled:opacity-40"
        >
          {isReplaying ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E8414A]" />
              Replaying...
            </>
          ) : (
            <>
              <RefreshCw className="w-3.5 h-3.5 text-[#E8414A]" />
              Replay &amp; Verify
            </>
          )}
        </button>
      </div>

      {replayResult && !replayResult.verified && replayResult.diffPaths.length > 0 && (
        <div className="rounded border border-red-900/40 bg-red-950/20 p-2.5 space-y-1">
          <div className="text-[10px] text-red-300 uppercase tracking-wider">
            First Divergent Day {replayResult.firstDivergentDay} ({replayResult.date}) Diff Paths:
          </div>
          {replayResult.diffPaths.slice(0, 10).map((d, i) => (
            <div key={i} className="text-[11px] text-[#E4E4E7] flex flex-wrap gap-2">
              <span className="text-red-400">{d.path}</span>
              <span className="text-[#71717A]">stored={JSON.stringify(d.expected)}</span>
              <span className="text-amber-300">replayed={JSON.stringify(d.actual)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
