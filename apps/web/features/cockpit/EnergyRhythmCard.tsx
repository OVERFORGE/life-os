"use client";

import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Moon, TrendingUp } from "lucide-react";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByPrefix,
  setCacheEntry,
} from "@/lib/clientCache";
import type {
  DiurnalWindowMeta,
  EnergyHistoryPoint,
} from "@/lib/telemetry/energyRhythmCurve";

type RangeOption = "1d" | "2d" | "7d" | "14d";

interface EnergyRhythmCardProps {
  restNote: string;
}

const RANGES: Array<{ id: RangeOption; label: string }> = [
  { id: "1d", label: "1D" },
  { id: "2d", label: "2D" },
  { id: "7d", label: "7D" },
  { id: "14d", label: "14D" },
];

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.max(4, Math.min(96, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.max(4, Math.min(96, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function EnergyRhythmCard({ restNote }: EnergyRhythmCardProps) {
  const [range, setRange] = useState<RangeOption>("1d");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const cacheKey = `telemetry:energy-history:v2:${range}`;

  const { data, refetch } = useQuery({
    queryKey: ["telemetry", "energy-history", range],
    queryFn: async () => {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await fetch(
        `/api/telemetry/energy-history?range=${range}&timezone=${encodeURIComponent(tz)}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error("Failed to load energy history");
      const json = await res.json();
      setCacheEntry(cacheKey, json, {
        ...CACHE_TTLS.telemetry,
        tags: ["telemetry", "dashboard", "world", "daily-log"],
      });
      return json;
    },
    initialData: () => {
      const entry = getCacheEntry<any>(cacheKey);
      return entry?.data?.window !== undefined ? entry.data : undefined;
    },
    initialDataUpdatedAt: () => {
      const entry = getCacheEntry<any>(cacheKey);
      return entry?.data?.window !== undefined ? entry.cachedAt : undefined;
    },
    staleTime: CACHE_TTLS.telemetry.ttlMs,
  });

  useReactiveInvalidation({
    tags: ["dashboard", "world", "daily-log", "telemetry", "all"],
    onInvalidate: () => {
      invalidateCacheByPrefix("telemetry:energy-history:");
      void refetch();
    },
  });

  const points: EnergyHistoryPoint[] = useMemo(
    () => (Array.isArray(data?.points) ? data.points : []),
    [data]
  );

  const windowMeta: DiurnalWindowMeta | null = data?.window ?? null;
  const hasWindowSpan = Boolean(
    windowMeta && windowMeta.endMinuteOfDay > windowMeta.startMinuteOfDay + 5
  );

  const coords = useMemo(() => {
    if (points.length === 0) return [];
    if (points.length === 1) {
      const y = 92 - (points[0].energyPct / 100) * 80;
      const x =
        hasWindowSpan && typeof points[0].xRatio === "number"
          ? 14 + Math.max(0, Math.min(1, points[0].xRatio)) * 372
          : 200;
      return [{ x, y, point: points[0] }];
    }
    return points.map((pt, idx) => {
      const ratio =
        typeof pt.xRatio === "number"
          ? Math.max(0, Math.min(1, pt.xRatio))
          : idx / (points.length - 1);
      const x = 14 + ratio * 372;
      const y = 92 - (pt.energyPct / 100) * 80;
      return { x, y, point: pt };
    });
  }, [points, hasWindowSpan]);

  const linePath = useMemo(() => buildSmoothPath(coords), [coords]);
  const areaPath = useMemo(() => {
    if (coords.length < 2) return "";
    const first = coords[0];
    const last = coords[coords.length - 1];
    return `${linePath} L ${last.x.toFixed(2)} 100 L ${first.x.toFixed(2)} 100 Z`;
  }, [coords, linePath]);

  const peakIdx = useMemo(() => {
    if (coords.length === 0) return -1;
    let best = 0;
    for (let i = 1; i < coords.length; i++) {
      if (coords[i].point.energyPct > coords[best].point.energyPct) {
        best = i;
      }
    }
    return best;
  }, [coords]);

  const activeCoord = hoveredIdx !== null && coords[hoveredIdx] ? coords[hoveredIdx] : null;
  const currentEnergyPct: number | null = data?.summary?.currentEnergyPct ?? null;
  const clarityPct: number | null = data?.summary?.clarityPct ?? null;
  const isMultiDay = range !== "1d";

  return (
    <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 shadow-xl flex flex-col justify-between h-full">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#85827A]">
            <TrendingUp size={13} className="text-[#D98B2B]" />
            <span className="tracking-wide">Energy &amp; Daily Rhythm</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#111113] border border-[#23242A] rounded-lg p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setHoveredIdx(null);
                    setRange(r.id);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono transition-colors cursor-pointer ${
                    range === r.id
                      ? "bg-[#1E1F24] text-[#ffb86c] font-semibold"
                      : "text-[#85827A] hover:text-[#C5C2BA]"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <span className="text-xs font-mono font-semibold text-[#D98B2B] tabular-nums">
              {currentEnergyPct !== null
                ? `${currentEnergyPct}% Energy`
                : clarityPct !== null
                  ? `${clarityPct}% Clarity`
                  : "—"}
            </span>
          </div>
        </div>

        {/* Dynamic Diurnal Energy Curve Chart */}
        <div className="relative w-full h-[136px] my-2 flex items-center">
          <div className="flex flex-col justify-between h-full pr-2.5 text-[9px] font-mono text-[#85827A]/65 select-none py-1">
            <span>100%</span>
            <span>50%</span>
            <span>0%</span>
          </div>

          <div className="relative flex-1 h-full">
            {coords.length === 0 ? (
              <div className="w-full h-full rounded-xl border border-dashed border-[#23242A] bg-[#111113]/50 flex flex-col items-center justify-center text-center px-4">
                <span className="text-xs text-[#C5C2BA]">No energy check-ins logged for this window yet</span>
                <span className="text-[11px] text-[#85827A] mt-1">
                  Your curve builds automatically as you check in with Aven.
                </span>
              </div>
            ) : (
              <>
                <svg
                  viewBox="0 0 400 100"
                  className="w-full h-full overflow-visible"
                  preserveAspectRatio="none"
                  onMouseLeave={() => setHoveredIdx(null)}
                >
                  <defs>
                    <linearGradient id="energyWaveGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#D98B2B" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#D98B2B" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>

                  {/* Subtle horizontal guide lines */}
                  <line x1="0" y1="12" x2="400" y2="12" stroke="#23242A" strokeDasharray="3 3" strokeWidth="0.8" />
                  <line x1="0" y1="52" x2="400" y2="52" stroke="#23242A" strokeDasharray="3 3" strokeWidth="0.8" />
                  <line x1="0" y1="92" x2="400" y2="92" stroke="#23242A" strokeWidth="0.8" />

                  {areaPath && <path d={areaPath} fill="url(#energyWaveGradient)" />}
                  {coords.length >= 2 && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke="#D98B2B"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  )}

                  {activeCoord && (
                    <line
                      x1={activeCoord.x}
                      y1="8"
                      x2={activeCoord.x}
                      y2="96"
                      stroke="#32343D"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                  )}

                  {coords.map((c, idx) => {
                    const isPeak = idx === peakIdx;
                    const isHovered = idx === hoveredIdx;
                    return (
                      <g key={`${c.point.minuteOfDay}_${idx}`}>
                        <circle
                          cx={c.x}
                          cy={c.y}
                          r={isHovered ? 5 : isPeak ? 4.2 : 3}
                          fill={isPeak ? "#F5E6C8" : "#D98B2B"}
                          stroke={isPeak || isHovered ? "#D98B2B" : "#17171A"}
                          strokeWidth={isPeak || isHovered ? 2 : 1}
                        />
                        <circle
                          cx={c.x}
                          cy={c.y}
                          r="12"
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredIdx(idx)}
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* Dynamic Peak or Hover Tooltip */}
                {activeCoord ? (
                  <div
                    style={{ left: `${Math.min(82, Math.max(18, (activeCoord.x / 400) * 100))}%` }}
                    className="absolute top-0 -translate-x-1/2 bg-[#1E1F24] border border-[#32343D] px-2.5 py-1 rounded-lg text-[10px] font-mono text-[#F7F5F0] shadow-lg pointer-events-none whitespace-nowrap z-10"
                  >
                    <span className="text-[#ffb86c] font-semibold">
                      {activeCoord.point.energyPct}%{isMultiDay ? " avg" : ""}
                    </span>
                    <span className="text-[#85827A] mx-1.5">·</span>
                    <span>{activeCoord.point.label}</span>
                    {isMultiDay && activeCoord.point.sampleCount > 1 && (
                      <>
                        <span className="text-[#85827A] mx-1.5">·</span>
                        <span className="text-[#85827A]">{activeCoord.point.sampleCount} logs</span>
                      </>
                    )}
                    {typeof activeCoord.point.strainPct === "number" && (
                      <>
                        <span className="text-[#85827A] mx-1.5">·</span>
                        <span className="text-[#7AA2B8]">Stress {activeCoord.point.strainPct}%</span>
                      </>
                    )}
                  </div>
                ) : (
                  peakIdx >= 0 &&
                  coords[peakIdx] && (
                    <div
                      style={{ left: `${Math.min(80, Math.max(20, (coords[peakIdx].x / 400) * 100))}%` }}
                      className="absolute top-0 -translate-x-1/2 bg-[#1E1F24] border border-[#23242A] px-2 py-0.5 rounded text-[10px] font-mono text-[#D98B2B] shadow-sm pointer-events-none whitespace-nowrap"
                    >
                      Peak {coords[peakIdx].point.energyPct}% · {coords[peakIdx].point.label}
                    </div>
                  )
                )}
              </>
            )}
          </div>
        </div>

        {/* Time-of-Day X-Axis Labels */}
        {coords.length > 0 && (
          <div
            className={`flex items-center pl-9 pr-1 text-[10px] font-mono text-[#85827A]/75 ${
              hasWindowSpan ? "justify-between" : "justify-center"
            }`}
          >
            {hasWindowSpan && windowMeta ? (
              <>
                <span>{windowMeta.startLabel}</span>
                <span>{windowMeta.midLabel}</span>
                <span>{windowMeta.endLabel}</span>
              </>
            ) : (
              <span>{coords[0].point.label}</span>
            )}
          </div>
        )}
      </div>

      {/* Restorative Rest Telemetry Note */}
      <div className="mt-4 pt-3 border-t border-[#23242A]/70 flex items-start gap-3">
        <Moon size={16} className="text-[#D98B2B] shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#F7F5F0]">
              Daily Rest &amp; Recovery
            </span>
            <span className="text-[10px] font-mono text-[#85827A] truncate">
              {hasWindowSpan && windowMeta && data?.summary?.daysWithData
                ? `${windowMeta.startLabel} – ${windowMeta.endLabel} · ${data.summary.daysWithData}d`
                : data?.summary?.daysWithData
                  ? `${data.summary.daysWithData}d tracked`
                  : "Daily Check-in"}
            </span>
          </div>
          <p className="text-[11px] text-[#85827A] mt-1 leading-relaxed line-clamp-2">
            {restNote}
          </p>
        </div>
      </div>
    </div>
  );
}
