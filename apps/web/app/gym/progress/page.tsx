"use client";

import React, { useEffect, useLayoutEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Target,
  TrendingUp,
  Flame,
  Shield,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  Activity,
} from "lucide-react";
import { CACHE_TTLS, getCacheEntry, setCacheEntry } from "@/lib/clientCache";

export default function GymProgressDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);

  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [expandedExercise, setExpandedExercise] = useState<string | null>(null);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cached = getCacheEntry<any>("gym:progress");
    if (cached?.data) {
      setData(cached.data);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const cached = getCacheEntry<any>("gym:progress");
    if (cached?.isFresh) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }

    fetch("/api/gym/progress")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json) {
          setData(json);
          setCacheEntry("gym:progress", json, {
            ...CACHE_TTLS.gym,
            tags: ["gym", "vitals"],
          });
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const getStatusColorClass = (status: string) => {
    switch (status) {
      case "Elite":
        return "text-purple-400 border-purple-500/40 bg-purple-500/10";
      case "Progressing":
        return "text-emerald-400 border-emerald-500/40 bg-emerald-500/10";
      case "Stable":
        return "text-sky-400 border-sky-500/40 bg-sky-500/10";
      case "Plateau":
        return "text-amber-400 border-amber-500/40 bg-amber-500/10";
      case "Regressing":
        return "text-rose-400 border-rose-500/40 bg-rose-500/10";
      default:
        return "text-[#85827A] border-[#23242A] bg-[#17171A]";
    }
  };

  const getStatusColorHex = (status: string) => {
    switch (status) {
      case "Elite":
        return "#c084fc";
      case "Progressing":
        return "#34d399";
      case "Stable":
        return "#38bdf8";
      case "Plateau":
        return "#fbbf24";
      case "Regressing":
        return "#fb7185";
      default:
        return "#85827A";
    }
  };

  const getScoreColorClass = (score: number) => {
    if (score >= 90) return "text-purple-400";
    if (score >= 70) return "text-emerald-400";
    if (score >= 40) return "text-sky-400";
    if (score >= 20) return "text-amber-400";
    return "text-rose-400";
  };

  return (
    <div className="h-full flex flex-col bg-[#111113] text-[#F7F5F0] animate-in fade-in duration-300 w-full font-sans">
      <div className="flex items-center gap-3 px-6 md:px-10 pt-6 pb-5 border-b border-[#23242A]">
        <button
          type="button"
          onClick={() => router.push("/vitals?view=gym")}
          className="flex items-center justify-center w-9 h-9 rounded-full bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] transition-colors cursor-pointer"
        >
          <ArrowLeft size={16} className="text-[#C5C2BA]" />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-[#F7F5F0]">Strength Progress</h1>
      </div>

      <div className="flex-1 overflow-y-auto px-6 md:px-10 py-8 custom-h-scrollbar">
        <div className="max-w-4xl mx-auto">
          {!data && !loading ? (
            <div className="flex justify-center py-20 text-xs text-[#85827A]">
              No progress data available yet.
            </div>
          ) : loading && !data ? (
            <div className="flex justify-center py-20">
              <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin" />
            </div>
          ) : data ? (
            <div className="space-y-8">
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-6 space-y-6">
                <div className="flex justify-between items-center">
                  <div>
                    <div className="text-xs text-[#85827A] mb-1">Current Phase</div>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: getStatusColorHex(data.status) }}
                      />
                      <span className="text-2xl font-bold text-[#F7F5F0]">{data.status}</span>
                    </div>
                  </div>
                  <div
                    className={`w-16 h-16 rounded-full border-2 flex items-center justify-center ${getStatusColorClass(
                      data.status
                    )}`}
                  >
                    <span className="text-white font-bold text-xl font-mono">
                      {data.score}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-[#111113] rounded-xl p-4 border border-[#23242A]">
                    <div className="flex items-center gap-2 mb-1 text-xs text-[#85827A]">
                      <Flame size={14} className="text-[#D98B2B]" />
                      <span>Consistency</span>
                    </div>
                    <div className="text-[#F7F5F0] font-bold text-xl font-mono">
                      {data.consistencyScore}%
                    </div>
                  </div>

                  <div className="bg-[#111113] rounded-xl p-4 border border-[#23242A]">
                    <div className="flex items-center gap-2 mb-1 text-xs text-[#85827A]">
                      <Target size={14} className="text-[#D98B2B]" />
                      <span>Weekly Sessions</span>
                    </div>
                    <div className="text-[#F7F5F0] font-bold text-xl font-mono">
                      {data.actualWeeklySessions}{" "}
                      <span className="text-[#85827A] text-sm">
                        / {data.expectedWeeklySessions}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {data.status === "Progressing" || data.status === "Elite" ? (
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-5 flex items-start gap-3">
                  <TrendingUp size={18} className="text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-emerald-400 font-semibold text-sm mb-1">
                      Progressing Steadily
                    </h3>
                    <p className="text-[#C5C2BA] text-xs leading-relaxed">
                      Consistent attendance and progressive overload across exercises.
                    </p>
                  </div>
                </div>
              ) : data.status === "Stable" ? (
                <div className="bg-sky-500/10 border border-sky-500/20 rounded-2xl p-5 flex items-start gap-3">
                  <Shield size={18} className="text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sky-400 font-semibold text-sm mb-1">Steady</h3>
                    <p className="text-[#C5C2BA] text-xs leading-relaxed">
                      Workouts are consistent. Try increasing weight or reps next week.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-5 flex items-start gap-3">
                  <AlertTriangle size={18} className="text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-rose-400 font-semibold text-sm mb-1">
                      Dip in Frequency or Load
                    </h3>
                    <p className="text-[#C5C2BA] text-xs leading-relaxed">
                      Session frequency or volume has dropped recently. Focus on recovery and consistency.
                    </p>
                  </div>
                </div>
              )}

              {data.activeRoutine && (
                <div className="space-y-4">
                  <div className="text-xs font-medium text-[#85827A]">Routine Breakdown</div>
                  <div className="space-y-3">
                    {data.activeRoutine.splitDays.map((day: any, dIdx: number) => (
                      <div key={dIdx}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDay(expandedDay === day.dayName ? null : day.dayName)
                          }
                          className={`w-full bg-[#17171A] border ${
                            expandedDay === day.dayName
                              ? "border-[#D98B2B]/40"
                              : "border-[#23242A] hover:border-[#32343D]"
                          } rounded-2xl p-4 flex items-center justify-between transition-colors cursor-pointer`}
                        >
                          <div className="flex items-center gap-3 text-left">
                            <Dumbbell size={18} className="text-[#D98B2B]" />
                            <div>
                              <h3 className="text-[#F7F5F0] font-semibold text-sm">
                                {day.dayName}
                              </h3>
                              <div className="text-[#85827A] text-xs">
                                Score:{" "}
                                <span
                                  className={`${getScoreColorClass(day.score)} font-bold font-mono`}
                                >
                                  {day.score}
                                </span>
                              </div>
                            </div>
                          </div>
                          {expandedDay === day.dayName ? (
                            <ChevronUp className="text-[#85827A]" size={16} />
                          ) : (
                            <ChevronDown className="text-[#85827A]" size={16} />
                          )}
                        </button>

                        {expandedDay === day.dayName && (
                          <div className="pl-4 md:pl-6 pt-3 space-y-2.5">
                            {day.exercises.map((ex: any, eIdx: number) => {
                              const exerciseId = `${day.dayName}-${ex.equipmentName}`;
                              const isExExpanded = expandedExercise === exerciseId;

                              return (
                                <div key={eIdx}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedExercise(isExExpanded ? null : exerciseId)
                                    }
                                    className={`w-full bg-[#111113] border ${
                                      isExExpanded
                                        ? "border-[#D98B2B]/40"
                                        : "border-[#23242A] hover:border-[#32343D]"
                                    } rounded-xl p-3.5 flex items-center justify-between transition-colors cursor-pointer`}
                                  >
                                    <div className="flex items-center gap-3 text-left">
                                      <Activity size={15} className="text-[#D98B2B]" />
                                      <div>
                                        <h4 className="text-[#F7F5F0] font-medium text-xs">
                                          {ex.equipmentName}
                                        </h4>
                                        <div className="text-[#85827A] text-[11px]">
                                          Score:{" "}
                                          <span
                                            className={`${getScoreColorClass(
                                              ex.score
                                            )} font-bold font-mono`}
                                          >
                                            {ex.score}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                    {isExExpanded ? (
                                      <ChevronUp className="text-[#85827A]" size={15} />
                                    ) : (
                                      <ChevronDown className="text-[#85827A]" size={15} />
                                    )}
                                  </button>

                                  {isExExpanded && ex.setScores && (
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mt-2 ml-2">
                                      {ex.setScores.map((setObj: any, sIdx: number) => (
                                        <button
                                          key={sIdx}
                                          type="button"
                                          onClick={() =>
                                            router.push(
                                              `/gym/exercise/${encodeURIComponent(
                                                ex.equipmentName
                                              )}/set/${setObj.setIndex}/progress`
                                            )
                                          }
                                          className="bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 rounded-xl p-3 flex flex-col justify-between text-left cursor-pointer"
                                        >
                                          <div className="text-[#85827A] text-[11px] mb-1">
                                            Set {setObj.setIndex}
                                          </div>
                                          <div className="flex items-center justify-between">
                                            <span
                                              className={`${getScoreColorClass(
                                                setObj.score
                                              )} font-bold text-lg font-mono`}
                                            >
                                              {setObj.score}
                                            </span>
                                            <TrendingUp
                                              size={15}
                                              className={getScoreColorClass(setObj.score)}
                                            />
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
