"use client";

import React from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from "recharts";
import { Calendar, AlertTriangle } from "lucide-react";
import { DaySummaryDTO, SimulationDaySnapshotDTO } from "../../types";

interface LongitudinalTimelineProps {
  daySummaries: DaySummaryDTO[];
  daySnapshotsByIndex: Record<number, SimulationDaySnapshotDTO>;
  selectedDayIndex: number | null;
  onSelectDay: (dayIndex: number) => void;
}

export function LongitudinalTimeline({
  daySummaries,
  daySnapshotsByIndex,
  selectedDayIndex,
  onSelectDay,
}: LongitudinalTimelineProps) {
  if (daySummaries.length === 0) {
    return (
      <div className="rounded-xl border border-[#27272A] border-dashed bg-[#0F0F10] p-8 text-center font-mono text-xs text-[#71717A]">
        No persisted day snapshots for this run yet. Click &quot;Run to End&quot; or &quot;Step +1 Day&quot; to execute.
      </div>
    );
  }

  const chartData = daySummaries.map((s) => {
    const snap = daySnapshotsByIndex[s.dayIndex];
    const calc = snap?.calculatedState;
    return {
      day: `D${s.dayIndex}`,
      dayIndex: s.dayIndex,
      capacity: calc?.capacity?.rawCapacity ?? null,
      demand: calc?.demand?.demandScore ?? null,
      sleepRecovery: calc?.sleepRecovery?.recoveryScore ?? null,
      cognitiveLoad: calc?.cognitiveState?.cognitiveLoad ?? null,
    };
  });

  const hasChartPoints = chartData.some((d) => d.capacity !== null || d.demand !== null);

  return (
    <div className="rounded-xl border border-[#27272A] bg-[#0F0F10] p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#A1A1AA]">
          <Calendar className="w-3.5 h-3.5 text-[#E8414A]" />
          <span>Longitudinal Timeline ({daySummaries.length} Days Persisted)</span>
        </div>
        <span className="text-[10px] font-mono text-[#71717A]">
          Click any day tile to inspect full Kernel V1.1 snapshot
        </span>
      </div>

      {/* Day Tile Strip */}
      <div className="flex flex-wrap gap-2">
        {daySummaries.map((d) => {
          const isSelected = selectedDayIndex === d.dayIndex;
          const snap = daySnapshotsByIndex[d.dayIndex];
          const lifeState = snap?.calculatedState?.lifeState?.state;
          const hasAnom = (d.anomalies?.length ?? 0) > 0;
          return (
            <button
              key={d.dayIndex}
              type="button"
              onClick={() => onSelectDay(d.dayIndex)}
              className={`px-3 py-2 rounded-lg border text-left font-mono transition-all min-w-[108px] ${
                isSelected
                  ? "border-[#E8414A] bg-[#E8414A]/10"
                  : "border-[#27272A] bg-[#18181B] hover:border-[#3F3F46]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-white">Day {d.dayIndex}</span>
                {hasAnom && <AlertTriangle className="w-3 h-3 text-amber-400" />}
              </div>
              <div className="text-[10px] text-[#71717A] mt-0.5">{d.date}</div>
              {lifeState && (
                <div className="text-[10px] text-[#E8414A] mt-0.5 truncate">{lifeState}</div>
              )}
              <div className="text-[9px] text-[#52525B] mt-0.5">
                #{d.canonicalDayHash.slice(0, 8)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Trajectory Chart (only from real loaded snapshots) */}
      {hasChartPoints && (
        <div className="h-52 w-full pt-2 border-t border-[#1E1E22]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272A" />
              <XAxis dataKey="day" stroke="#71717A" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 1]} stroke="#71717A" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#18181B",
                  border: "1px solid #27272A",
                  borderRadius: "8px",
                  fontSize: "11px",
                  fontFamily: "monospace",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "11px", fontFamily: "monospace" }} />
              <Line type="monotone" dataKey="capacity" name="Capacity" stroke="#34d399" strokeWidth={2} dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="demand" name="Demand" stroke="#E8414A" strokeWidth={2} dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="sleepRecovery" name="SleepRecovery" stroke="#60a5fa" strokeWidth={2} dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="cognitiveLoad" name="CognitiveLoad" stroke="#fbbf24" strokeWidth={2} dot={{ r: 3 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
