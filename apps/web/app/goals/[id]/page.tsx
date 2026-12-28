"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Calendar, Check, Flame, Pencil, Plus, Target, Trash2, X } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { queryKeys } from "@/lib/queryKeys";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByTags,
  removeCacheEntry,
  setCacheEntry,
} from "@/lib/clientCache";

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

interface DraftSignal {
  key: string;
  label: string;
  weight: number;
  direction: "higher_better" | "lower_better";
  targetDaysPerWeek: number;
  hitDays14d: number;
}

interface DraftMilestone {
  milestoneId: string;
  title: string;
  description?: string;
  completed?: boolean;
  completedAt?: string;
  targetDate?: string;
  targetTime?: string;
  order?: number;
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

const CADENCE_OPTIONS: Array<{ id: "daily" | "weekly" | "flexible"; label: string }> = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "flexible", label: "Flexible" },
];

function formatShortDate(raw?: string | Date | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function normalizeWeightsLocal<T extends { weight: number }>(items: T[]): T[] {
  if (items.length === 0) return items;
  const safe = items.map((item) => Math.max(1, Number(item.weight) || 1));
  const total = safe.reduce((sum, w) => sum + w, 0);
  const raw = safe.map((w) => (w / total) * 100);
  const floored = raw.map((v) => Math.floor(v));
  let remainder = 100 - floored.reduce((sum, v) => sum + v, 0);
  const order = raw
    .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder && i < order.length; i++) {
    floored[order[i].idx] += 1;
  }
  return items.map((item, idx) => ({ ...item, weight: floored[idx] }));
}

function computeBreakdownFromDraft(draftSignals: DraftSignal[]): {
  signalBreakdown: SignalBreakdownItem[];
  consistencyPercent: number;
} {
  const normalized = normalizeWeightsLocal(draftSignals);
  const signalBreakdown: SignalBreakdownItem[] = normalized.map((s) => {
    const targetDaysPerWeek = Math.max(1, Math.min(7, Math.round(s.targetDaysPerWeek || 7)));
    const expectedDays14d = Math.max(1, 2 * targetDaysPerWeek);
    const adherencePercent = Math.min(100, Math.round((s.hitDays14d / expectedDays14d) * 100));
    return {
      key: s.key,
      label: s.label,
      weight: s.weight,
      direction: s.direction,
      targetDaysPerWeek,
      hitDays14d: s.hitDays14d,
      expectedDays14d,
      adherencePercent,
    };
  });
  const consistencyPercent =
    signalBreakdown.length > 0
      ? Math.round(
          signalBreakdown.reduce((acc, s) => acc + (s.weight / 100) * s.adherencePercent, 0)
        )
      : 0;
  return { signalBreakdown, consistencyPercent };
}

export default function GoalDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const queryClient = useQueryClient();
  const { confirm, notify } = useConfirm();

  const detailCacheKey = `goals:detail:${id}`;

  const [data, setData] = useState<any>(() => getCacheEntry<any>(detailCacheKey)?.data ?? null);
  const [loading, setLoading] = useState<boolean>(() => !getCacheEntry<any>(detailCacheKey)?.data);
  const [isEditing, setIsEditing] = useState(false);
  const [addingSignal, setAddingSignal] = useState(false);
  const [activeGroup, setActiveGroup] = useState("fitness");
  const [hoveredDay, setHoveredDay] = useState<RhythmDay | null>(null);

  // Edit mode draft state (zero DB calls while editing)
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftCadence, setDraftCadence] = useState<"daily" | "weekly" | "flexible">("daily");
  const [draftSignals, setDraftSignals] = useState<DraftSignal[]>([]);
  const [draftMilestones, setDraftMilestones] = useState<DraftMilestone[]>([]);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState("");

  const fetchFresh = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await fetch(`/api/goals/${id}`);
        if (res.ok) {
          const json = await res.json();
          setData(json);
          setCacheEntry(detailCacheKey, json, {
            ...CACHE_TTLS.goals,
            tags: ["goals", "dashboard", "world"],
          });
        } else if (res.status === 404) {
          setData(null);
          removeCacheEntry(detailCacheKey);
        }
      } catch (e) {
        console.error("[GoalDetailPage] load error:", e);
      } finally {
        setLoading(false);
      }
    },
    [id, detailCacheKey]
  );

  useEffect(() => {
    const cached = getCacheEntry<any>(detailCacheKey)?.data;
    if (cached) {
      setData(cached);
      setLoading(false);
      void fetchFresh(false);
    } else {
      void fetchFresh(true);
    }
  }, [detailCacheKey, fetchFresh]);

  const patchGoalsListCache = useCallback(
    (updater: (list: any[]) => any[]) => {
      const current =
        queryClient.getQueryData<any[]>(queryKeys.goals()) ??
        getCacheEntry<any[]>("goals:list")?.data ??
        [];
      const next = updater(current);
      queryClient.setQueryData(queryKeys.goals(), next);
      setCacheEntry("goals:list", next, {
        ...CACHE_TTLS.goals,
        tags: ["goals", "dashboard", "world"],
      });
      return current;
    },
    [queryClient]
  );

  const enterEditMode = () => {
    if (!data?.goal) return;
    const g = data.goal;
    const breakdown: SignalBreakdownItem[] = Array.isArray(data.signalBreakdown)
      ? data.signalBreakdown
      : [];
    setDraftTitle(String(g.title || ""));
    setDraftDescription(String(g.description || ""));
    setDraftCadence(
      g.cadence === "weekly" || g.cadence === "flexible" ? g.cadence : "daily"
    );
    setDraftSignals(
      normalizeWeightsLocal(
        breakdown.map((s) => ({
          key: s.key,
          label: s.label,
          weight: s.weight,
          direction: s.direction || "higher_better",
          targetDaysPerWeek: s.targetDaysPerWeek || 7,
          hitDays14d: s.hitDays14d || 0,
        }))
      )
    );
    setDraftMilestones(
      Array.isArray(g.milestones)
        ? g.milestones.map((m: any, idx: number) => ({
            milestoneId: String(m.milestoneId || m._id || `m_${idx}`),
            title: String(m.title || ""),
            description: m.description ? String(m.description) : "",
            completed: Boolean(m.completed),
            completedAt: m.completedAt,
            targetDate: m.targetDate ? String(m.targetDate).slice(0, 10) : "",
            targetTime: m.targetTime ? String(m.targetTime) : "",
            order: typeof m.order === "number" ? m.order : idx,
          }))
        : []
    );
    setNewMilestoneTitle("");
    setAddingSignal(false);
    setIsEditing(true);
  };

  const cancelEditMode = () => {
    setAddingSignal(false);
    setNewMilestoneTitle("");
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    if (!data?.goal) return;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) return;

    const isHabit = data.goal.nature === "habitual_cadence";
    const prevData = data;
    const trimmedDesc = draftDescription.trim();

    let payload: Record<string, any> = {
      title: trimmedTitle,
      description: trimmedDesc,
    };

    let optimisticData: any = {
      ...data,
      goal: {
        ...data.goal,
        title: trimmedTitle,
        description: trimmedDesc,
      },
    };

    if (isHabit) {
      const normalizedDraft = normalizeWeightsLocal(draftSignals);
      const { signalBreakdown, consistencyPercent } = computeBreakdownFromDraft(normalizedDraft);
      const signalPayload = normalizedDraft.map((s) => ({
        key: s.key,
        weight: s.weight,
        direction: s.direction,
        targetDaysPerWeek: Math.max(1, Math.min(7, Math.round(s.targetDaysPerWeek || 7))),
      }));

      payload = {
        ...payload,
        cadence: draftCadence,
        signals: signalPayload,
      };
      optimisticData = {
        ...optimisticData,
        goal: {
          ...optimisticData.goal,
          cadence: draftCadence,
          signals: signalPayload,
        },
        signalBreakdown,
        consistencyPercent,
      };
    } else {
      const cleanedMilestones = draftMilestones
        .map((m, idx) => ({
          ...m,
          title: m.title.trim(),
          description: m.description?.trim() || undefined,
          targetDate: m.targetDate?.trim() || undefined,
          targetTime: m.targetTime?.trim() || undefined,
          order: idx,
        }))
        .filter((m) => m.title.length > 0);
      const doneCount = cleanedMilestones.filter((m) => m.completed).length;
      const pct =
        cleanedMilestones.length > 0
          ? Math.round((doneCount / cleanedMilestones.length) * 100)
          : 0;

      payload = {
        ...payload,
        milestones: cleanedMilestones,
        deliverableProgressPercent: pct,
      };
      optimisticData = {
        ...optimisticData,
        goal: {
          ...optimisticData.goal,
          milestones: cleanedMilestones,
          deliverableProgressPercent: pct,
        },
      };
    }

    // Apply immediately on frontend (zero wait)
    setData(optimisticData);
    setCacheEntry(detailCacheKey, optimisticData, {
      ...CACHE_TTLS.goals,
      tags: ["goals", "dashboard", "world"],
    });
    const prevList = patchGoalsListCache((list) =>
      list.map((g: any) =>
        String(g.id ?? g._id) === String(id)
          ? {
              ...g,
              title: trimmedTitle,
              description: trimmedDesc,
              ...(isHabit
                ? { cadence: draftCadence, signals: payload.signals }
                : {
                    milestones: payload.milestones,
                    completedMilestones: payload.milestones.filter((m: any) => m.completed).length,
                    totalMilestones: payload.milestones.length,
                  }),
            }
          : g
      )
    );
    setAddingSignal(false);
    setNewMilestoneTitle("");
    setIsEditing(false);

    // Sync to DB in background
    void fetch(`/api/goals/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error("Save failed");
        invalidateCacheByTags(["dashboard", "world"]);
        void queryClient.invalidateQueries({ queryKey: queryKeys.goals() });
        void fetchFresh(false);
      })
      .catch(() => {
        setData(prevData);
        setCacheEntry(detailCacheKey, prevData, {
          ...CACHE_TTLS.goals,
          tags: ["goals", "dashboard", "world"],
        });
        patchGoalsListCache(() => prevList);
        notify({
          title: "Couldn't save changes",
          message: "Your previous settings were restored.",
          tone: "error",
        });
      });
  };

  const handleDelete = async () => {
    if (!data?.goal) return;
    const isHabit = data.goal.nature === "habitual_cadence";
    const ok = await confirm({
      title: isHabit ? "Delete habit?" : "Delete goal?",
      description: `Remove "${data.goal.title}" from your active list?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;

    const goalTitle = data.goal.title;
    const prevList = patchGoalsListCache((list) =>
      list.filter((g: any) => String(g.id ?? g._id) !== String(id))
    );
    removeCacheEntry(detailCacheKey);
    router.push("/trajectory");

    void fetch(`/api/goals/${id}`, { method: "DELETE", keepalive: true })
      .then((res) => {
        if (!res.ok) throw new Error("Delete failed");
        invalidateCacheByTags(["dashboard", "world"]);
        void queryClient.invalidateQueries({ queryKey: queryKeys.goals() });
      })
      .catch(() => {
        patchGoalsListCache(() => prevList);
        notify({
          title: "Couldn't delete",
          message: `"${goalTitle}" was restored.`,
          tone: "error",
        });
      });
  };

  const handleDraftDaysStep = (sigKey: string, delta: number) => {
    setDraftSignals((prev) =>
      prev.map((s) =>
        s.key === sigKey
          ? {
              ...s,
              targetDaysPerWeek: Math.max(1, Math.min(7, (s.targetDaysPerWeek || 7) + delta)),
            }
          : s
      )
    );
  };

  const handleDraftWeightStep = (sigKey: string, delta: number) => {
    setDraftSignals((prev) =>
      normalizeWeightsLocal(
        prev.map((s) =>
          s.key === sigKey ? { ...s, weight: Math.max(5, s.weight + delta) } : s
        )
      )
    );
  };

  const handleDraftRemoveSignal = (sigKey: string) => {
    setDraftSignals((prev) => normalizeWeightsLocal(prev.filter((s) => s.key !== sigKey)));
  };

  const handleDraftAddSignal = (item: { key: string; label: string; days: number }) => {
    setDraftSignals((prev) => {
      if (prev.some((s) => s.key === item.key)) return prev;
      return normalizeWeightsLocal([
        ...prev,
        {
          key: item.key,
          label: item.label,
          weight: 20,
          direction: "higher_better",
          targetDaysPerWeek: item.days,
          hitDays14d: 0,
        },
      ]);
    });
    setAddingSignal(false);
  };

  const handleAddDraftMilestone = () => {
    const title = newMilestoneTitle.trim();
    if (!title) return;
    setDraftMilestones((prev) => [
      ...prev,
      {
        milestoneId: `m_${Date.now()}_${prev.length}`,
        title,
        completed: false,
        order: prev.length,
      },
    ]);
    setNewMilestoneTitle("");
  };

  const handleToggleMilestone = (msId: string) => {
    if (!data?.goal) return;
    const prevData = data;
    const currentMilestones: any[] = Array.isArray(data.goal.milestones)
      ? data.goal.milestones
      : [];
    const nextMilestones = currentMilestones.map((m: any) =>
      String(m.milestoneId || m._id) === msId
        ? {
            ...m,
            completed: !m.completed,
            completedAt: !m.completed ? new Date().toISOString() : undefined,
          }
        : m
    );
    const doneCount = nextMilestones.filter((m: any) => m.completed).length;
    const pct =
      nextMilestones.length > 0 ? Math.round((doneCount / nextMilestones.length) * 100) : 0;

    const nextData = {
      ...data,
      goal: { ...data.goal, milestones: nextMilestones, deliverableProgressPercent: pct },
    };
    setData(nextData);
    setCacheEntry(detailCacheKey, nextData, {
      ...CACHE_TTLS.goals,
      tags: ["goals", "dashboard", "world"],
    });
    const prevList = patchGoalsListCache((list) =>
      list.map((g: any) =>
        String(g.id ?? g._id) === String(id)
          ? {
              ...g,
              milestones: nextMilestones,
              completedMilestones: doneCount,
              totalMilestones: nextMilestones.length,
            }
          : g
      )
    );

    void fetch(`/api/goals/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ milestones: nextMilestones, deliverableProgressPercent: pct }),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error("Milestone update failed");
        invalidateCacheByTags(["dashboard", "world"]);
        void queryClient.invalidateQueries({ queryKey: queryKeys.goals() });
      })
      .catch(() => {
        setData(prevData);
        setCacheEntry(detailCacheKey, prevData, {
          ...CACHE_TTLS.goals,
          tags: ["goals", "dashboard", "world"],
        });
        patchGoalsListCache(() => prevList);
        notify({ title: "Couldn't update milestone", tone: "error" });
      });
  };

  const handleToggleTask = (msId: string, task: any) => {
    if (!data) return;
    const prevData = data;
    const taskId = String(task._id || task.id);
    const nextStatus = task.status === "completed" ? "pending" : "completed";
    const nextTasksByMs = {
      ...(data.tasksByMilestone || {}),
      [msId]: ((data.tasksByMilestone || {})[msId] || []).map((t: any) =>
        String(t._id || t.id) === taskId ? { ...t, status: nextStatus } : t
      ),
    };
    const nextData = { ...data, tasksByMilestone: nextTasksByMs };
    setData(nextData);
    setCacheEntry(detailCacheKey, nextData, {
      ...CACHE_TTLS.goals,
      tags: ["goals", "dashboard", "world"],
    });

    void fetch("/api/tasks/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: taskId, status: nextStatus }),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error("Task update failed");
        invalidateCacheByTags(["tasks", "dashboard", "world"]);
      })
      .catch(() => {
        setData(prevData);
        setCacheEntry(detailCacheKey, prevData, {
          ...CACHE_TTLS.goals,
          tags: ["goals", "dashboard", "world"],
        });
        notify({ title: "Couldn't update task", tone: "error" });
      });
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

  const {
    goal,
    stats,
    pressure,
    consistencyPercent = 0,
    signalBreakdown = [],
    rhythm14Days = [],
    tasksByMilestone = {},
  } = data;
  const isHabit = goal.nature === "habitual_cadence";
  const loadScore = Math.min(100, Math.max(0, Math.round(pressure?.score ?? 0)));
  const loadLabel =
    loadScore >= 83
      ? "Overloaded"
      : loadScore >= 65
        ? "Strained"
        : loadScore >= 40
          ? "Elevated"
          : "Balanced";
  const loadColor =
    loadScore >= 83
      ? "text-rose-400"
      : loadScore >= 65
        ? "text-[#D98B2B]"
        : loadScore >= 40
          ? "text-[#E5B45B]"
          : "text-[#6B8E7B]";

  const milestones: any[] = Array.isArray(goal.milestones) ? goal.milestones : [];
  const completedMsCount = milestones.filter((m) => m.completed).length;

  return (
    <div className="min-h-full w-full bg-[#111113] text-[#F5E6C8] px-6 py-6 md:px-10 md:py-8">
      <div className="max-w-4xl mx-auto flex flex-col gap-6">
        {/* Top Navigation Row */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => router.push("/trajectory")}
              className="w-9 h-9 mt-0.5 rounded-full bg-[#17171A] border border-white/[0.07] hover:border-white/[0.15] flex items-center justify-center text-[#9A9AA4] hover:text-[#F5E6C8] transition cursor-pointer shrink-0"
              aria-label="Back to Goals"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[11px] font-medium text-[#8A8A94]">
                {isHabit ? (
                  <Flame className="w-3.5 h-3.5 text-[#6B8E7B]" />
                ) : (
                  <Target className="w-3.5 h-3.5 text-[#D98B2B]" />
                )}
                <span>{isHabit ? "Habit" : "Goal"}</span>
                {isHabit && !isEditing && goal.cadence ? (
                  <span className="capitalize">· {goal.cadence}</span>
                ) : null}
              </div>

              {isEditing ? (
                <div className="flex flex-col gap-2 mt-1.5">
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder={isHabit ? "Habit name" : "Goal name"}
                    className="w-full rounded-xl bg-[#17171A] border border-white/[0.12] focus:border-[#D98B2B]/60 outline-none px-3.5 py-2 text-lg md:text-xl font-semibold text-[#F5E6C8]"
                  />
                  <input
                    type="text"
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    placeholder="Short description (optional)"
                    className="w-full rounded-xl bg-[#17171A] border border-white/[0.08] focus:border-[#D98B2B]/50 outline-none px-3.5 py-2 text-sm text-[#C5C2BA] placeholder:text-[#5C5C66]"
                  />
                  {isHabit ? (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {CADENCE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraftCadence(opt.id)}
                          className={`px-3 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                            draftCadence === opt.id
                              ? "bg-[#D98B2B]/15 border-[#D98B2B]/50 text-[#F5E6C8]"
                              : "bg-[#17171A] border-white/[0.07] text-[#8A8A94] hover:text-[#F5E6C8]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-[#F5E6C8] truncate">
                  {goal.title}
                </h1>
              )}
            </div>
          </div>

          {/* Right Header Actions: Read-only shows Edit + Delete; Edit shows Cancel + Save */}
          <div className="flex items-center gap-2 shrink-0">
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={cancelEditMode}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[#17171A] border border-white/[0.08] hover:border-white/[0.16] text-xs font-medium text-[#C5C2BA] transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  disabled={!draftTitle.trim()}
                  onClick={handleSaveEdit}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#D98B2B] hover:bg-[#E59D3E] disabled:opacity-40 text-xs font-semibold text-[#111113] transition cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={enterEditMode}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[#17171A] border border-white/[0.08] hover:border-[#D98B2B]/50 text-xs font-medium text-[#F5E6C8] transition cursor-pointer"
                  title="Edit"
                >
                  <Pencil className="w-3.5 h-3.5 text-[#D98B2B]" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  className="w-9 h-9 rounded-full bg-[#17171A] border border-white/[0.07] hover:border-rose-500/40 flex items-center justify-center text-[#8A8A94] hover:text-rose-400 transition cursor-pointer shrink-0"
                  title="Delete"
                  aria-label="Delete"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {!isEditing && goal.description && (
          <p className="text-sm text-[#9A9AA4] leading-relaxed max-w-2xl -mt-2">
            {goal.description}
          </p>
        )}

        {/* 3-Tile Telemetry KPI Strip */}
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
                <span className="text-[11px] text-[#71717A]">
                  Best {stats?.bestStreakEver ?? 0}d
                </span>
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
                  {milestones.length > 0
                    ? Math.round((completedMsCount / milestones.length) * 100)
                    : Math.round(stats?.deliverableProgressPercent ?? 0)}
                  %
                </p>
                <span className="text-[11px] text-[#71717A]">
                  {completedMsCount} of {milestones.length} milestones
                </span>
              </div>
              <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] px-5 py-4">
                <span className="text-[11px] font-medium text-[#8A8A94]">Target</span>
                <p className="text-xl md:text-2xl font-semibold text-[#F5E6C8] tabular-nums mt-1.5">
                  {goal.targetCompletionDate
                    ? formatShortDate(goal.targetCompletionDate)
                    : goal.horizon || "Open"}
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

        {/* HABIT VIEW */}
        {isHabit ? (
          <>
            {/* 14-Day Rhythm Matrix */}
            <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] p-5">
              <div className="flex items-center justify-between mb-4">
                <span className="text-xs font-medium text-[#C5C2BA]">14-day rhythm</span>
                <span className="text-[11px] font-mono text-[#8A8A94] min-h-[16px]">
                  {hoveredDay
                    ? `${formatShortDate(hoveredDay.date)} · ${
                        hoveredDay.hitSignals.length > 0
                          ? hoveredDay.hitSignals.join(", ")
                          : "No signals logged"
                      }`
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

            {/* Tracked Signals Card */}
            <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.06]">
                <span className="text-xs font-medium text-[#C5C2BA]">
                  Tracked signals ({isEditing ? draftSignals.length : signalBreakdown.length})
                </span>
                {isEditing ? (
                  <button
                    type="button"
                    onClick={() => setAddingSignal((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#D98B2B] hover:text-[#E5B45B] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add signal
                  </button>
                ) : null}
              </div>

              {isEditing && addingSignal && (
                <div className="px-5 py-4 bg-[#131316] border-b border-white/[0.06] flex flex-col gap-3">
                  <div className="flex gap-1.5 flex-wrap">
                    {SIGNAL_GROUPS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setActiveGroup(g.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                          activeGroup === g.id
                            ? "bg-[#24252D] text-[#F5E6C8]"
                            : "text-[#80808A] hover:text-[#C5C2BA]"
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {(SIGNAL_GROUPS.find((g) => g.id === activeGroup)?.items || []).map((item) => {
                      const exists = draftSignals.some((s) => s.key === item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          disabled={exists}
                          onClick={() => handleDraftAddSignal(item)}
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

              {isEditing ? (
                draftSignals.length === 0 ? (
                  <div className="px-5 py-8 text-center text-xs text-[#8A8A94]">
                    No signals attached yet. Use Add signal above.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {draftSignals.map((sig) => (
                      <div
                        key={sig.key}
                        className="px-5 py-4 flex flex-wrap md:flex-nowrap items-center gap-3"
                      >
                        <div className="flex-1 min-w-[160px]">
                          <span className="text-sm font-medium text-[#F5E6C8]">{sig.label}</span>
                        </div>

                        {/* Frequency stepper */}
                        <div className="inline-flex items-center gap-1.5 bg-[#111113] border border-white/[0.08] rounded-lg px-2 py-1 text-xs font-mono tabular-nums shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDraftDaysStep(sig.key, -1)}
                            className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                            aria-label="Decrease days per week"
                          >
                            −
                          </button>
                          <span className="text-[#F5E6C8] w-10 text-center">
                            {sig.targetDaysPerWeek}d/wk
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDraftDaysStep(sig.key, 1)}
                            className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                            aria-label="Increase days per week"
                          >
                            +
                          </button>
                        </div>

                        {/* Weight stepper */}
                        <div className="inline-flex items-center gap-1.5 bg-[#111113] border border-white/[0.08] rounded-lg px-2 py-1 text-xs font-mono tabular-nums shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDraftWeightStep(sig.key, -5)}
                            className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                            aria-label="Decrease weight"
                          >
                            −
                          </button>
                          <span className="text-[#D98B2B] w-8 text-center">{sig.weight}%</span>
                          <button
                            type="button"
                            onClick={() => handleDraftWeightStep(sig.key, 5)}
                            className="text-[#8A8A94] hover:text-[#F5E6C8] px-1 cursor-pointer"
                            aria-label="Increase weight"
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDraftRemoveSignal(sig.key)}
                          className="text-[#8A8A94] hover:text-rose-400 cursor-pointer shrink-0 p-1"
                          title="Remove signal"
                          aria-label={`Remove ${sig.label}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : signalBreakdown.length === 0 ? (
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

                      <span className="px-2.5 py-1 rounded-lg bg-[#111113] border border-white/[0.06] text-xs font-mono text-[#C5C2BA] tabular-nums shrink-0">
                        {sig.targetDaysPerWeek}d/wk
                      </span>

                      <span className="px-2.5 py-1 rounded-lg bg-[#D98B2B]/10 border border-[#D98B2B]/20 text-xs font-mono text-[#D98B2B] tabular-nums w-12 text-center shrink-0">
                        {sig.weight}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          /* FINITE GOAL VIEW: Read-only Milestones/Tasks or Edit mode */
          <div className="rounded-2xl bg-[#17171A] border border-white/[0.06] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
              <span className="text-xs font-medium text-[#C5C2BA]">
                Milestones (
                {isEditing
                  ? `${draftMilestones.length}`
                  : `${completedMsCount}/${milestones.length}`}
                )
              </span>
              {goal.targetCompletionDate && (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#8A8A94]">
                  <Calendar className="w-3.5 h-3.5" />
                  {formatShortDate(goal.targetCompletionDate)}
                </span>
              )}
            </div>

            {isEditing ? (
              <div className="p-5 flex flex-col gap-3">
                {draftMilestones.map((ms) => (
                  <div
                    key={ms.milestoneId}
                    className="rounded-xl bg-[#111113] border border-white/[0.08] p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="text"
                        value={ms.title}
                        placeholder="Milestone title"
                        onChange={(e) =>
                          setDraftMilestones((prev) =>
                            prev.map((m) =>
                              m.milestoneId === ms.milestoneId
                                ? { ...m, title: e.target.value }
                                : m
                            )
                          )
                        }
                        className="flex-1 rounded-lg bg-[#17171A] border border-white/[0.08] focus:border-[#D98B2B]/50 outline-none px-3 py-1.5 text-sm text-[#F5E6C8]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftMilestones((prev) =>
                            prev.filter((m) => m.milestoneId !== ms.milestoneId)
                          )
                        }
                        className="p-2 text-[#8A8A94] hover:text-rose-400 cursor-pointer"
                        aria-label="Remove milestone"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={ms.description || ""}
                      placeholder="Details (optional)"
                      onChange={(e) =>
                        setDraftMilestones((prev) =>
                          prev.map((m) =>
                            m.milestoneId === ms.milestoneId
                              ? { ...m, description: e.target.value }
                              : m
                          )
                        )
                      }
                      className="w-full rounded-lg bg-[#17171A] border border-white/[0.06] focus:border-[#D98B2B]/40 outline-none px-3 py-1.5 text-xs text-[#C5C2BA] placeholder:text-[#5C5C66]"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="date"
                        value={ms.targetDate || ""}
                        onChange={(e) =>
                          setDraftMilestones((prev) =>
                            prev.map((m) =>
                              m.milestoneId === ms.milestoneId
                                ? { ...m, targetDate: e.target.value }
                                : m
                            )
                          )
                        }
                        className="rounded-lg bg-[#17171A] border border-white/[0.08] focus:border-[#D98B2B]/40 outline-none px-2.5 py-1 text-xs font-mono text-[#C5C2BA]"
                      />
                      <input
                        type="time"
                        value={ms.targetTime || ""}
                        onChange={(e) =>
                          setDraftMilestones((prev) =>
                            prev.map((m) =>
                              m.milestoneId === ms.milestoneId
                                ? { ...m, targetTime: e.target.value }
                                : m
                            )
                          )
                        }
                        className="rounded-lg bg-[#17171A] border border-white/[0.08] focus:border-[#D98B2B]/40 outline-none px-2.5 py-1 text-xs font-mono text-[#C5C2BA]"
                      />
                    </div>
                  </div>
                ))}

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newMilestoneTitle}
                    onChange={(e) => setNewMilestoneTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddDraftMilestone();
                      }
                    }}
                    placeholder="Add milestone…"
                    className="flex-1 rounded-xl bg-[#111113] border border-white/[0.08] focus:border-[#D98B2B]/50 outline-none px-3 py-2 text-sm text-[#F5E6C8] placeholder:text-[#5C5C66]"
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftMilestone}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#24252D] hover:bg-[#2E303B] text-xs font-medium text-[#F5E6C8] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </div>
            ) : milestones.length === 0 ? (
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
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => handleToggleMilestone(msId)}
                          className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition cursor-pointer ${
                            ms.completed
                              ? "bg-[#6B8E7B] border-[#6B8E7B] text-[#111113]"
                              : "border-white/[0.2] hover:border-[#D98B2B]"
                          }`}
                        >
                          {ms.completed && <Check className="w-3 h-3" />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <p
                              className={`text-sm font-medium ${
                                ms.completed ? "line-through text-[#6E6E78]" : "text-[#F5E6C8]"
                              }`}
                            >
                              {ms.title}
                            </p>
                            <span className="flex items-center gap-2 shrink-0">
                              <span className="text-[11px] font-mono text-[#8A8A94] tabular-nums">
                                {ms.targetDate ? `Due ${formatShortDate(ms.targetDate)}` : "No date"}
                                {ms.targetTime ? ` · ${ms.targetTime}` : ""}
                                {msTasks.length > 0
                                  ? ` · ${msTasks.filter((t) => t.status === "completed").length}/${msTasks.length} tasks`
                                  : ""}
                              </span>
                              {!ms.completed && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const prompt = `Break down my milestone "${ms.title}" for goal "${goal.title}"${ms.targetDate ? ` (due ${formatShortDate(ms.targetDate)})` : ""} into actionable day-by-day steps matched to my free windows and variable session durations.`;
                                    router.push(`/aven?prompt=${encodeURIComponent(prompt)}`);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-[#D98B2B]/12 hover:bg-[#D98B2B]/22 border border-[#D98B2B]/30 text-[10px] font-medium text-[#E8C589] transition cursor-pointer"
                                >
                                  Plan steps
                                </button>
                              )}
                            </span>
                          </div>
                          {ms.description && ms.description !== ms.title ? (
                            <p className="text-xs text-[#9A9AA4] leading-relaxed mt-1">
                              {ms.description}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {msTasks.length > 0 && (
                        <div className="pl-8 flex flex-col gap-2">
                          {msTasks.map((t: any) => {
                            const done = t.status === "completed";
                            const dur = t.metadata?.estimatedDuration;
                            return (
                              <button
                                key={String(t._id)}
                                type="button"
                                onClick={() => handleToggleTask(msId, t)}
                                className="flex items-center justify-between gap-2 text-left group cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                      done
                                        ? "bg-[#D98B2B] border-[#D98B2B] text-[#111113]"
                                        : "border-white/[0.2] group-hover:border-[#D98B2B]"
                                    }`}
                                  >
                                    {done && <Check className="w-2.5 h-2.5" />}
                                  </span>
                                  <span
                                    className={`text-xs truncate ${
                                      done ? "line-through text-[#6E6E78]" : "text-[#E5E4DE]"
                                    }`}
                                  >
                                    {t.title}
                                  </span>
                                </span>
                                <span className="text-[11px] font-mono text-[#71717A] tabular-nums shrink-0">
                                  {t.dueDate ? formatShortDate(t.dueDate) : ""}
                                  {t.dueTime ? ` · ${t.dueTime}` : ""}
                                  {dur ? ` · ~${dur}m` : ""}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {Array.isArray(tasksByMilestone._unassigned) && tasksByMilestone._unassigned.length > 0 ? (
                  <div className="px-5 py-4 flex flex-col gap-2.5 bg-[#141418]/60">
                    <span className="text-[11px] font-medium text-[#8A8A94]">
                      Linked tasks ({tasksByMilestone._unassigned.length})
                    </span>
                    {tasksByMilestone._unassigned.map((t: any) => {
                      const done = t.status === "completed";
                      const dur = t.metadata?.estimatedDuration;
                      return (
                        <button
                          key={String(t._id)}
                          type="button"
                          onClick={() => handleToggleTask("_unassigned", t)}
                          className="flex items-center justify-between gap-2 text-left group cursor-pointer"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                done
                                  ? "bg-[#D98B2B] border-[#D98B2B] text-[#111113]"
                                  : "border-white/[0.2] group-hover:border-[#D98B2B]"
                              }`}
                            >
                              {done && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <span
                              className={`text-xs truncate ${
                                done ? "line-through text-[#6E6E78]" : "text-[#E5E4DE]"
                              }`}
                            >
                              {t.title}
                            </span>
                          </span>
                          <span className="text-[11px] font-mono text-[#71717A] tabular-nums shrink-0">
                            {t.dueDate ? formatShortDate(t.dueDate) : ""}
                            {t.dueTime ? ` · ${t.dueTime}` : ""}
                            {dur ? ` · ~${dur}m` : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
