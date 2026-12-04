"use client";

import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { DaySummaryDTO } from "../../types";

interface AnomalySummaryBannerProps {
  daySummaries: DaySummaryDTO[];
  onSelectDay?: (dayIndex: number) => void;
}

export function AnomalySummaryBanner({ daySummaries, onSelectDay }: AnomalySummaryBannerProps) {
  if (daySummaries.length === 0) return null;

  const allAnomalies = daySummaries.flatMap((d) =>
    (d.anomalies ?? []).map((a) => ({ ...a, dayIndex: d.dayIndex, date: d.date }))
  );

  if (allAnomalies.length === 0) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-900/40 bg-emerald-950/20 px-4 py-2.5 text-xs font-mono text-emerald-300">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>0 Anomalies Detected across {daySummaries.length} persisted day(s)</span>
        </div>
        <span className="text-[10px] text-emerald-400/80">CANONICAL INVARIANTS PASS</span>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-amber-900/50 bg-amber-950/20 p-3.5 space-y-2 font-mono text-xs">
      <div className="flex items-center gap-2 text-amber-300 font-semibold">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
        <span>{allAnomalies.length} Anomaly(ies) Detected</span>
      </div>
      <div className="space-y-1 max-h-32 overflow-y-auto">
        {allAnomalies.map((a, idx) => (
          <div
            key={`${a.dayIndex}-${a.code}-${idx}`}
            className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded bg-[#0F0F10] border border-[#27272A]"
          >
            <div className="min-w-0 truncate text-[#E4E4E7]">
              <span className="text-amber-400 mr-2">[Day {a.dayIndex}]</span>
              <span className="text-[#A1A1AA] mr-2">{a.code}</span>
              <span>{a.message}</span>
            </div>
            {onSelectDay && (
              <button
                type="button"
                onClick={() => onSelectDay(a.dayIndex)}
                className="shrink-0 text-[10px] text-[#E8414A] hover:underline"
              >
                Inspect Day {a.dayIndex}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
