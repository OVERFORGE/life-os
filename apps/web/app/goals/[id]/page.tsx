"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Calendar, Check, Flame, Plus, Target, Trash2 } from "lucide-react";

interface SignalBreakdownItem {
  key: string;
  label: string;
  weight: number;
  direction: "higher_better" | "lower_better";
  targetDaysPerWeek: number;
  hitDays14d: number;
  expectedDays14d: number;
  adherencePercent: number;
}

interface RhythmDay {
  date: string;
  completionRatio: number;
  hitSignals: string[];
}

const SIGNAL_GROUPS = [
  {
    id: "fitness",
    label: "Fitness",
    items: [
      { key: "physical.gym", label: "Gym", days: 4 },
      { key: "physical.steps", label: "Steps", days: 5 },
      { key: "physical.calories", label: "Calories", days: 7 },
      { key: "physical.bodyFeeling", label: "Body readiness", days: 7 },
    ],
  },
  {
    id: "focus",
    label: "Focus",
    items: [
      { key: "work.deepWorkHours", label: "Deep work", days: 5 },
      { key: "work.coded", label: "Coding", days: 5 },
      { key: "work.studied", label: "Studying", days: 5 },
      { key: "intellect.reading", label: "Reading", days: 5 },
    ],
  },
  {
    id: "sleep",
    label: "Sleep",
    items: [
      { key: "sleep.hours", label: "Sleep hours", days: 7 },
      { key: "sleep.quality", label: "Sleep quality", days: 7 },
      { key: "health.hydration", label: "Hydration", days: 7 },
      { key: "health.meditation", label: "Meditation", days: 7 },
    ],
  },
  {
    id: "mind",
    label: "Mind",
    items: [
      { key: "mental.energy", label: "Energy", days: 7 },
      { key: "mental.focus", label: "Focus quality", days: 7 },
      { key: "mental.mood", label: "Mood", days: 7 },
      { key: "mental.stress", label: "Stress", days: 7 },
    ],
  },
];

function formatShortDate(raw?: string | Date | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function GoalDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [addingSignal, setAddingSignal] = useState(false);
  const [activeGroup, setActiveGroup] = useState("fitness");
  const [hoveredDay, setHoveredDay] = useState<RhythmDay | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/goals/${id}`);
      if (res.ok) {
        setData(await res.json());
      }
    } catch (e) {
      console.error("[GoalDetailPage] load error:", e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const persistSignals = async (nextSignals: Array<{ key: string; weight: number; direction?: string; targetDaysPerWeek: number }>) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/goals/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signals: nextSignals }),
      });
      if (res.ok) await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleCycleDays = async (sigKey: string, currentDays: number) => {
    const breakdown: SignalBreakdownItem[] = data?.signalBreakdown || [];
    const nextDays = currentDays >= 7 ? 1 : currentDays + 1;
    const next = breakdown.map((s) => ({
      key: s.key,
      weight: s.weight,
      direction: s.direction,
      targetDaysPerWeek: s.key === sigKey ? nextDays : s.targetDaysPerWeek,
    }));
    await persistSignals(next);
  };

  const handleAdjustWeight = async (sigKey: string, delta: number) => {
    const breakdown: SignalBreakdownItem[] = data?.signalBreakdown || [];
    const next = breakdown.map((s) => ({
      key: s.key,
      weight: s.key === sigKey ? Math.max(5, s.weight + delta) : s.weight,
      direction: s.direction,
      targetDaysPerWeek: s.targetDaysPerWeek,
    }));
    await persistSignals(next);
  };

  const handleRemoveSignal = async (sigKey: string) => {
    const breakdown: SignalBreakdownItem[] = data?.signalBreakdown || [];
    const next = breakdown
      .filter((s) => s.key !== sigKey)
      .map((s) => ({ key: s.key, weight: s.weight, direction: s.direction, targetDaysPerWeek: s.targetDaysPerWeek }));
    await persistSignals(next);
  };

  const handleAddSignal = async (item: { key: string; label: string; days: number }) => {
    const breakdown: SignalBreakdownItem[] = data?.signalBreakdown || [];
    if (breakdown.some((s) => s.key === item.key)) return;
    const next = [
      ...breakdown.map((s) => ({ key: s.key, weight: s.weight, direction: s.direction, targetDaysPerWeek: s.targetDaysPerWeek })),
      { key: item.key, weight: 20, direction: "higher_better", targetDaysPerWeek: item.days },
    ];
    setAddingSignal(false);
    await persistSignals(next);
  };

  const handleDelete = async () => {
    if (!window.confirm("Remove this from your active list?")) return;
    const res = await fetch(`/api/goals/${id}`, { method: "DELETE" });
    if (res.ok) router.push("/trajectory");
  };

  if (loading) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-[#111113]">
        <div className="w-6 h-6 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!data?.goal) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center gap-3 bg-[#111113] text-[#F5E6C8]">
        <p className="text-sm text-[#9A9AA4]">Not found.</p>
        <button
          type="button"
          onClick={() => router.push("/trajectory")}
          className="px-4 py-2 rounded-xl bg-[#17171A] border border-white/[0.08] text-xs text-[#F5E6C8] cursor-pointer"
        >
          Back to Goals
        </button>
      </div>
    );
  }

  const { goal, stats, pressure, consistencyPercent = 0, signalBreakdown = [], rhythm14Days = [], tasksByMilestone = {} } = data;
  const isHabit = goal.nature === "habitual_cadence";
  const loadScore = Math.min(100, Math.max(0, Math.round(pressure?.score ?? 0)));
  const loadLabel = loadScore >= 83 ? "Overloaded" : loadScore >= 65 ? "Strained" : loadScore >= 40 ? "Elevated" : "Balanced";
  const loadColor = loadScore >= 83 ? "text-rose-400" : loadScore >= 65 ? "text-[#D98B2B]" : loadScore >= 40 ? "text-[#E5B45B]" : "text-[#6B8E7B]";

  const milestones: any[] = Array.isArray(goal.milestones) ? goal.milestones : [];
  const completedMsCount = milestones.filter((m) => m.completed).length;

  return (
    <div className="min-h-full w-full bg-[#111113] text-[#F5E6C8] px-6 py-6 md:px-10 md:py-8">
      <div className="max-w-4xl mx-auto flex flex-col gap-6">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => router.push("/trajectory")}
              className="w-9 h-9 rounded-full bg-[#17171A] border border-white/[0.07] hover:border-white/[0.15] flex items-center justify-center text-[#9A9AA4] hover:text-[#F5E6C8] transition cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-medium text-[#8A8A94]">
                {isHabit ? <Flame className="w-3.5 h-3.5 text-[#6B8E7B]" /> : <Target className="w-3.5 h-3.5 text-[#D98B2B]" />}
                <span>{isHabit ? "Habit" : "Goal"}</span>
                {saving && <span className="text-[#D98B2B]">· Saving…</span>}
              </div>
              <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-[#F5E6C8] truncate">
                {goal.title}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDelete}
            className="w-9 h-9 rounded-full bg-[#17171A] border border-white/[0.07] hover:border-rose-500/40 flex items-center justify-center text-[#8A8A94] hover:text-rose-400 transition cursor-pointer shrink-0"
            title="Delete"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {goal.description && (
          <p className="text-sm text-[#9A9AA4] leading-relaxed max-w-2xl -mt-2">
            {goal.description}
          </p>
        )}

        {/* 3-Tile Telemetry KPI Strip (Oura / Linear style) */}
        <div className="grid grid-cols-3 gap-3">
          {isHabit ? (
            <>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Consistency</span>
                <p className="text-2xl md:text-3xl font-semibold text-[#F5E6C8] tabular-nums mt-1">
                  {consistencyPercent}%
                </p>
                <span className="text-[11px] text-[#71717A]">Last 14 days</span>
              </div>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Streak</span>
                <p className="text-2xl md:text-3xl font-semibold text-[#F5E6C8] tabular-nums mt-1">
                  {stats?.currentStreak ?? 0}d
                </p>
                <span className="text-[11px] text-[#71717A]">Best {stats?.bestStreakEver ?? 0}d</span>
              </div>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Load</span>
                <p className={`text-2xl md:text-3xl font-semibold tabular-nums mt-1 ${loadColor}`}>
                  {loadScore}%
                </p>
                <span className="text-[11px] text-[#71717A]">{loadLabel}</span>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Progress</span>
                <p className="text-2xl md:text-3xl font-semibold text-[#F5E6C8] tabular-nums mt-1">
                  {milestones.length > 0 ? Math.round((completedMsCount / milestones.length) * 100) : Math.round(stats?.deliverableProgressPercent ?? 0)}%
                </p>
                <span className="text-[11px] text-[#71717A]">{completedMsCount} of {milestones.length} milestones</span>
              </div>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Target</span>
                <p className="text-xl md:text-2xl font-semibold text-[#F5E6C8] tabular-nums mt-1.5">
                  {goal.targetCompletionDate ? formatShortDate(goal.targetCompletionDate) : goal.horizon || "Open"}
                </p>
                <span className="text-[11px] text-[#71717A]">{goal.horizon || "Deadline"}</span>
              </div>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Load</span>
                <p className={`text-2xl md:text-3xl font-semibold tabular-nums mt-1 ${loadColor}`}>
                  {loadScore}%
                </p>
                <span className="text-[11px] text-[#71717A]">{loadLabel}</span>
              </div>
            </>
          )}
        </div>

        {/* HABIT VIEW: 14-Day Rhythm Matrix + Per-Signal Targets & Weights */}
        {isHabit ? (
          <>
            {/* 14-Day Rhythm Matrix */}
            <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] p-5">
              <div className="flex items-center justify-between mb-4">
                <span className="text-xs font-medium text-[#C5C2BA]">14-day rhythm</span>
                <span className="text-[11px] font-mono text-[#8A8A94] min-h-[16px]">
                  {hoveredDay
                    ? `${formatShortDate(hoveredDay.date)} · ${hoveredDay.hitSignals.length > 0 ? hoveredDay.hitSignals.join(", ") : "No signals logged"}`
                    : "Hover a day for details"}
                </span>
              </div>

              <div className="grid grid-cols-14 gap-1.5">
                {(rhythm14Days as RhythmDay[]).map((day) => {
                  const r = day.completionRatio;
                  const bg =
                    r >= 0.75
                      ? "bg-[#6B8E7B]"
                      : r >= 0.4
                        ? "bg-[#6B8E7B]/55"
                        : r > 0
                          ? "bg-[#D98B2B]/45"
                          : "bg-[#111113]";
                  return (
                    <div
                      key={day.date}
                      onMouseEnter={() => setHoveredDay(day)}
                      onMouseLeave={() => setHoveredDay(null)}
                      className={`h-9 rounded-lg border border-white/[0.05] transition hover:border-white/[0.25] cursor-pointer ${bg}`}
                      title={`${day.date}: ${day.hitSignals.join(", ") || "None"}`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Tracked Signals Table */}
            <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.06]">
                <span className="text-xs font-medium text-[#C5C2BA]">
                  Tracked signals ({signalBreakdown.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAddingSignal((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#D98B2B] hover:text-[#E5B45B] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add signal
                </button>
              </div>

              {addingSignal && (
                <div className="px-5 py-4 bg-[#131316] border-b border-white/[0.06] flex flex-col gap-3">
                  <div className="flex gap-1.5 flex-wrap">
                    {SIGNAL_GROUPS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setActiveGroup(g.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                          activeGroup === g.id ? "bg-[#24252D] text-[#F5E6C8]" : "text-[#80808A] hover:text-[#C5C2BA]"
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {(SIGNAL_GROUPS.find((g) => g.id === activeGroup)?.items || []).map((item) => {
                      const exists = signalBreakdown.some((s: SignalBreakdownItem) => s.key === item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          disabled={exists}
                          onClick={() => handleAddSignal(item)}
                          className={`px-3 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
                            exists
                              ? "border-white/[0.04] text-[#5C5C66] cursor-not-allowed"
                              : "bg-[#17171A] border-white/[0.08] text-[#F5E6C8] hover:border-[#D98B2B]/50"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {signalBreakdown.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-[#8A8A94]">
                  No signals attached yet.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {(signalBreakdown as SignalBreakdownItem[]).map((sig) => (
                    <div
                      key={sig.key}
                      className="px-5 py-4 flex flex-wrap md:flex-nowrap items-center gap-4"
                    >
                      {/* Name + Slim Progress Bar */}
                      <div className="flex-1 min-w-[160px]">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-sm font-medium text-[#F5E6C8]">{sig.label}</span>
                          <span className="text-xs font-mono text-[#8A8A94] tabular-nums">
                            {sig.hitDays14d}/{sig.expectedDays14d} · {sig.adherencePercent}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#111113] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              sig.adherencePercent >= 80 ? "bg-[#6B8E7B]" : "bg-[#D98B2B]"
                            }`}
                            style={{ width: `${Math.max(2, sig.adherencePercent)}%` }}
                          />
                        </div>
                      </div>

                      {/* Clickable Weekly Target Pill */}
                      <button
                        type="button"
                        onClick={() => handleCycleDays(sig.key, sig.targetDaysPerWeek)}
                        title="Click to adjust weekly target"
                        className="px-2.5 py-1 rounded-lg bg-[#111113] border border-white/[0.08] hover:border-[#D98B2B]/50 text-xs font-mono text-[#F5E6C8] tabular-nums cursor-pointer shrink-0"
                      >
                        {sig.targetDaysPerWeek}d/wk
                      </button>

                      {/* Weight Stepper */}
                      <div className="inline-flex items-center gap-1.5 bg-[#111113] border border-white/[0.08] rounded-lg px-2 py-1 text-xs font-mono tabular-nums shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAdjustWeight(sig.key, -5)}
                          className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                        >
                          −
                        </button>
                        <span className="text-[#D98B2B] w-8 text-center">{sig.weight}%</span>
                        <button
                          type="button"
                          onClick={() => handleAdjustWeight(sig.key, 5)}
                          className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                        >
                          +
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveSignal(sig.key)}
                        className="text-[#6E6E78] hover:text-rose-400 cursor-pointer shrink-0"
                        title="Remove signal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          /* FINITE GOAL VIEW: Clean Milestones & Nested Tasks */
          <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
              <span className="text-xs font-medium text-[#C5C2BA]">
                Milestones ({completedMsCount}/{milestones.length})
              </span>
              {goal.targetCompletionDate && (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#8A8A94]">
                  <Calendar className="w-3.5 h-3.5" />
                  {formatShortDate(goal.targetCompletionDate)}
                </span>
              )}
            </div>

            {milestones.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#8A8A94]">
                No milestones yet. Ask Aven to break this goal into dated milestones and tasks.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {milestones.map((ms: any) => {
                  const msId = String(ms.milestoneId || ms._id);
                  const msTasks: any[] = tasksByMilestone[msId] || [];
                  return (
                    <div key={msId} className="px-5 py-4 flex flex-col gap-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={async () => {
                            const next = milestones.map((m: any) =>
                              String(m.milestoneId || m._id) === msId
                                ? { ...m, completed: !m.completed, completedAt: !m.completed ? new Date().toISOString() : undefined }
                                : m
                            );
                            const doneCount = next.filter((m: any) => m.completed).length;
                            const pct = next.length > 0 ? Math.round((doneCount / next.length) * 100) : 0;
                            await fetch(`/api/goals/${id}`, {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ milestones: next, deliverableProgressPercent: pct }),
                            });
                            await loadAll();
                          }}
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition cursor-pointer ${
                            ms.completed ? "bg-[#6B8E7B] border-[#6B8E7B] text-[#111113]" : "border-white/[0.2] hover:border-[#D98B2B]"
                          }`}
                        >
                          {ms.completed && <Check className="w-3 h-3" />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm font-medium ${ms.completed ? "line-through text-[#6E6E78]" : "text-[#F5E6C8]"}`}>
                            {ms.title}
                          </p>
                          <p className="text-[11px] font-mono text-[#8A8A94]">
                            {ms.targetDate ? `Due ${formatShortDate(ms.targetDate)}` : "No date"}
                            {ms.targetTime ? ` · ${ms.targetTime}` : ""}
                          </p>
                        </div>
                      </div>

                      {msTasks.length > 0 && (
                        <div className="pl-8 flex flex-col gap-2">
                          {msTasks.map((t: any) => {
                            const done = t.status === "completed";
                            return (
                              <button
                                key={String(t._id)}
                                type="button"
                                onClick={async () => {
                                  await fetch("/api/tasks/update", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ id: String(t._id), status: done ? "pending" : "completed" }),
                                  });
                                  await loadAll();
                                }}
                                className="flex items-center justify-between gap-2 text-left group cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                      done ? "bg-[#D98B2B] border-[#D98B2B] text-[#111113]" : "border-white/[0.2] group-hover:border-[#D98B2B]"
                                    }`}
                                  >
                                    {done && <Check className="w-2.5 h-2.5" />}
                                  </span>
                                  <span className={`text-xs truncate ${done ? "line-through text-[#6E6E78]" : "text-[#E5E4DE]"}`}>
                                    {t.title}
                                  </span>
                                </span>
                                <span className="text-[11px] font-mono text-[#71717A] tabular-nums shrink-0">
                                  {t.dueDate || ""}{t.dueTime ? ` · ${t.dueTime}` : ""}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
