"use client";

import { appConfirm } from "@/components/ui/ConfirmDialog";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  CloudOff,
  Dumbbell,
  Flame,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { CACHE_TTLS, setCacheEntry } from "@/lib/clientCache";
import { flushOfflineQueue, submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

interface GymProtocolPanelProps {
  routines: any[];
  gyms: any[];
  sessions: any[];
  pendingSyncCount: number;
  isOnline: boolean;
  onRoutinesChange: (next: any[]) => void;
  onGymsChange: (next: any[]) => void;
  onSessionsChange: (next: any[]) => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

function getWeekStart(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function GymProtocolPanel({
  routines,
  gyms,
  sessions,
  pendingSyncCount,
  isOnline,
  onRoutinesChange,
  onGymsChange,
  onSessionsChange,
  onRefresh,
  onToast,
}: GymProtocolPanelProps) {
  const router = useRouter();
  const [collapsedRoutines, setCollapsedRoutines] = useState<Record<string, boolean>>({});
  const [syncingNow, setSyncingNow] = useState(false);

  const gymNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of gyms) {
      map.set(String(g._id), g.name);
    }
    return map;
  }, [gyms]);

  const thisWeekSessions = useMemo(() => {
    const mon = getWeekStart(new Date()).getTime();
    return sessions.filter((s) => {
      const ts = new Date(s.date || s.createdAt || 0).getTime();
      return ts >= mon;
    });
  }, [sessions]);

  const toggleRoutine = (id: string) => {
    setCollapsedRoutines((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? false),
    }));
  };

  const handleSyncNow = async () => {
    if (syncingNow || !isOnline) return;
    setSyncingNow(true);
    try {
      const res = await flushOfflineQueue();
      if (res.synced > 0) {
        onToast(`Synced ${res.synced} pending item${res.synced > 1 ? "s" : ""}`);
        onRefresh();
      }
    } finally {
      setSyncingNow(false);
    }
  };

  const handleDeleteRoutine = async (routineId: string, routineName: string) => {
    const ok = await appConfirm({
      title: "Delete routine?",
      description: `Remove "${routineName}" from your routines?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    const next = routines.filter((r) => r._id !== routineId);
    onRoutinesChange(next);
    setCacheEntry("gym:routines", next, {
      ...CACHE_TTLS.gym,
      tags: ["gym", "vitals"],
    });

    const res = await submitWithOfflineFallback({
      domain: "gym",
      endpoint: `/api/gym/routines/${encodeURIComponent(routineId)}`,
      method: "DELETE",
      invalidateTags: ["gym", "vitals"],
    });
    if (res.ok) {
      onToast(res.queuedOffline ? "Routine deleted (queued offline)" : "Routine deleted");
    } else {
      onToast(res.error || "Failed to delete routine");
      onRefresh();
    }
  };

  const handleDeleteGym = async (gymId: string, gymName: string) => {
    const ok = await appConfirm({
      title: "Delete gym?",
      description: `Remove "${gymName}" from your gyms?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    const next = gyms.filter((g) => g._id !== gymId);
    onGymsChange(next);
    const cachedInv = { userGyms: next };
    setCacheEntry("gym:inventory", cachedInv, {
      ...CACHE_TTLS.gym,
      tags: ["gym", "vitals"],
    });

    const res = await submitWithOfflineFallback({
      domain: "gym",
      endpoint: `/api/gym/inventory/${encodeURIComponent(gymId)}`,
      method: "DELETE",
      invalidateTags: ["gym", "vitals"],
    });
    if (res.ok) {
      onToast(res.queuedOffline ? "Gym deleted (queued offline)" : "Gym deleted");
    } else {
      onToast(res.error || "Failed to delete gym");
      onRefresh();
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const ok = await appConfirm({
      title: "Delete workout?",
      description: "Remove this logged session?",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    const next = sessions.filter((s) => s._id !== sessionId);
    onSessionsChange(next);
    setCacheEntry("gym:sessions", next, {
      ...CACHE_TTLS.gym,
      tags: ["gym", "vitals", "activity"],
    });

    if (String(sessionId).startsWith("offline_")) {
      onToast("Session removed");
      return;
    }

    const res = await submitWithOfflineFallback({
      domain: "gym",
      endpoint: `/api/gym/session/${encodeURIComponent(sessionId)}`,
      method: "DELETE",
      invalidateTags: ["gym", "vitals", "activity"],
    });
    if (res.ok) {
      onToast(res.queuedOffline ? "Session deleted (queued offline)" : "Session deleted");
    } else {
      onToast(res.error || "Failed to delete session");
      onRefresh();
    }
  };

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-200">
      {/* Header Bar */}
      <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Dumbbell size={16} className="text-[#D98B2B]" />
            <h2 className="text-lg font-bold text-[#F7F5F0]">Gym Protocol</h2>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-medium text-[#ffb86c]">
                <CloudOff size={11} />
                Offline mode
              </span>
            )}
            {pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={!isOnline || syncingNow}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D98B2B]/15 border border-[#D98B2B]/30 text-[11px] font-medium text-[#ffb86c] hover:bg-[#D98B2B]/25 transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={11} className={syncingNow ? "animate-spin" : ""} />
                <span>{pendingSyncCount} pending sync</span>
              </button>
            )}
          </div>
          <p className="text-xs text-[#85827A] mt-1">
            {routines.length} {routines.length === 1 ? "routine" : "routines"} · {gyms.length}{" "}
            {gyms.length === 1 ? "gym" : "gyms"} · {thisWeekSessions.length}{" "}
            {thisWeekSessions.length === 1 ? "session" : "sessions"} this week
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => router.push("/gym/create-gym")}
            className="px-3.5 py-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#282930] text-[#F7F5F0] text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus size={13} />
            <span>Add Gym</span>
          </button>
          <button
            type="button"
            onClick={() => router.push("/gym/create-routine")}
            className="px-3.5 py-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#282930] text-[#F7F5F0] text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus size={13} />
            <span>New Routine</span>
          </button>
          <button
            type="button"
            onClick={() => router.push("/gym/log-past")}
            className="px-3.5 py-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#282930] text-[#C5C2BA] hover:text-[#F7F5F0] text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
          >
            <Calendar size={13} />
            <span>Log Past</span>
          </button>
          <button
            type="button"
            onClick={() => router.push("/gym/progress")}
            className="px-4 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-sm"
          >
            <Flame size={13} />
            <span>Progress</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Routines & Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Routines & Quick Start (7 cols) */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#85827A] flex items-center gap-2">
              <Play size={12} className="text-[#D98B2B] fill-[#D98B2B]" />
              <span>Routines</span>
            </h3>
            <span className="text-xs text-[#85827A] font-mono">{routines.length}</span>
          </div>

          {routines.length === 0 ? (
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-8 text-center space-y-3">
              <p className="text-xs text-[#85827A]">
                No routines yet. Create a gym and a split routine to start tracking sets.
              </p>
              <button
                type="button"
                onClick={() => router.push("/gym/create-routine")}
                className="px-4 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold transition cursor-pointer"
              >
                Create Routine
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {routines.map((r) => {
                const isCollapsed = collapsedRoutines[r._id] ?? routines.length > 2;
                const linkedGymName = r.gymId ? gymNameById.get(String(r.gymId)) : null;
                return (
                  <div
                    key={r._id}
                    className="bg-[#17171A] border border-[#23242A] rounded-2xl overflow-hidden transition"
                  >
                    <div className="p-4 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleRoutine(r._id)}
                        className="flex-1 flex items-center gap-3 text-left cursor-pointer min-w-0"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-semibold text-[#F7F5F0] truncate">
                              {r.routineName}
                            </h4>
                            <span className="text-[11px] font-mono text-[#85827A] bg-[#111113] border border-[#23242A] px-2 py-0.5 rounded-md shrink-0">
                              {r.splitDays?.length || 0} days
                            </span>
                          </div>
                          {linkedGymName && (
                            <p className="text-[11px] text-[#85827A] mt-0.5 truncate">
                              {linkedGymName}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => router.push(`/gym/create-routine?id=${r._id}`)}
                          title="Edit routine"
                          className="p-1.5 rounded-lg bg-[#111113] border border-[#23242A] text-[#85827A] hover:text-[#F7F5F0] transition cursor-pointer"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteRoutine(r._id, r.routineName)}
                          title="Delete routine"
                          className="p-1.5 rounded-lg bg-[#111113] border border-[#23242A] text-[#85827A] hover:text-rose-400 hover:border-rose-500/30 transition cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleRoutine(r._id)}
                          className="p-1.5 rounded-lg text-[#85827A] hover:text-[#F7F5F0] cursor-pointer"
                        >
                          {isCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div className="px-4 pb-4 pt-1 border-t border-[#23242A]/70 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {r.splitDays?.map((day: any, idx: number) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() =>
                              router.push(
                                `/gym/live-session?routineId=${r._id}&dayName=${encodeURIComponent(
                                  day.dayName
                                )}`
                              )
                            }
                            className="p-3 bg-[#111113] border border-[#23242A] hover:border-[#D98B2B]/50 rounded-xl flex items-center justify-between cursor-pointer group transition text-left"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="text-xs font-semibold text-[#F7F5F0] group-hover:text-[#ffb86c] truncate">
                                {day.dayName}
                              </div>
                              <div className="text-[11px] text-[#85827A] mt-0.5">
                                {day.exercises?.length || 0} exercises
                              </div>
                            </div>
                            <span className="w-7 h-7 rounded-full bg-[#D98B2B]/15 group-hover:bg-[#D98B2B] flex items-center justify-center text-[#D98B2B] group-hover:text-[#111113] transition shrink-0">
                              <Play size={11} className="fill-current ml-0.5" />
                            </span>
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

        {/* Right: This Week & Recent Sessions (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#85827A] flex items-center gap-2">
              <Clock size={12} className="text-[#D98B2B]" />
              <span>Recent Sessions</span>
            </h3>
            <button
              type="button"
              onClick={() => router.push("/gym/history")}
              className="text-xs text-[#D98B2B] hover:text-[#ffb86c] flex items-center gap-1 cursor-pointer font-medium"
            >
              <span>Full history</span>
              <ChevronRight size={13} />
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-8 text-center text-xs text-[#85827A]">
              No workout sessions logged yet.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {sessions.slice(0, 5).map((s) => {
                const durMins = Math.max(1, Math.round((s.durationSeconds || 0) / 60));
                const isPending = Boolean(s.pendingSync) || String(s._id).startsWith("offline_");
                return (
                  <div
                    key={s._id}
                    className="bg-[#17171A] border border-[#23242A] rounded-2xl p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-2 rounded-xl bg-[#111113] border border-[#23242A] text-[#D98B2B] shrink-0">
                        <Dumbbell size={15} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#F7F5F0] truncate">
                            {s.splitDayName || s.workoutType || "Workout"}
                          </span>
                          {isPending && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[#ffb86c] text-[10px] font-medium shrink-0">
                              Pending sync
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#85827A] flex items-center gap-2 mt-0.5 font-mono">
                          <span>{new Date(s.date).toLocaleDateString()}</span>
                          <span>·</span>
                          <span>{durMins} min</span>
                          <span>·</span>
                          <span>{s.exercises?.length || 0} ex</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!isPending && (
                        <button
                          type="button"
                          onClick={() => router.push(`/gym/edit-session?id=${s._id}`)}
                          title="Edit session"
                          className="p-1.5 rounded-lg text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition cursor-pointer"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(s._id)}
                        title="Delete session"
                        className="p-1.5 rounded-lg text-[#85827A] hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Gym Environments (Mobile Parity) */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#85827A] flex items-center gap-2">
            <Building2 size={12} className="text-[#D98B2B]" />
            <span>Gym Environments</span>
          </h3>
          <button
            type="button"
            onClick={() => router.push("/gym/create-gym")}
            className="text-xs text-[#D98B2B] hover:text-[#ffb86c] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Plus size={12} />
            <span>Add Gym</span>
          </button>
        </div>

        {gyms.length === 0 ? (
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-xs text-[#85827A]">
              Add your gym and available equipment to build tailored routines.
            </p>
            <button
              type="button"
              onClick={() => router.push("/gym/create-gym")}
              className="px-4 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold transition cursor-pointer shrink-0"
            >
              Create Gym
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {gyms.map((g) => {
              const preSeeded: string[] = Array.isArray(g.selectedPreSeeded)
                ? g.selectedPreSeeded
                : [];
              const custom: any[] = Array.isArray(g.customEquipment) ? g.customEquipment : [];
              const totalEquip = preSeeded.length + custom.length;
              const previewTags = [
                ...preSeeded.slice(0, 3),
                ...custom.slice(0, 2).map((c) => c?.name).filter(Boolean),
              ].slice(0, 3);

              return (
                <div
                  key={g._id}
                  className="bg-[#17171A] border border-[#23242A] hover:border-[#32343D] rounded-2xl p-4 flex flex-col justify-between gap-3 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-[#F7F5F0] truncate">{g.name}</h4>
                      <p className="text-[11px] text-[#85827A] mt-0.5">
                        {totalEquip} {totalEquip === 1 ? "equipment item" : "equipment items"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => router.push(`/gym/create-gym?id=${g._id}`)}
                        title="Edit gym"
                        className="p-1.5 rounded-lg bg-[#111113] border border-[#23242A] text-[#85827A] hover:text-[#F7F5F0] transition cursor-pointer"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteGym(g._id, g.name)}
                        title="Delete gym"
                        className="p-1.5 rounded-lg bg-[#111113] border border-[#23242A] text-[#85827A] hover:text-rose-400 hover:border-rose-500/30 transition cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {previewTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {previewTags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md bg-[#111113] border border-[#23242A] text-[10px] text-[#A3A098] truncate max-w-[140px]"
                        >
                          {tag}
                        </span>
                      ))}
                      {totalEquip > previewTags.length && (
                        <span className="px-2 py-0.5 rounded-md bg-[#111113] border border-[#23242A] text-[10px] text-[#85827A]">
                          +{totalEquip - previewTags.length} more
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
