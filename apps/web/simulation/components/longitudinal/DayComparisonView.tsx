"use client";

import React, { useState, useEffect } from "react";
import { ArrowRight, GitCompare, Loader2 } from "lucide-react";
import { DayComparisonDTO, DaySummaryDTO } from "../../types";
import { runtimeService } from "../../services/runtimeService";

interface DayComparisonViewProps {
  runUid: string;
  daySummaries: DaySummaryDTO[];
}

export function DayComparisonView({ runUid, daySummaries }: DayComparisonViewProps) {
  const maxDay = daySummaries.length > 0 ? daySummaries[daySummaries.length - 1].dayIndex : 1;
  const [fromDay, setFromDay] = useState<number>(1);
  const [toDay, setToDay] = useState<number>(maxDay);
  const [comparison, setComparison] = useState<DayComparisonDTO | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setToDay(maxDay);
  }, [maxDay]);

  const runCompare = async () => {
    if (daySummaries.length < 1) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await runtimeService.compareDays(runUid, fromDay, toDay);
      setComparison(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Day comparison failed.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (daySummaries.length >= 2) {
      runCompare();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runUid, maxDay]);

  if (daySummaries.length === 0) {
    return (
      <div className="rounded-xl border border-[#27272A] border-dashed bg-[#0F0F10] p-8 text-center font-mono text-xs text-[#71717A]">
        Run at least 1 day to compare day snapshots.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#27272A] bg-[#0F0F10] p-4 space-y-4 font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#27272A]">
        <div className="flex items-center gap-2 text-white font-semibold">
          <GitCompare className="w-4 h-4 text-[#E8414A]" />
          <span>Day-by-Day Delta Comparison</span>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="From Day"
            value={fromDay}
            onChange={(e) => setFromDay(Number(e.target.value))}
            className="h-8 px-2.5 rounded bg-[#18181B] border border-[#27272A] text-white"
          >
            {daySummaries.map((d) => (
              <option key={d.dayIndex} value={d.dayIndex}>
                Day {d.dayIndex} ({d.date})
              </option>
            ))}
          </select>
          <ArrowRight className="w-3.5 h-3.5 text-[#71717A]" />
          <select
            aria-label="To Day"
            value={toDay}
            onChange={(e) => setToDay(Number(e.target.value))}
            className="h-8 px-2.5 rounded bg-[#18181B] border border-[#27272A] text-white"
          >
            {daySummaries.map((d) => (
              <option key={d.dayIndex} value={d.dayIndex}>
                Day {d.dayIndex} ({d.date})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={runCompare}
            disabled={isLoading}
            className="h-8 px-3 rounded bg-[#E8414A] hover:bg-[#D62C35] text-white font-semibold disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Compare Days"}
          </button>
        </div>
      </div>

      {error && <div className="text-red-400">{error}</div>}

      {comparison && (
        <div className="space-y-4">
          {/* Categorical Transitions */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {Object.entries(comparison.categoricalTransitions).map(([k, v]) => (
              <div key={k} className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
                <div className="text-[10px] text-[#71717A] uppercase">{k}</div>
                <div className="mt-1 flex items-center gap-2 text-white">
                  <span>{v.from ?? "—"}</span>
                  <ArrowRight className="w-3 h-3 text-[#E8414A]" />
                  <span className="text-emerald-400 font-semibold">{v.to ?? "—"}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Numeric Deltas */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Object.entries(comparison.numericDeltas).map(([metric, delta]) => (
              <div key={metric} className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
                <div className="text-[10px] text-[#71717A]">{metric}</div>
                <div
                  className={`text-base font-bold mt-1 ${
                    delta === null
                      ? "text-[#71717A]"
                      : delta > 0
                        ? "text-emerald-400"
                        : delta < 0
                          ? "text-amber-400"
                          : "text-white"
                  }`}
                >
                  {delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
