"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Clock, Layers } from "lucide-react";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import { queryKeys } from "@/lib/queryKeys";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByTags,
  removeCacheEntry,
  setCacheEntry,
} from "@/lib/clientCache";
import { broadcastStateChange } from "@/lib/desktopBridge";
import { TabSyncCoordinator } from "@/features/runtime/services/TabSyncCoordinator";

interface TodaysFocusCardProps {
  todayBlocks: any[];
  cadenceLabel?: string;
}

interface FocusTaskItem {
  id: string;
  title: string;
  subtitle: string;
  time?: string;
  status: string;
  priority: string;
  completed: boolean;
}

const VIEWPORT_HEIGHT_PX = 208; // 3 * 64px rows + 2 * 8px gaps

export function TodaysFocusCard({ todayBlocks, cadenceLabel }: TodaysFocusCardProps) {
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const [scrollRatio, setScrollRatio] = useState(0);
  const [visibleStartIdx, setVisibleStartIdx] = useState(0);
  const [pendingToggleIds, setPendingToggleIds] = useState<Set<string>>(new Set());

  const { data, refetch } = useQuery({
    queryKey: ["tasks", "today-focus"],
    queryFn: async () => {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await fetch(
        `/api/tasks/list?filter=today&timezone=${encodeURIComponent(tz)}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error("Failed to load today's tasks");
      const json = await res.json();
      setCacheEntry("tasks:today-focus", json, {
        ...CACHE_TTLS.tasks,
        tags: ["tasks", "dashboard", "surface"],
      });
      return json;
    },
    initialData: () => getCacheEntry<any>("tasks:today-focus")?.data,
    initialDataUpdatedAt: () => getCacheEntry<any>("tasks:today-focus")?.cachedAt,
    staleTime: CACHE_TTLS.tasks.ttlMs,
  });

  useReactiveInvalidation({
    tags: ["tasks", "dashboard", "surface", "all"],
    onInvalidate: () => {
      removeCacheEntry("tasks:today-focus");
      void refetch();
    },
  });

  const tasks: FocusTaskItem[] = useMemo(() => {
    const rawLists = [
      ...(Array.isArray(data?.inProgress) ? data.inProgress : []),
      ...(Array.isArray(data?.today) ? data.today : []),
      ...(Array.isArray(data?.overdue) ? data.overdue : []),
      ...(Array.isArray(data?.completed) ? data.completed : []),
    ];

    const seen = new Set<string>();
    const out: FocusTaskItem[] = [];
    for (const t of rawLists) {
      const id = String(t?._id || t?.id || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const duration = t?.metadata?.estimatedDuration || 30;
      const priority = String(t?.priority || "medium").toLowerCase();
      const status = String(t?.status || "pending");
      out.push({
        id,
        title: String(t?.title || "Untitled Task"),
        subtitle: `${duration}m focus block${status === "in_progress" ? " · Active now" : ""}`,
        time: typeof t?.dueTime === "string" && t.dueTime ? t.dueTime : undefined,
        status,
        priority,
        completed: status === "completed",
      });
    }

    // Incomplete first (in_progress at top), completed at bottom
    out.sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.status === "in_progress" && b.status !== "in_progress") return -1;
      if (b.status === "in_progress" && a.status !== "in_progress") return 1;
      return 0;
    });
    return out;
  }, [data]);

  const completedCount = useMemo(
    () => tasks.filter((t) => t.completed).length,
    [tasks]
  );

  const isScrollable = tasks.length > 3;
  const thumbHeightPx = isScrollable
    ? Math.max(28, Math.round((3 / tasks.length) * VIEWPORT_HEIGHT_PX))
    : VIEWPORT_HEIGHT_PX;
  const maxThumbTopPx = VIEWPORT_HEIGHT_PX - thumbHeightPx;

  const syncFromScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    setScrollRatio(ratio);
    const approxIdx = Math.min(
      Math.max(0, tasks.length - 3),
      Math.round(el.scrollTop / 72)
    );
    setVisibleStartIdx(approxIdx);
  }, [tasks.length]);

  const scrollToTrackClientY = useCallback((clientY: number) => {
    const el = scrollRef.current;
    const track = trackRef.current;
    if (!el || !track) return;
    const rect = track.getBoundingClientRect();
    const usable = Math.max(1, rect.height - thumbHeightPx);
    const offset = clientY - rect.top - thumbHeightPx / 2;
    const ratio = Math.max(0, Math.min(1, offset / usable));
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = ratio * maxScroll;
  }, [thumbHeightPx]);

  const toggleTask = async (task: FocusTaskItem) => {
    if (pendingToggleIds.has(task.id)) return;
    setPendingToggleIds((prev) => new Set(prev).add(task.id));
    const nextAction = task.completed ? "uncomplete" : "complete";

    try {
      const res = await fetch("/api/tasks/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.id,
          action: nextAction,
        }),
      });
      if (!res.ok) throw new Error("Failed to toggle task");

      const tags = ["tasks", "dashboard", "calendar", "surface"];
      invalidateCacheByTags(tags);
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard() }),
      ]);
      TabSyncCoordinator.getInstance().broadcastInvalidation(tags, Date.now());
      void broadcastStateChange({ tags, deliverySeq: Date.now() });
    } catch (err) {
      console.error("[TodaysFocusCard] Toggle failed:", err);
    } finally {
      setPendingToggleIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
  };

  const nextAnchorLabel = useMemo(() => {
    const nowMs = Date.now();
    const upcoming = (todayBlocks || [])
      .filter((b) => {
        const startIso = b?.planned?.startIsoUtc;
        return startIso && new Date(startIso).getTime() > nowMs;
      })
      .sort(
        (a, b) =>
          new Date(a.planned.startIsoUtc).getTime() -
          new Date(b.planned.startIsoUtc).getTime()
      )[0];

    if (!upcoming) return "Clear schedule ahead";
    const t = new Date(upcoming.planned.startIsoUtc).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `Next: ${upcoming.title} at ${t}`;
  }, [todayBlocks]);

  return (
    <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 shadow-xl flex flex-col justify-between h-full">
      <div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#85827A]">
            <Layers size={13} className="text-[#D98B2B]" />
            <span className="tracking-wide">Today&apos;s Focus Tasks</span>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-[#85827A]">
            {isScrollable && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E1F24] border border-[#23242A] text-[#C5C2BA]">
                {visibleStartIdx + 1}–{Math.min(tasks.length, visibleStartIdx + 3)} of {tasks.length}
              </span>
            )}
            <span>
              {completedCount} of {tasks.length} addressed
            </span>
          </div>
        </div>

        {/* Fixed 3-Item Viewport + Custom Vertical Slider */}
        <div className="relative flex items-stretch gap-2 mt-2" style={{ height: `${VIEWPORT_HEIGHT_PX}px` }}>
          <div
            ref={scrollRef}
            onScroll={() => requestAnimationFrame(syncFromScroll)}
            className="flex-1 h-full overflow-y-auto space-y-2 pr-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tasks.length === 0 ? (
              <div className="h-full rounded-xl border border-dashed border-[#23242A] bg-[#111113]/50 flex flex-col items-center justify-center text-center px-4">
                <span className="text-xs text-[#C5C2BA]">No focus tasks scheduled for today</span>
                <span className="text-[11px] text-[#85827A] mt-1">
                  Add a task or ask Aven to plan your next block.
                </span>
              </div>
            ) : (
              tasks.map((task) => {
                const isHigh = task.priority === "high" || task.priority === "urgent";
                const isMedium = task.priority === "medium";
                const isActive = task.status === "in_progress";
                return (
                  <div
                    key={task.id}
                    onClick={() => toggleTask(task)}
                    className={`h-[64px] px-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      task.completed
                        ? "bg-[#1E1F24]/55 border-[#23242A] opacity-75"
                        : isActive
                          ? "bg-[#1E1F24] border-[#D98B2B]/50"
                          : "bg-[#1E1F24] border-[#23242A] hover:border-[#32343D]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={pendingToggleIds.has(task.id)}
                        className="text-[#D98B2B] shrink-0 focus:outline-none"
                      >
                        {task.completed ? (
                          <CheckCircle2 size={16} className="text-[#6B8E7B]" />
                        ) : (
                          <Circle size={16} className="text-[#85827A] hover:text-[#C5C2BA]" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-medium truncate ${
                            task.completed ? "line-through text-[#85827A]" : "text-[#F7F5F0]"
                          }`}
                        >
                          {task.title}
                        </div>
                        <div className="text-[10px] text-[#85827A] mt-0.5 truncate">
                          {task.subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {task.time && (
                        <span className="text-[10px] font-mono text-[#85827A]">
                          {task.time}
                        </span>
                      )}
                      <span
                        className={`text-[9px] font-mono font-semibold uppercase px-2 py-0.5 rounded border ${
                          isActive
                            ? "bg-[#D98B2B]/20 text-[#ffb86c] border-[#D98B2B]/40"
                            : isHigh
                              ? "bg-[#D98B2B]/15 text-[#D98B2B] border-[#D98B2B]/30"
                              : isMedium
                                ? "bg-[#7AA2B8]/15 text-[#7AA2B8] border-[#7AA2B8]/30"
                                : "bg-[#23242A] text-[#85827A] border-[#32343D]"
                        }`}
                      >
                        {isActive ? "ACTIVE" : isHigh ? "PRIORITY" : isMedium ? "FOCUS" : "CALM"}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right-Edge Custom Vertical Slider (only shown when > 3 tasks) */}
          {isScrollable && (
            <div
              ref={trackRef}
              onPointerDown={(e) => {
                draggingRef.current = true;
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                scrollToTrackClientY(e.clientY);
              }}
              onPointerMove={(e) => {
                if (draggingRef.current) {
                  scrollToTrackClientY(e.clientY);
                }
              }}
              onPointerUp={() => {
                draggingRef.current = false;
              }}
              onPointerCancel={() => {
                draggingRef.current = false;
              }}
              className="w-3 h-full flex justify-center cursor-pointer select-none touch-none py-0.5"
              title="Slide to browse all today's tasks"
            >
              <div className="relative w-[3px] h-full rounded-full bg-[#23242A]">
                <div
                  style={{
                    height: `${thumbHeightPx}px`,
                    transform: `translateY(${Math.round(scrollRatio * maxThumbTopPx)}px)`,
                  }}
                  className="w-full rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] transition-[background-color]"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-[#23242A]/70 flex items-center justify-between text-[11px] text-[#85827A]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Clock size={12} className="text-[#85827A] shrink-0" />
          <span className="truncate">{nextAnchorLabel}</span>
        </div>
        <span className="font-mono text-[10px] shrink-0">
          {cadenceLabel || "Autonomic Pacing"}
        </span>
      </div>
    </div>
  );
}
