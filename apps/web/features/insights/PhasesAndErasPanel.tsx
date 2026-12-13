"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Compass,
  Layers,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Minus,
} from "lucide-react";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByPrefix,
  setCacheEntry,
} from "@/lib/clientCache";
import {
  formatActionHint,
  formatDirectionPlain,
  formatMonthSpan,
  formatShortDateRange,
  getPhaseMeta,
  getPlainPhaseSummary,
} from "./humanizePhases";

export interface PhasesAndErasPanelProps {
  initialEras?: any[];
  initialPhases?: any[];
  initialMode?: "eras" | "phases";
  initialSelectedEraId?: string | null;
  initialSelectedPhaseId?: string | null;
  backLabel?: string;
  onBack?: () => void;
  onDataUpdated?: (eras: any[], phases: any[]) => void;
}

function pctFromUnit(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  const clamped = val > 1 ? Math.min(100, val) : Math.max(0, Math.min(1, val)) * 100;
  return Math.round(clamped);
}

function DirectionBadge({ direction }: { direction?: string | null }) {
  const label = formatDirectionPlain(direction);
  if (direction === "up") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#6B8E7B]/15 text-[#8AB59D] border border-[#6B8E7B]/30">
        <TrendingUp size={11} />
        {label}
      </span>
    );
  }
  if (direction === "down") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#E07A5F]/15 text-[#EE947D] border border-[#E07A5F]/30">
        <TrendingDown size={11} />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#23242A] text-[#C5C2BA] border border-[#32343D]">
      <Minus size={11} />
      {label}
    </span>
  );
}

function MetricMeter({
  label,
  value,
  tone = "amber",
}: {
  label: string;
  value: number | null;
  tone?: "amber" | "sage" | "sky" | "coral";
}) {
  const barColors = {
    amber: "bg-[#D98B2B]",
    sage: "bg-[#6B8E7B]",
    sky: "bg-[#7AA2B8]",
    coral: "bg-[#E07A5F]",
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#85827A]">{label}</span>
        <span className="font-mono font-semibold text-[#F7F5F0]">
          {value !== null ? `${value}%` : "—"}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[#111113] border border-[#23242A] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColors[tone]}`}
          style={{ width: `${value !== null ? Math.max(4, value) : 0}%` }}
        />
      </div>
    </div>
  );
}

export function PhasesAndErasPanel({
  initialEras,
  initialPhases,
  initialMode = "eras",
  initialSelectedEraId = null,
  initialSelectedPhaseId = null,
  backLabel = "Back to Overview",
  onBack,
  onDataUpdated,
}: PhasesAndErasPanelProps) {
  const [eras, setEras] = useState<any[]>(() => initialEras || []);
  const [phases, setPhases] = useState<any[]>(() => initialPhases || []);
  const [viewTab, setViewTab] = useState<"eras" | "phases">(initialMode);
  const [selectedType, setSelectedType] = useState<"era" | "phase">(
    initialSelectedPhaseId ? "phase" : initialMode === "phases" ? "phase" : "era"
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedPhaseId || initialSelectedEraId || null
  );

  const [loading, setLoading] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [phaseDetailMap, setPhaseDetailMap] = useState<
    Record<string, { detail: any; sims: any[] }>
  >({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    if (!initialEras) {
      const cEras = getCacheEntry<any[]>("vitals:eras");
      if (cEras?.data) setEras(cEras.data);
    }
    if (!initialPhases) {
      const cPhases = getCacheEntry<any[]>("vitals:phases");
      if (cPhases?.data) setPhases(cPhases.data);
    }
  }, [initialEras, initialPhases]);

  const fetchOverview = useCallback(
    async (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const needEras = force || !getCacheEntry("vitals:eras")?.isFresh;
      const needPhases = force || !getCacheEntry("vitals:phases")?.isFresh;
      if (!needEras && !needPhases) return;

      if (eras.length === 0 && phases.length === 0) {
        setLoading(true);
      }

      try {
        const [erasRes, phasesRes] = await Promise.all([
          needEras ? fetch("/api/insights/eras").then((r) => (r.ok ? r.json() : null)) : null,
          needPhases ? fetch("/api/insights/phases").then((r) => (r.ok ? r.json() : null)) : null,
        ]);

        let nextEras = eras;
        let nextPhases = phases;

        if (erasRes?.eras && Array.isArray(erasRes.eras)) {
          nextEras = erasRes.eras;
          setEras(nextEras);
          setCacheEntry("vitals:eras", nextEras, {
            ...CACHE_TTLS.vitals,
            tags: ["insights", "vitals", "daily-log"],
          });
        }
        if (phasesRes?.timeline && Array.isArray(phasesRes.timeline)) {
          nextPhases = phasesRes.timeline;
          setPhases(nextPhases);
          setCacheEntry("vitals:phases", nextPhases, {
            ...CACHE_TTLS.vitals,
            tags: ["insights", "vitals", "daily-log"],
          });
        } else if (erasRes?.timeline && Array.isArray(erasRes.timeline) && nextPhases.length === 0) {
          nextPhases = erasRes.timeline;
          setPhases(nextPhases);
        }

        onDataUpdated?.(nextEras, nextPhases);
      } catch {
        // Keep cached view when offline or transient failure
      } finally {
        setLoading(false);
      }
    },
    [eras, phases, onDataUpdated]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchOverview(false);
    }, 0);
    return () => clearTimeout(t);
  }, [fetchOverview]);

  const sortedEras = useMemo(() => [...eras].reverse(), [eras]);
  const sortedPhases = useMemo(() => [...phases].reverse(), [phases]);
  const chronologicalPhases = useMemo(() => [...phases], [phases]);

  const effectiveViewTab: "eras" | "phases" =
    viewTab === "eras" && sortedEras.length === 0 && sortedPhases.length > 0
      ? "phases"
      : viewTab;

  const effectiveSelectedType: "era" | "phase" =
    selectedType === "era" && sortedEras.length === 0 && sortedPhases.length > 0
      ? "phase"
      : selectedType;

  const selectedEra = useMemo(() => {
    if (effectiveSelectedType !== "era") return null;
    if (!selectedId) return sortedEras[0] || null;
    return (
      sortedEras.find((e) => String(e.id || e.eraId || e._id) === selectedId) ||
      sortedEras[0] ||
      null
    );
  }, [effectiveSelectedType, selectedId, sortedEras]);

  const selectedPhase = useMemo(() => {
    if (effectiveSelectedType !== "phase") return null;
    if (!selectedId) return sortedPhases[0] || null;
    return sortedPhases.find((p) => String(p._id) === selectedId) || sortedPhases[0] || null;
  }, [effectiveSelectedType, selectedId, sortedPhases]);

  const activePhaseId =
    effectiveSelectedType === "phase" && selectedPhase?._id
      ? String(selectedPhase._id)
      : null;

  const cachedPhaseEntry = activePhaseId
    ? phaseDetailMap[activePhaseId] ||
      getCacheEntry<{ detail: any; sims: any[] }>(`vitals:phase-detail:${activePhaseId}`)?.data ||
      null
    : null;
  const phaseDetail = cachedPhaseEntry?.detail ?? null;
  const phaseSims = useMemo(() => cachedPhaseEntry?.sims ?? [], [cachedPhaseEntry]);
  const detailLoading = Boolean(activePhaseId && detailLoadingId === activePhaseId);

  // Fetch deep phase tips/delta when inspecting a phase
  useEffect(() => {
    if (!activePhaseId) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const cacheKey = `vitals:phase-detail:${activePhaseId}`;
    const cached = getCacheEntry<{ detail: any; sims: any[] }>(cacheKey);
    if (cached?.isFresh) return;

    let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      setDetailLoadingId(activePhaseId);
      Promise.all([
        fetch(`/api/insights/phases/${activePhaseId}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/insights/phases/${activePhaseId}/simulate-compound`).then((r) =>
          r.ok ? r.json() : null
        ),
      ])
        .then(([detailJson, simJson]) => {
          if (cancelled) return;
          const sims = Array.isArray(simJson?.simulations) ? simJson.simulations : [];
          if (detailJson && !detailJson.error) {
            setPhaseDetailMap((prev) => ({
              ...prev,
              [activePhaseId]: { detail: detailJson, sims },
            }));
            setCacheEntry(cacheKey, { detail: detailJson, sims }, {
              ...CACHE_TTLS.vitals,
              tags: ["insights", "vitals"],
            });
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setDetailLoadingId((prev) => (prev === activePhaseId ? null : prev));
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [activePhaseId]);

  const handleRebuild = async () => {
    setRebuilding(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/insights/rebuild", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        invalidateCacheByPrefix("vitals:era");
        invalidateCacheByPrefix("vitals:phase");
        await fetchOverview(true);
        if (data?.message === "No logs found") {
          setStatusMessage("Log a few check-ins first so chapters can be built.");
        } else {
          setStatusMessage("Updated from your check-in history.");
        }
      } else {
        setStatusMessage(data?.error || "Could not refresh right now.");
      }
    } catch {
      setStatusMessage("Could not connect to refresh.");
    } finally {
      setRebuilding(false);
    }
  };

  const latestEra = sortedEras[0] || null;
  const latestPhase = sortedPhases[0] || null;
  const currentPhaseMeta = getPhaseMeta(
    latestPhase?.phase || latestPhase?.state || latestEra?.dominantState
  );
  const totalTimelineDays = useMemo(
    () =>
      chronologicalPhases.reduce((acc, p) => acc + Math.max(1, Number(p.durationDays) || 1), 0),
    [chronologicalPhases]
  );

  const selectPhase = (phaseObj: any) => {
    const id = String(phaseObj._id);
    setSelectedType("phase");
    setSelectedId(id);
  };

  const selectEra = (eraObj: any) => {
    const id = String(eraObj.id || eraObj.eraId || eraObj._id);
    setSelectedType("era");
    setSelectedId(id);
  };

  const activePhaseScores = useMemo(() => {
    if (!selectedPhase) return null;
    const s = phaseDetail?.selfExplanation?.scores || selectedPhase?.intelligence?.scores || {};
    return {
      energy: pctFromUnit(s.energy ?? selectedPhase.avgCapacity),
      mood: pctFromUnit(s.mood ?? selectedPhase.avgMood),
      sleep: pctFromUnit(s.sleep ?? selectedPhase.avgSleepRecovery),
      stress: pctFromUnit(s.stress ?? selectedPhase.avgStrain),
      consistency: pctFromUnit(s.stability ?? selectedPhase.confidence),
    };
  }, [selectedPhase, phaseDetail]);

  const helpfulNextSteps = useMemo(() => {
    if (!selectedPhase || phaseSims.length === 0) return [];
    const currentRaw = String(selectedPhase.phase || selectedPhase.state || "").toLowerCase();
    return phaseSims
      .filter((s) => String(s.resultPhase || "").toLowerCase() !== currentRaw)
      .slice(0, 3);
  }, [selectedPhase, phaseSims]);

  const currentEraSummary = useMemo(() => {
    if (!latestEra) return null;
    const sv = latestEra.summaryVector || {};
    return {
      energy: pctFromUnit(sv.avgCapacity),
      mood: pctFromUnit(sv.avgMood),
      sleep: pctFromUnit(sv.avgSleepRecovery),
      stress: pctFromUnit(sv.avgStrain),
    };
  }, [latestEra]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#17171A] border border-[#23242A] rounded-2xl p-5 shadow-lg">
        <div className="flex items-start gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl bg-[#111113] border border-[#23242A] text-[#85827A] hover:text-[#F7F5F0] hover:border-[#32343D] transition-colors cursor-pointer shrink-0 mt-0.5"
              title={backLabel}
            >
              <ArrowLeft size={15} />
            </button>
          )}
          <div>
            <div className="flex items-center gap-2">
              <Compass size={16} className="text-[#D98B2B]" />
              <h2 className="text-base md:text-lg font-bold text-[#F7F5F0]">
                Phases &amp; Eras
              </h2>
            </div>
            <p className="text-xs text-[#85827A] mt-0.5">
              Big chapters and shorter day-to-day stretches based on your energy, sleep, and stress.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {statusMessage && (
            <span className="text-[11px] text-[#85827A]">{statusMessage}</span>
          )}
          <button
            type="button"
            onClick={handleRebuild}
            disabled={rebuilding}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#111113] border border-[#23242A] hover:border-[#32343D] text-xs font-medium text-[#D8D5CD] hover:text-[#F7F5F0] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={12} className={rebuilding ? "animate-spin text-[#D98B2B]" : "text-[#D98B2B]"} />
            <span>{rebuilding ? "Updating..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      {loading && eras.length === 0 && phases.length === 0 ? (
        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-10 text-center text-xs text-[#85827A]">
          Loading your phases and eras...
        </div>
      ) : eras.length === 0 && phases.length === 0 ? (
        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-10 flex flex-col items-center text-center gap-3 shadow-lg">
          <div className="w-11 h-11 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center text-[#D98B2B]">
            <Layers size={18} />
          </div>
          <div className="text-sm font-semibold text-[#F7F5F0]">No chapters yet</div>
          <p className="text-xs text-[#85827A] max-w-sm leading-relaxed">
            Once you log sleep, energy, and mood for a couple of days, LifeOS groups them into clear phases and chapters here.
          </p>
          <button
            type="button"
            onClick={handleRebuild}
            disabled={rebuilding}
            className="mt-1 px-4 py-2 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
          >
            {rebuilding ? "Checking logs..." : "Build from check-ins"}
          </button>
        </div>
      ) : (
        <>
          {/* Current Chapter + Visual Phase Strip */}
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 md:p-6 shadow-xl flex flex-col gap-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#85827A]">
                    Right Now
                  </span>
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${currentPhaseMeta.bgClass} ${currentPhaseMeta.textClass} ${currentPhaseMeta.borderClass}`}
                  >
                    {currentPhaseMeta.label}
                  </span>
                  {latestEra && <DirectionBadge direction={latestEra.direction} />}
                </div>
                <h3 className="text-xl font-bold text-[#F7F5F0] tracking-tight">
                  {latestEra?.narrative?.title || latestEra?.title || `${currentPhaseMeta.label} Chapter`}
                </h3>
                {(latestEra?.narrative?.subtitle || latestEra?.subtitle) && (
                  <p className="text-xs md:text-sm text-[#85827A]">
                    {latestEra?.narrative?.subtitle || latestEra?.subtitle}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] text-[#85827A] uppercase font-mono">Energy</div>
                  <div className="text-sm font-bold font-mono text-[#D98B2B] mt-0.5">
                    {currentEraSummary?.energy !== null && currentEraSummary?.energy !== undefined
                      ? `${currentEraSummary.energy}%`
                      : "—"}
                  </div>
                </div>
                <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] text-[#85827A] uppercase font-mono">Mood</div>
                  <div className="text-sm font-bold font-mono text-[#F7F5F0] mt-0.5">
                    {currentEraSummary?.mood !== null && currentEraSummary?.mood !== undefined
                      ? `${currentEraSummary.mood}%`
                      : "—"}
                  </div>
                </div>
                <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] text-[#85827A] uppercase font-mono">Sleep</div>
                  <div className="text-sm font-bold font-mono text-[#F7F5F0] mt-0.5">
                    {currentEraSummary?.sleep !== null && currentEraSummary?.sleep !== undefined
                      ? `${currentEraSummary.sleep}%`
                      : "—"}
                  </div>
                </div>
                <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] text-[#85827A] uppercase font-mono">Stress</div>
                  <div className="text-sm font-bold font-mono text-[#F7F5F0] mt-0.5">
                    {currentEraSummary?.stress !== null && currentEraSummary?.stress !== undefined
                      ? `${currentEraSummary.stress}%`
                      : "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Chronological Strip */}
            {chronologicalPhases.length > 0 && (
              <div className="flex flex-col gap-2 pt-2 border-t border-[#23242A]/70">
                <div className="flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>Your timeline so far (click any block to inspect)</span>
                  <span className="font-mono">{totalTimelineDays} days logged</span>
                </div>
                <div className="flex items-center gap-1 h-3 w-full rounded-full bg-[#111113] p-0.5 border border-[#23242A]">
                  {chronologicalPhases.map((p, idx) => {
                    const meta = getPhaseMeta(p.phase || p.state);
                    const days = Math.max(1, Number(p.durationDays) || 1);
                    const widthPct = (days / Math.max(1, totalTimelineDays)) * 100;
                    const isSelected =
                      effectiveSelectedType === "phase" &&
                      String(p._id) === String(selectedPhase?._id);
                    return (
                      <button
                        key={String(p._id || idx)}
                        type="button"
                        onClick={() => {
                          setViewTab("phases");
                          selectPhase(p);
                        }}
                        title={`${meta.label} (${formatShortDateRange(p.startDate, p.endDate, p.isCurrent)} · ${days}d)`}
                        style={{
                          width: `${Math.max(4, widthPct)}%`,
                          backgroundColor: meta.color,
                          opacity: isSelected ? 1 : 0.72,
                        }}
                        className={`h-full rounded-full transition-all cursor-pointer hover:opacity-100 ${
                          isSelected ? "ring-2 ring-[#F7F5F0]/70" : ""
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Two-Column Interactive Browser + Plain-English Details */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left List: Eras or Phases */}
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center bg-[#17171A] border border-[#23242A] p-1 rounded-full text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setViewTab("eras");
                      if (sortedEras.length > 0) selectEra(sortedEras[0]);
                    }}
                    className={`px-3.5 py-1.5 rounded-full font-medium transition-colors cursor-pointer ${
                      effectiveViewTab === "eras"
                        ? "bg-[#23242A] text-[#F7F5F0] font-semibold"
                        : "text-[#85827A] hover:text-[#F7F5F0]"
                    }`}
                  >
                    Eras ({sortedEras.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewTab("phases");
                      if (sortedPhases.length > 0) selectPhase(sortedPhases[0]);
                    }}
                    className={`px-3.5 py-1.5 rounded-full font-medium transition-colors cursor-pointer ${
                      effectiveViewTab === "phases"
                        ? "bg-[#23242A] text-[#D98B2B] font-semibold"
                        : "text-[#85827A] hover:text-[#F7F5F0]"
                    }`}
                  >
                    Phases ({sortedPhases.length})
                  </button>
                </div>

                <span className="text-[11px] text-[#85827A]">
                  {effectiveViewTab === "eras"
                    ? "Big multi-week chapters"
                    : "Shorter multi-day shifts"}
                </span>
              </div>

              {effectiveViewTab === "eras" ? (
                sortedEras.length === 0 ? (
                  <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-6 text-xs text-[#85827A] text-center">
                    No chapters grouped yet. Switch to Phases to see individual periods.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {sortedEras.map((era, idx) => {
                      const eraId = String(era.id || era.eraId || era._id || idx);
                      const isCurrent = idx === 0 && !(era.to ?? era.toDate);
                      const isSelected =
                        effectiveSelectedType === "era" &&
                        String(selectedEra?.id || selectedEra?.eraId || selectedEra?._id) ===
                          eraId;
                      const meta = getPhaseMeta(era.dominantState || era.dominantPhase);
                      const phasesCount = Array.isArray(era.phases) ? era.phases.length : 0;

                      return (
                        <button
                          key={eraId}
                          type="button"
                          onClick={() => selectEra(era)}
                          className={`w-full text-left bg-[#17171A] border rounded-2xl p-4 md:p-5 transition-all cursor-pointer ${
                            isSelected
                              ? "border-[#D98B2B]/60 shadow-lg"
                              : "border-[#23242A] hover:border-[#32343D]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex flex-col gap-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                                >
                                  {meta.label}
                                </span>
                                {isCurrent && (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#D98B2B]/15 text-[#ffb86c] border border-[#D98B2B]/30">
                                    Now
                                  </span>
                                )}
                                <span className="text-[11px] font-mono text-[#85827A]">
                                  {formatMonthSpan(
                                    era.from || era.fromDate,
                                    era.to ?? era.toDate,
                                    isCurrent
                                  )}
                                </span>
                              </div>

                              <div className="text-base font-bold text-[#F7F5F0] mt-1">
                                {era.narrative?.title || era.title || "Life Chapter"}
                              </div>

                              {(era.narrative?.subtitle || era.subtitle) && (
                                <div className="text-xs text-[#85827A] line-clamp-2">
                                  {era.narrative?.subtitle || era.subtitle}
                                </div>
                              )}
                            </div>

                            <ChevronRight
                              size={16}
                              className={`shrink-0 mt-1 transition-transform ${
                                isSelected ? "text-[#D98B2B] translate-x-0.5" : "text-[#85827A]"
                              }`}
                            />
                          </div>

                          <div className="mt-3 pt-3 border-t border-[#23242A]/70 flex items-center justify-between text-[11px] text-[#85827A]">
                            <span>
                              {phasesCount} {phasesCount === 1 ? "phase" : "phases"} ·{" "}
                              {Math.round((era.stability || 0) * 100)}% steady
                            </span>
                            <DirectionBadge direction={era.direction} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-3">
                  {sortedPhases.map((phase, idx) => {
                    const phaseId = String(phase._id || idx);
                    const isCurrent = idx === 0 && !phase.endDate;
                    const isSelected =
                      effectiveSelectedType === "phase" &&
                      String(selectedPhase?._id) === phaseId;
                    const meta = getPhaseMeta(phase.phase || phase.state);
                    const days = phase.durationDays || 1;
                    const energyPct = pctFromUnit(
                      phase.intelligence?.scores?.energy ?? phase.avgCapacity
                    );
                    const stressPct = pctFromUnit(
                      phase.intelligence?.scores?.stress ?? phase.avgStrain
                    );

                    return (
                      <button
                        key={phaseId}
                        type="button"
                        onClick={() => selectPhase(phase)}
                        className={`w-full text-left bg-[#17171A] border rounded-2xl p-4 transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#D98B2B]/60 shadow-lg"
                            : "border-[#23242A] hover:border-[#32343D]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                              >
                                {meta.label}
                              </span>
                              {isCurrent && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#D98B2B]/15 text-[#ffb86c] border border-[#D98B2B]/30">
                                  Current
                                </span>
                              )}
                              <span className="text-[11px] font-mono text-[#85827A]">
                                {formatShortDateRange(phase.startDate, phase.endDate, isCurrent)} ·{" "}
                                {days}d
                              </span>
                            </div>

                            <p className="text-xs text-[#D8D5CD] mt-2 leading-relaxed line-clamp-2">
                              {getPlainPhaseSummary(phase)}
                            </p>
                          </div>

                          <ChevronRight
                            size={16}
                            className={`shrink-0 mt-1 transition-transform ${
                              isSelected ? "text-[#D98B2B] translate-x-0.5" : "text-[#85827A]"
                            }`}
                          />
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-[#23242A]/70 flex items-center gap-4 text-[11px] font-mono text-[#85827A]">
                          <span>
                            Energy{" "}
                            <strong className="text-[#D98B2B]">
                              {energyPct !== null ? `${energyPct}%` : "—"}
                            </strong>
                          </span>
                          <span>
                            Stress{" "}
                            <strong className="text-[#F7F5F0]">
                              {stressPct !== null ? `${stressPct}%` : "—"}
                            </strong>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Inspector: Selected Era or Phase Details */}
            <div className="lg:col-span-5 bg-[#17171A] border border-[#23242A] rounded-2xl p-5 md:p-6 shadow-xl flex flex-col gap-5 sticky top-6">
              {effectiveSelectedType === "era" && selectedEra ? (
                <>
                  <div className="flex flex-col gap-1.5 pb-4 border-b border-[#23242A]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#D98B2B]">
                        Chapter Details
                      </span>
                      <DirectionBadge direction={selectedEra.direction} />
                    </div>
                    <h3 className="text-lg font-bold text-[#F7F5F0]">
                      {selectedEra.narrative?.title || selectedEra.title || "Life Chapter"}
                    </h3>
                    <span className="text-xs font-mono text-[#85827A]">
                      {formatMonthSpan(
                        selectedEra.from || selectedEra.fromDate,
                        selectedEra.to ?? selectedEra.toDate,
                        !(selectedEra.to ?? selectedEra.toDate)
                      )}
                    </span>
                  </div>

                  {(selectedEra.narrative?.story || selectedEra.story) && (
                    <p className="text-xs text-[#D8D5CD] leading-relaxed">
                      {selectedEra.narrative?.story || selectedEra.story}
                    </p>
                  )}

                  {/* Clear Human Averages */}
                  <div className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-4 flex flex-col gap-3">
                    <div className="text-[11px] font-semibold text-[#F7F5F0]">
                      How this chapter felt
                    </div>
                    <MetricMeter
                      label="Energy"
                      value={pctFromUnit(selectedEra.summaryVector?.avgCapacity)}
                      tone="amber"
                    />
                    <MetricMeter
                      label="Mood"
                      value={pctFromUnit(selectedEra.summaryVector?.avgMood)}
                      tone="sage"
                    />
                    <MetricMeter
                      label="Sleep"
                      value={pctFromUnit(selectedEra.summaryVector?.avgSleepRecovery)}
                      tone="sky"
                    />
                    <MetricMeter
                      label="Stress"
                      value={pctFromUnit(selectedEra.summaryVector?.avgStrain)}
                      tone="coral"
                    />
                  </div>

                  {/* Watch-outs & Wins */}
                  {(selectedEra.narrative?.opportunities?.length > 0 ||
                    selectedEra.narrative?.risks?.length > 0) && (
                    <div className="grid grid-cols-1 gap-3">
                      {selectedEra.narrative?.opportunities?.length > 0 && (
                        <div className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-3.5">
                          <div className="text-[11px] font-semibold text-[#8AB59D] mb-1.5">
                            What helps most
                          </div>
                          <ul className="space-y-1 text-xs text-[#D8D5CD]">
                            {selectedEra.narrative.opportunities
                              .slice(0, 2)
                              .map((op: string, i: number) => (
                                <li key={i} className="flex items-start gap-2">
                                  <span className="text-[#8AB59D]">•</span>
                                  <span>{op}</span>
                                </li>
                              ))}
                          </ul>
                        </div>
                      )}
                      {selectedEra.narrative?.risks?.length > 0 && (
                        <div className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-3.5">
                          <div className="text-[11px] font-semibold text-[#EE947D] mb-1.5">
                            Things to watch
                          </div>
                          <ul className="space-y-1 text-xs text-[#D8D5CD]">
                            {selectedEra.narrative.risks
                              .slice(0, 2)
                              .map((rk: string, i: number) => (
                                <li key={i} className="flex items-start gap-2">
                                  <span className="text-[#EE947D]">•</span>
                                  <span>{rk}</span>
                                </li>
                              ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Phases inside this chapter */}
                  {Array.isArray(selectedEra.phases) && selectedEra.phases.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <div className="text-[11px] font-semibold text-[#85827A]">
                        Phases in this chapter ({selectedEra.phases.length})
                      </div>
                      <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1 custom-h-scrollbar">
                        {[...selectedEra.phases].reverse().map((p: any, i: number) => {
                          const pMeta = getPhaseMeta(p.phase || p.state);
                          return (
                            <button
                              key={String(p._id || i)}
                              type="button"
                              onClick={() => {
                                setViewTab("phases");
                                selectPhase(p);
                              }}
                              className="w-full text-left p-2.5 rounded-xl bg-[#111113] border border-[#23242A] hover:border-[#32343D] flex items-center justify-between gap-2 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: pMeta.color }}
                                />
                                <span className="text-xs font-medium text-[#F7F5F0] truncate">
                                  {pMeta.label}
                                </span>
                                <span className="text-[10px] font-mono text-[#85827A] truncate">
                                  {formatShortDateRange(p.startDate, p.endDate, !p.endDate)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-[#85827A]">
                                <span>{p.durationDays || 1}d</span>
                                <ArrowRight size={11} />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : selectedPhase ? (
                <>
                  {(() => {
                    const meta = getPhaseMeta(selectedPhase.phase || selectedPhase.state);
                    const delta = phaseDetail?.delta;
                    return (
                      <>
                        <div className="flex flex-col gap-1.5 pb-4 border-b border-[#23242A]">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                            >
                              {meta.label}
                            </span>
                            <span className="text-xs font-mono text-[#85827A]">
                              {selectedPhase.durationDays || 1}{" "}
                              {(selectedPhase.durationDays || 1) === 1 ? "day" : "days"}
                            </span>
                          </div>
                          <h3 className="text-lg font-bold text-[#F7F5F0] mt-1">
                            {formatShortDateRange(
                              selectedPhase.startDate,
                              selectedPhase.endDate,
                              !selectedPhase.endDate
                            )}
                          </h3>
                          <p className="text-xs text-[#D8D5CD] leading-relaxed">
                            {getPlainPhaseSummary(selectedPhase)}
                          </p>
                        </div>

                        {activePhaseScores && (
                          <div className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-4 flex flex-col gap-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold text-[#F7F5F0]">
                                How this stretch felt
                              </span>
                              {activePhaseScores.consistency !== null && (
                                <span className="text-[10px] font-mono text-[#85827A]">
                                  {activePhaseScores.consistency}% steady
                                </span>
                              )}
                            </div>
                            <MetricMeter label="Energy" value={activePhaseScores.energy} tone="amber" />
                            <MetricMeter label="Mood" value={activePhaseScores.mood} tone="sage" />
                            <MetricMeter label="Sleep" value={activePhaseScores.sleep} tone="sky" />
                            <MetricMeter label="Stress" value={activePhaseScores.stress} tone="coral" />
                          </div>
                        )}

                        {delta && (
                          <div className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-3.5 flex flex-wrap gap-2 text-[11px]">
                            <span className="text-[#85827A] w-full mb-0.5 font-medium">
                              Compared to the stretch before
                            </span>
                            {[
                              { key: "capacity", label: "Energy" },
                              { key: "mood", label: "Mood" },
                              { key: "sleep", label: "Sleep" },
                              { key: "strain", label: "Stress" },
                            ].map((item) => {
                              const raw = delta[item.key];
                              if (typeof raw !== "number" || Math.abs(raw) < 0.03) return null;
                              const diffPct = Math.round(raw * 100);
                              const sign = diffPct > 0 ? `+${diffPct}%` : `${diffPct}%`;
                              return (
                                <span
                                  key={item.key}
                                  className="px-2.5 py-1 rounded-lg bg-[#17171A] border border-[#23242A] font-mono text-[#D8D5CD]"
                                >
                                  {item.label} {sign}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex flex-col gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F7F5F0]">
                            <Sparkles size={12} className="text-[#D98B2B]" />
                            <span>What helps shift your pace</span>
                          </div>
                          {detailLoading && helpfulNextSteps.length === 0 ? (
                            <div className="text-xs text-[#85827A] py-2">
                              Checking helpful habits...
                            </div>
                          ) : helpfulNextSteps.length === 0 ? (
                            <div className="text-xs text-[#85827A] bg-[#111113]/60 border border-[#23242A] rounded-xl p-3 leading-relaxed">
                              Keep your sleep schedule steady and protect one daily recharge break.
                            </div>
                          ) : (
                            helpfulNextSteps.map((s, idx) => {
                              const targetMeta = getPhaseMeta(s.resultPhase);
                              return (
                                <div
                                  key={s.scenarioId || idx}
                                  className="bg-[#111113]/70 border border-[#23242A] rounded-xl p-3 flex flex-col gap-1"
                                >
                                  <div className="text-xs font-medium text-[#F7F5F0]">
                                    {formatActionHint(s.actions)}
                                  </div>
                                  <div className="text-[11px] text-[#85827A]">
                                    Moves toward{" "}
                                    <span style={{ color: targetMeta.color }} className="font-semibold">
                                      {targetMeta.label}
                                    </span>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </>
                    );
                  })()}
                </>
              ) : (
                <div className="text-xs text-[#85827A] text-center py-6">
                  Pick any era or phase on the left to see its details.
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
