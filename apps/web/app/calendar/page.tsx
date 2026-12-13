"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { CustomDatePicker, CustomTimePicker } from "@/components/ui/CustomDateTimePicker";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByPrefix,
  invalidateCacheByTags,
  setCacheEntry,
} from "@/lib/clientCache";
import {
  CanonicalOccurrenceKind,
  clampMinutes,
  ConflictPair,
  CREATE_KIND_OPTIONS,
  CreateItemKind,
  DayTimelineProjection,
  DraftCreateSelection,
  DragTaskPreview,
  getKindDisplay,
  getLinkedTaskId,
  getTodayDateString,
  getWeekDays,
  isTaskBlock,
  minutesToTimeInput,
  SNAP_MINUTES,
  snapMinutes,
  timeInputToMinutes,
  TimelineBlock,
  TimelineViewMode,
  UnscheduledTask,
} from "@/features/calendar/calendarLabels";
import { QuickCreatePopover } from "@/features/calendar/QuickCreatePopover";
import { CalendarRightRail } from "@/features/calendar/CalendarRightRail";
import { DayTimelineView } from "@/features/calendar/DayTimelineView";
import { WeekTimelineView } from "@/features/calendar/WeekTimelineView";
import { MonthTimelineView } from "@/features/calendar/MonthTimelineView";

interface ActiveTaskDrag {
  task: UnscheduledTask;
  clientX: number;
  clientY: number;
  preview: DragTaskPreview | null;
}

function patchProjectionBlocks(
  proj: DayTimelineProjection | null,
  updater: (blocks: TimelineBlock[], dateOnly: string) => TimelineBlock[]
): DayTimelineProjection | null {
  if (!proj) return null;
  return {
    ...proj,
    blocks: updater(proj.blocks || [], proj.dateOnly),
  };
}

export default function TimelinePage() {
  const [viewMode, setViewMode] = useState<TimelineViewMode>("day");
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateString());
  const [mounted, setMounted] = useState(false);
  const [currentTime, setCurrentTime] = useState<Date>(new Date());

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [dayProjection, setDayProjection] = useState<DayTimelineProjection | null>(null);
  const [todayProjection, setTodayProjection] = useState<DayTimelineProjection | null>(null);
  const [weekDaysData, setWeekDaysData] = useState<DayTimelineProjection[]>([]);
  const [monthDaysData, setMonthDaysData] = useState<DayTimelineProjection[]>([]);
  const [unscheduledTasks, setUnscheduledTasks] = useState<UnscheduledTask[]>([]);

  const [isEdgeHovered, setIsEdgeHovered] = useState(false);
  const edgeCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draftCreate, setDraftCreate] = useState<DraftCreateSelection | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<TimelineBlock | null>(null);
  const [isNewCommitmentOpen, setIsNewCommitmentOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form State: + New Commitment Modal
  const [newTitle, setNewTitle] = useState("");
  const [newDate, setNewDate] = useState(() => getTodayDateString());
  const [newStartTime, setNewStartTime] = useState("10:00");
  const [newDuration, setNewDuration] = useState("60");
  const [newKind, setNewKind] = useState<CreateItemKind>("WORK_SESSION");

  // Form State: Edit Block Modal
  const [editDate, setEditDate] = useState("");
  const [editStartTime, setEditStartTime] = useState("");
  const [editDuration, setEditDuration] = useState("60");

  // Unscheduled Task Drag State
  const [activeTaskDrag, setActiveTaskDrag] = useState<ActiveTaskDrag | null>(null);
  const taskDragRef = useRef<ActiveTaskDrag | null>(null);
  const taskDragRafRef = useRef<number | null>(null);

  const todayStr = useMemo(() => getTodayDateString(), []);
  const isToday = useMemo(() => selectedDate === todayStr, [selectedDate, todayStr]);

  useEffect(() => {
    setMounted(true);
    setCurrentTime(new Date());
    const timer = setInterval(() => setCurrentTime(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (edgeCloseTimerRef.current) clearTimeout(edgeCloseTimerRef.current);
    };
  }, []);

  const handleEdgeEnter = useCallback(() => {
    if (edgeCloseTimerRef.current) {
      clearTimeout(edgeCloseTimerRef.current);
      edgeCloseTimerRef.current = null;
    }
    setIsEdgeHovered(true);
  }, []);

  const handleEdgeLeave = useCallback(() => {
    if (edgeCloseTimerRef.current) clearTimeout(edgeCloseTimerRef.current);
    edgeCloseTimerRef.current = setTimeout(() => {
      setIsEdgeHovered(false);
    }, 220);
  }, []);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cachedToday = getCacheEntry<DayTimelineProjection>(`calendar:day:${todayStr}`);
    if (cachedToday?.data) {
      setTodayProjection(cachedToday.data);
    }
    const cachedUnscheduled = getCacheEntry<UnscheduledTask[]>("calendar:unscheduled");
    if (cachedUnscheduled?.data) {
      setUnscheduledTasks(cachedUnscheduled.data);
    }

    if (viewMode === "week") {
      const cachedWeek = getCacheEntry<{ days: DayTimelineProjection[]; unscheduledTasks?: UnscheduledTask[] }>(
        `calendar:week:${selectedDate}`
      );
      if (cachedWeek?.data) {
        setWeekDaysData(cachedWeek.data.days || []);
        if (cachedWeek.data.unscheduledTasks) {
          setUnscheduledTasks(cachedWeek.data.unscheduledTasks);
        }
        const matched = (cachedWeek.data.days || []).find((d) => d.dateOnly === selectedDate);
        if (matched) setDayProjection(matched);
        setLoading(false);
      }
    } else if (viewMode === "month") {
      const cachedMonth = getCacheEntry<{ days: DayTimelineProjection[]; unscheduledTasks?: UnscheduledTask[] }>(
        `calendar:month:${selectedDate}`
      );
      if (cachedMonth?.data) {
        setMonthDaysData(cachedMonth.data.days || []);
        if (cachedMonth.data.unscheduledTasks) {
          setUnscheduledTasks(cachedMonth.data.unscheduledTasks);
        }
        const matched = (cachedMonth.data.days || []).find((d) => d.dateOnly === selectedDate);
        if (matched) setDayProjection(matched);
        setLoading(false);
      }
    } else {
      const cachedDay = getCacheEntry<DayTimelineProjection & { unscheduledTasks?: UnscheduledTask[] }>(
        `calendar:day:${selectedDate}`
      );
      if (cachedDay?.data) {
        setDayProjection(cachedDay.data);
        if (cachedDay.data.unscheduledTasks) {
          setUnscheduledTasks(cachedDay.data.unscheduledTasks);
        }
        setLoading(false);
      }
    }
  }, [selectedDate, viewMode, todayStr]);

  // ─── Data Loading ───
  const loadTodayData = useCallback(async (force = false) => {
    const cacheKey = `calendar:day:${todayStr}`;
    const existing = getCacheEntry<DayTimelineProjection>(cacheKey);
    if (!force && existing?.isFresh) {
      setTodayProjection(existing.data);
      return;
    }
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await fetch(
        `/api/calendar/timeline?date=${todayStr}&view=day&timezone=${encodeURIComponent(tz)}`
      );
      const json = await res.json();
      if (res.ok && (json.ok || json.success)) {
        setTodayProjection(json.data);
        setCacheEntry(cacheKey, json.data, {
          ...CACHE_TTLS.calendar,
          tags: ["calendar", "tasks", "dashboard", "surface"],
        });
      }
    } catch {}
  }, [todayStr]);

  const loadData = useCallback(
    async (opts?: { silent?: boolean; force?: boolean }) => {
      const viewKey = `calendar:${viewMode}:${selectedDate}`;
      const existing = getCacheEntry<any>(viewKey);
      if (!opts?.force && existing?.isFresh) {
        setLoading(false);
        return;
      }
      const hasCached = Boolean(existing?.data);
      if (!opts?.silent && !hasCached) setLoading(true);
      setErrorBanner(null);
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const res = await fetch(
          `/api/calendar/timeline?date=${selectedDate}&view=${viewMode}&timezone=${encodeURIComponent(
            tz
          )}`
        );
        const json = await res.json();

        if (res.ok && (json.ok || json.success)) {
          setCacheEntry(viewKey, json.data, {
            ...CACHE_TTLS.calendar,
            tags: ["calendar", "tasks", "dashboard", "surface"],
          });
          if (Array.isArray(json.data?.unscheduledTasks)) {
            setCacheEntry("calendar:unscheduled", json.data.unscheduledTasks, {
              ...CACHE_TTLS.calendar,
              tags: ["calendar", "tasks"],
            });
          }

          if (viewMode === "week") {
            setWeekDaysData(json.data.days || []);
            setUnscheduledTasks(json.data.unscheduledTasks || []);
            const matchedDay = (json.data.days || []).find(
              (d: DayTimelineProjection) => d.dateOnly === selectedDate
            );
            if (matchedDay) setDayProjection(matchedDay);
          } else if (viewMode === "month") {
            setMonthDaysData(json.data.days || []);
            setUnscheduledTasks(json.data.unscheduledTasks || []);
            const matchedDay = (json.data.days || []).find(
              (d: DayTimelineProjection) => d.dateOnly === selectedDate
            );
            if (matchedDay) setDayProjection(matchedDay);
          } else {
            setDayProjection(json.data);
            setUnscheduledTasks(json.data.unscheduledTasks || []);
            if (selectedDate === todayStr) {
              setTodayProjection(json.data);
            }
          }
        } else {
          const errMsg =
            json.error?.message ||
            (typeof json.error === "string" ? json.error : "Failed to load schedule");
          setErrorBanner(errMsg);
        }
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to load schedule");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [selectedDate, viewMode, todayStr]
  );

  useEffect(() => {
    void loadTodayData(false);
  }, [loadTodayData]);

  useEffect(() => {
    void loadData({ force: false });
  }, [loadData]);

  useReactiveInvalidation({
    tags: ["tasks", "dashboard", "surface", "calendar", "all"],
    onInvalidate: () => {
      invalidateCacheByPrefix("calendar:");
      void loadData({ silent: true, force: true });
      void loadTodayData(true);
    },
  });

  useEffect(() => {
    if (selectedBlock) {
      setEditDate(selectedBlock.dateOnly);
      const startMin = selectedBlock.planned?.startMinute ?? 540;
      setEditStartTime(minutesToTimeInput(startMin));
      setEditDuration(String(selectedBlock.planned?.durationMinutes ?? 60));
    }
  }, [selectedBlock]);

  // ─── Date Navigation ───
  const navigateDate = (direction: "prev" | "next") => {
    setDraftCreate(null);
    const [y, m, d] = selectedDate.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    if (viewMode === "day") {
      date.setDate(date.getDate() + (direction === "next" ? 1 : -1));
    } else if (viewMode === "week") {
      date.setDate(date.getDate() + (direction === "next" ? 7 : -7));
    } else {
      date.setMonth(date.getMonth() + (direction === "next" ? 1 : -1));
    }
    const yr = date.getFullYear();
    const mo = String(date.getMonth() + 1).padStart(2, "0");
    const da = String(date.getDate()).padStart(2, "0");
    setSelectedDate(`${yr}-${mo}-${da}`);
  };

  const jumpToToday = () => {
    setDraftCreate(null);
    setSelectedDate(todayStr);
  };

  const handleJumpToDay = (dateOnly: string) => {
    setDraftCreate(null);
    setSelectedDate(dateOnly);
    setViewMode("day");
  };

  const headerTitle = useMemo(() => {
    const [y, m, d] = selectedDate.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    if (viewMode === "day") {
      return date.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
    }
    if (viewMode === "week") {
      const weekDays = getWeekDays(selectedDate);
      const [sy, sm, sd] = weekDays[0].split("-").map(Number);
      const [ey, em, ed] = weekDays[6].split("-").map(Number);
      const sDate = new Date(sy, sm - 1, sd);
      const eDate = new Date(ey, em - 1, ed);
      const sStr = sDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const eStr = eDate.toLocaleDateString("en-US", {
        month: sm === em ? undefined : "short",
        day: "numeric",
        year: "numeric",
      });
      return `${sStr} – ${eStr}`;
    }
    return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }, [selectedDate, viewMode]);

  // ─── Derived Blocks, Conflicts & Summary ───
  const activeBlocks: TimelineBlock[] = useMemo(() => {
    if (dayProjection?.blocks && dayProjection.blocks.length > 0) {
      return [...dayProjection.blocks].sort(
        (a, b) => (a.planned?.startMinute ?? 0) - (b.planned?.startMinute ?? 0)
      );
    }
    return [];
  }, [dayProjection]);

  const detectedConflicts: ConflictPair[] = useMemo(() => {
    const pairs: ConflictPair[] = [];
    for (let i = 0; i < activeBlocks.length; i++) {
      for (let j = i + 1; j < activeBlocks.length; j++) {
        const b1 = activeBlocks[i];
        const b2 = activeBlocks[j];
        const s1 = b1.planned?.startMinute ?? 0;
        const e1 = b1.planned?.endMinute ?? s1 + (b1.planned?.durationMinutes ?? 60);
        const s2 = b2.planned?.startMinute ?? 0;
        const e2 = b2.planned?.endMinute ?? s2 + (b2.planned?.durationMinutes ?? 60);
        if (Math.max(s1, s2) < Math.min(e1, e2)) {
          pairs.push({ blockA: b1, blockB: b2, overlapStart: Math.max(s1, s2) });
        }
      }
    }
    return pairs;
  }, [activeBlocks]);

  const daySummary = useMemo(() => {
    const blocksToMeasure = dayProjection?.blocks || [];
    let totalMins = 0;
    let focusMins = 0;

    for (const b of blocksToMeasure) {
      const dur = b.planned?.durationMinutes ?? 60;
      const isTransit =
        b.kind === "TRANSITION_BUFFER" || Boolean(b.isNonProductiveBuffer);
      if (!isTransit) {
        totalMins += dur;
      }
      if (!isTransit && getKindDisplay(b.kind).category === "focus") {
        focusMins += dur;
      }
    }

    const totalHrs = totalMins / 60;
    const openHrs = Math.max(0, 16 - totalHrs);

    return {
      scheduledHours: `${totalHrs.toFixed(1)}h`,
      focusHours: `${(focusMins / 60).toFixed(1)}h`,
      openHours: `${openHrs.toFixed(1)}h`,
    };
  }, [dayProjection]);

  const nowHour = mounted ? currentTime.getHours() : 10;
  const nowMin = mounted ? currentTime.getMinutes() : 48;
  const nowTotalMinutes = nowHour * 60 + nowMin;
  const liveTimeBadge = mounted
    ? currentTime.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "10:48 AM";

  // ─── Optimistic Mutation Engine ───
  const handleToggleTaskComplete = useCallback(
    async (taskId: string, currentlyCompleted: boolean) => {
      const nextOccStatus = currentlyCompleted ? "SCHEDULED" : "COMPLETED";
      const nextTaskStatus = currentlyCompleted ? "pending" : "completed";

      const patchTaskBlocks = (blocks: TimelineBlock[]) =>
        blocks.map((b) =>
          getLinkedTaskId(b) === taskId ? { ...b, status: nextOccStatus } : b
        );

      setDayProjection((prev) => patchProjectionBlocks(prev, patchTaskBlocks));
      setTodayProjection((prev) => patchProjectionBlocks(prev, patchTaskBlocks));
      setWeekDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, patchTaskBlocks)!)
      );
      setMonthDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, patchTaskBlocks)!)
      );
      setUnscheduledTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status: nextTaskStatus } : t))
      );

      try {
        const res = currentlyCompleted
          ? await fetch("/api/tasks/update", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: taskId, status: "pending" }),
            })
          : await fetch("/api/tasks/complete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: taskId }),
            });

        if (!res.ok) throw new Error("Failed to update task status");
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "goals", "dashboard", "surface"]);
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to update task status");
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      }
    },
    [loadData, loadTodayData]
  );

  const optimisticCreateCommitment = useCallback(
    async (params: {
      title: string;
      dateOnly: string;
      startMinute: number;
      durationMinutes: number;
      kind: CreateItemKind;
      linkedEntity?: { entityType: string; entityId: string; taskTitle: string };
    }) => {
      const tempId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const endMin = Math.min(1440, params.startMinute + params.durationMinutes);
      const startTimeStr = minutesToTimeInput(params.startMinute);

      const isTaskCreation = params.kind === "TASK";
      const optimisticBlock: TimelineBlock = {
        blockId: isTaskCreation ? `block_task_${tempId}` : tempId,
        occurrenceId: isTaskCreation ? `task_${tempId}` : tempId,
        title: params.title,
        kind: isTaskCreation ? "WORK_SESSION" : params.kind,
        dateOnly: params.dateOnly,
        status: "SCHEDULED",
        linkedEntity: params.linkedEntity
          ? {
              entityType: (params.linkedEntity.entityType as any) || "task",
              entityId: params.linkedEntity.entityId,
              taskTitle: params.linkedEntity.taskTitle,
            }
          : isTaskCreation
          ? { entityType: "task", entityId: tempId, taskTitle: params.title }
          : undefined,
        planned: {
          startMinute: params.startMinute,
          endMinute: endMin,
          durationMinutes: params.durationMinutes,
          startIsoUtc: `${params.dateOnly}T${startTimeStr}:00Z`,
          endIsoUtc: `${params.dateOnly}T${minutesToTimeInput(endMin)}:00Z`,
        },
      };

      const insertInto = (blocks: TimelineBlock[], d: string) =>
        d === params.dateOnly ? [...blocks, optimisticBlock] : blocks;

      setDayProjection((prev) => patchProjectionBlocks(prev, insertInto));
      setTodayProjection((prev) => patchProjectionBlocks(prev, insertInto));
      setWeekDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, insertInto)!)
      );
      setMonthDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, insertInto)!)
      );
      if (params.linkedEntity?.entityId) {
        setUnscheduledTasks((prev) =>
          prev.filter((t) => t.id !== params.linkedEntity?.entityId)
        );
      }

      setDraftCreate(null);
      setIsNewCommitmentOpen(false);
      setNewTitle("");
      setErrorBanner(null);

      try {
        let res: Response;
        if (params.linkedEntity?.entityType === "task" && params.linkedEntity.entityId) {
          res = await fetch("/api/tasks/update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: params.linkedEntity.entityId,
              dueDate: params.dateOnly,
              dueTime: startTimeStr,
              metadata: { estimatedDuration: params.durationMinutes },
            }),
          });
        } else if (isTaskCreation) {
          res = await fetch("/api/tasks/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: params.title,
              dueDate: params.dateOnly,
              dueTime: startTimeStr,
              priority: "medium",
              metadata: { estimatedDuration: params.durationMinutes },
            }),
          });
        } else {
          const clientTz =
            Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
          res = await fetch("/api/calendar/mutate", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-timezone": clientTz,
            },
            body: JSON.stringify({
              actionType: "schedule_occurrence",
              payload: {
                title: params.title,
                dateOnly: params.dateOnly,
                startTime: startTimeStr,
                durationMinutes: params.durationMinutes,
                kind: params.kind,
                timezone: clientTz,
                locationCategory: params.kind === "TRANSITION_BUFFER" ? "TRANSIT" : "HOME",
                ...(params.linkedEntity ? { linkedEntity: params.linkedEntity } : {}),
              },
            }),
          });
        }
        const json = await res.json();
        if (!res.ok || !(json.ok || json.success)) {
          throw new Error(json.error?.message || json.error || "Failed to save item");
        }
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "surface"]);
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to save item");
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      }
    },
    [loadData, loadTodayData]
  );

  const optimisticMoveOrResizeBlock = useCallback(
    async (
      block: TimelineBlock,
      newDateOnly: string,
      newStartMin: number,
      newDurationMin: number
    ) => {
      const occId = block.occurrenceId || block.blockId.replace(/^block_/, "");
      const linkedTaskId = getLinkedTaskId(block);
      if (!occId && !linkedTaskId) return;

      const endMin = Math.min(1440, newStartMin + newDurationMin);
      const startTimeStr = minutesToTimeInput(newStartMin);

      const updatedBlock: TimelineBlock = {
        ...block,
        dateOnly: newDateOnly,
        planned: {
          ...(block.planned || { startIsoUtc: "", endIsoUtc: "" }),
          startMinute: newStartMin,
          endMinute: endMin,
          durationMinutes: newDurationMin,
          startIsoUtc: `${newDateOnly}T${startTimeStr}:00Z`,
          endIsoUtc: `${newDateOnly}T${minutesToTimeInput(endMin)}:00Z`,
        },
      };

      const applyPatch = (blocks: TimelineBlock[], d: string) => {
        const without = blocks.filter((b) => b.blockId !== block.blockId);
        return d === newDateOnly ? [...without, updatedBlock] : without;
      };

      setDayProjection((prev) => patchProjectionBlocks(prev, applyPatch));
      setTodayProjection((prev) => patchProjectionBlocks(prev, applyPatch));
      setWeekDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, applyPatch)!)
      );
      setMonthDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, applyPatch)!)
      );
      setSelectedBlock(null);
      setErrorBanner(null);

      try {
        if (linkedTaskId) {
          const taskRes = await fetch("/api/tasks/update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: linkedTaskId,
              dueDate: newDateOnly,
              dueTime: startTimeStr,
              metadata: { estimatedDuration: newDurationMin },
            }),
          });
          if (!taskRes.ok) {
            throw new Error("Failed to update task schedule");
          }
        }

        if (occId && !occId.startsWith("task_")) {
          const clientTz =
            Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
          const res = await fetch("/api/calendar/mutate", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-timezone": clientTz,
            },
            body: JSON.stringify({
              actionType: "reschedule_occurrence",
              payload: {
                occurrenceId: occId,
                newDateOnly,
                newStartTime: startTimeStr,
                newDurationMinutes: newDurationMin,
                timezone: clientTz,
              },
            }),
          });
          const json = await res.json();
          if (!res.ok || !(json.ok || json.success)) {
            throw new Error(
              json.error?.message || json.error || "Failed to update event"
            );
          }
        }
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "surface"]);
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to update event");
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      }
    },
    [loadData, loadTodayData]
  );

  const optimisticDeleteBlock = useCallback(
    async (block: TimelineBlock) => {
      const occId = block.occurrenceId || block.blockId.replace(/^block_/, "");
      const linkedTaskId = getLinkedTaskId(block);
      if (!occId && !linkedTaskId) return;

      const removeFrom = (blocks: TimelineBlock[]) =>
        blocks.filter((b) => b.blockId !== block.blockId);

      setDayProjection((prev) => patchProjectionBlocks(prev, removeFrom));
      setTodayProjection((prev) => patchProjectionBlocks(prev, removeFrom));
      setWeekDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, removeFrom)!)
      );
      setMonthDaysData((prev) =>
        prev.map((day) => patchProjectionBlocks(day, removeFrom)!)
      );
      setSelectedBlock(null);
      setErrorBanner(null);

      try {
        if (linkedTaskId) {
          // Unschedule task cleanly so it returns to Anytime/Execute instead of deleting the task
          const res = await fetch("/api/tasks/update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: linkedTaskId, dueTime: null }),
          });
          if (!res.ok) throw new Error("Failed to unschedule task");
        } else {
          const res = await fetch("/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              actionType: "cancel_occurrence",
              payload: {
                occurrenceId: occId,
                title: block.title,
                dateOnly: block.dateOnly || selectedDate,
              },
            }),
          });
          const json = await res.json();
          if (!res.ok || !(json.ok || json.success)) {
            throw new Error(
              json.error?.message || json.error || "Failed to remove event"
            );
          }
        }
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "surface"]);
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to remove event");
        await Promise.all([loadData({ silent: true, force: true }), loadTodayData(true)]);
      }
    },
    [loadData, loadTodayData, selectedDate]
  );

  // ─── Unscheduled Task Drag-to-Grid ───
  const computeTaskDropPreview = useCallback(
    (clientX: number, clientY: number, durationMinutes: number): DragTaskPreview | null => {
      const els = document.elementsFromPoint(clientX, clientY);
      for (const el of els) {
        const day = (el as HTMLElement).getAttribute?.("data-calendar-day");
        if (!day) continue;
        const hhAttr = (el as HTMLElement).getAttribute?.("data-hour-height");
        if (hhAttr) {
          const hourHeight = Number(hhAttr);
          const rect = (el as HTMLElement).getBoundingClientRect();
          const relY = clientY - rect.top;
          const rawMin = (relY / hourHeight) * 60;
          const startMinute = clampMinutes(
            snapMinutes(rawMin, SNAP_MINUTES),
            0,
            1440 - durationMinutes
          );
          return { dateOnly: day, startMinute, durationMinutes };
        }
        return { dateOnly: day, startMinute: 540, durationMinutes };
      }
      return null;
    },
    []
  );

  const handleStartTaskDrag = useCallback(
    (task: UnscheduledTask, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const duration = task.estimatedMinutes || 45;
      const initial: ActiveTaskDrag = {
        task,
        clientX: e.clientX,
        clientY: e.clientY,
        preview: computeTaskDropPreview(e.clientX, e.clientY, duration),
      };
      taskDragRef.current = initial;
      setActiveTaskDrag(initial);
    },
    [computeTaskDropPreview]
  );

  useEffect(() => {
    if (!activeTaskDrag) return;

    const onMove = (e: PointerEvent) => {
      const cur = taskDragRef.current;
      if (!cur) return;
      const duration = cur.task.estimatedMinutes || 45;
      cur.clientX = e.clientX;
      cur.clientY = e.clientY;
      cur.preview = computeTaskDropPreview(e.clientX, e.clientY, duration);

      if (taskDragRafRef.current === null) {
        taskDragRafRef.current = requestAnimationFrame(() => {
          taskDragRafRef.current = null;
          if (taskDragRef.current) {
            setActiveTaskDrag({ ...taskDragRef.current });
          }
        });
      }
    };

    const onUp = () => {
      const cur = taskDragRef.current;
      taskDragRef.current = null;
      setActiveTaskDrag(null);
      if (taskDragRafRef.current !== null) {
        cancelAnimationFrame(taskDragRafRef.current);
        taskDragRafRef.current = null;
      }

      if (cur?.preview) {
        void optimisticCreateCommitment({
          title: cur.task.title,
          dateOnly: cur.preview.dateOnly,
          startMinute: cur.preview.startMinute,
          durationMinutes: cur.preview.durationMinutes,
          kind: "WORK_SESSION",
          linkedEntity: {
            entityType: "task",
            entityId: cur.task.id,
            taskTitle: cur.task.title,
          },
        });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [activeTaskDrag !== null, computeTaskDropPreview, optimisticCreateCommitment]);

  // ─── Handlers for Modals & Rail ───
  const handleCreateCommitmentModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || submitting) return;
    setSubmitting(true);
    await optimisticCreateCommitment({
      title: newTitle.trim(),
      dateOnly: newDate || selectedDate,
      startMinute: timeInputToMinutes(newStartTime),
      durationMinutes: parseInt(newDuration, 10) || 60,
      kind: newKind,
    });
    setSubmitting(false);
  };

  const handleSaveEditModal = async () => {
    if (!selectedBlock || submitting) return;
    setSubmitting(true);
    await optimisticMoveOrResizeBlock(
      selectedBlock,
      editDate || selectedBlock.dateOnly,
      timeInputToMinutes(editStartTime),
      parseInt(editDuration, 10) || 60
    );
    setSubmitting(false);
  };

  const handleShiftConflict = (conflict: ConflictPair) => {
    const blockAEnd =
      (conflict.blockA.planned?.startMinute ?? 0) +
      (conflict.blockA.planned?.durationMinutes ?? 60);
    const durB = conflict.blockB.planned?.durationMinutes ?? 45;
    const targetStart = Math.min(1440 - durB, blockAEnd);
    void optimisticMoveOrResizeBlock(
      conflict.blockB,
      conflict.blockB.dateOnly,
      targetStart,
      durB
    );
  };

  const handleScheduleUnscheduled = (task: UnscheduledTask) => {
    void optimisticCreateCommitment({
      title: task.title,
      dateOnly: selectedDate,
      startMinute: 14 * 60,
      durationMinutes: task.estimatedMinutes || 45,
      kind: "WORK_SESSION",
      linkedEntity: {
        entityType: "task",
        entityId: task.id,
        taskTitle: task.title,
      },
    });
  };

  const hasActionableRailItems =
    unscheduledTasks.length > 0 || detectedConflicts.length > 0;
  const isRightRailVisible =
    hasActionableRailItems || isEdgeHovered || activeTaskDrag !== null;

  return (
    <div className="relative min-h-screen bg-[#111113] text-[#F7F5F0] overflow-x-hidden font-sans pb-16 selection:bg-[#D98B2B]/30">
      {/* Subtle coordinate background */}
      <div
        className="absolute inset-0 pointer-events-none z-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255, 255, 255, 0.02) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.02) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
          maskImage:
            "radial-gradient(ellipse 65% 60% at 50% 48%, black 15%, rgba(0,0,0,0.4) 55%, transparent 88%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 65% 60% at 50% 48%, black 15%, rgba(0,0,0,0.4) 55%, transparent 88%)",
        }}
      />

      <div className="relative z-10 max-w-[1620px] mx-auto px-5 sm:px-6 py-5">
        {/* Top Control Strip */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#23242A]">
          <div className="flex items-center gap-3">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F7F5F0]">
              {headerTitle}
            </h1>
            <button
              type="button"
              onClick={jumpToToday}
              className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                isToday
                  ? "bg-[#D98B2B]/15 border-[#D98B2B]/50 text-[#F5E6C8]"
                  : "bg-[#1E1F24] border-[#2A2B33] text-stone-300 hover:text-white hover:bg-[#25262D]"
              }`}
            >
              Today
            </button>
            <div className="flex items-center gap-0.5 bg-[#17171A] border border-[#23242A] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => navigateDate("prev")}
                className="p-1 hover:bg-[#23242A] rounded text-stone-400 hover:text-white transition-colors"
                title="Previous"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigateDate("next")}
                className="p-1 hover:bg-[#23242A] rounded text-stone-400 hover:text-white transition-colors"
                title="Next"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            {loading && (
              <RefreshCw className="w-3.5 h-3.5 text-stone-500 animate-spin ml-1" />
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center bg-[#17171A] border border-[#23242A] rounded-xl p-1">
              {(["day", "week", "month"] as TimelineViewMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setDraftCreate(null);
                    setViewMode(mode);
                  }}
                  className={`px-3.5 py-1 rounded-lg text-xs font-semibold capitalize transition-colors ${
                    viewMode === mode
                      ? "bg-[#23242A] text-[#F7F5F0]"
                      : "text-stone-400 hover:text-[#F7F5F0]"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setNewDate(selectedDate);
                setIsNewCommitmentOpen(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#E29D52] hover:bg-[#F0AF62] text-[#141517] rounded-xl text-xs font-bold transition-colors shadow-sm"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>New Commitment</span>
            </button>
          </div>
        </div>

        {errorBanner && (
          <div className="mt-3 px-3.5 py-2 rounded-xl bg-red-950/40 border border-red-800/50 text-xs text-red-200 flex items-center justify-between">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main Workspace: Full-Flex Calendar + Collapsible Right Rail */}
        <div className="flex flex-col lg:flex-row gap-5 mt-5 items-start">
          <div className="flex-1 min-w-0 w-full">
            {viewMode === "day" && (
              <DayTimelineView
                selectedDate={selectedDate}
                isToday={isToday}
                nowTotalMinutes={nowTotalMinutes}
                liveTimeBadge={liveTimeBadge}
                blocks={activeBlocks}
                conflicts={detectedConflicts}
                anytimeTasks={unscheduledTasks.filter((t) => t.dueDate === selectedDate)}
                activeDraft={draftCreate}
                dragTaskPreview={activeTaskDrag?.preview || null}
                onDraftCreate={setDraftCreate}
                onMoveOrResizeBlock={(block, d, s, dur) =>
                  void optimisticMoveOrResizeBlock(block, d, s, dur)
                }
                onSelectBlock={setSelectedBlock}
                onToggleTaskComplete={(id, done) => void handleToggleTaskComplete(id, done)}
                onStartTaskDrag={handleStartTaskDrag}
              />
            )}

            {viewMode === "week" && (
              <WeekTimelineView
                selectedDate={selectedDate}
                todayStr={todayStr}
                nowTotalMinutes={nowTotalMinutes}
                weekDaysData={weekDaysData}
                unscheduledTasks={unscheduledTasks}
                activeDraft={draftCreate}
                dragTaskPreview={activeTaskDrag?.preview || null}
                onDraftCreate={setDraftCreate}
                onMoveOrResizeBlock={(block, d, s, dur) =>
                  void optimisticMoveOrResizeBlock(block, d, s, dur)
                }
                onSelectBlock={setSelectedBlock}
                onJumpToDay={handleJumpToDay}
                onToggleTaskComplete={(id, done) => void handleToggleTaskComplete(id, done)}
                onStartTaskDrag={handleStartTaskDrag}
              />
            )}

            {viewMode === "month" && (
              <MonthTimelineView
                selectedDate={selectedDate}
                todayStr={todayStr}
                monthDaysData={monthDaysData}
                activeDraft={draftCreate}
                dragTaskPreview={activeTaskDrag?.preview || null}
                onDraftCreate={setDraftCreate}
                onMoveBlockToDate={(block, newDate) =>
                  void optimisticMoveOrResizeBlock(
                    block,
                    newDate,
                    block.planned?.startMinute ?? 540,
                    block.planned?.durationMinutes ?? 60
                  )
                }
                onSelectBlock={setSelectedBlock}
                onJumpToDay={handleJumpToDay}
              />
            )}
          </div>

          <CalendarRightRail
            isOpen={isRightRailVisible}
            unscheduledTasks={unscheduledTasks}
            conflicts={detectedConflicts}
            scheduledHours={daySummary.scheduledHours}
            focusHours={daySummary.focusHours}
            openHours={daySummary.openHours}
            submitting={submitting}
            onScheduleTask={handleScheduleUnscheduled}
            onStartTaskDrag={handleStartTaskDrag}
            onShiftConflict={handleShiftConflict}
            onRemoveBlock={(b) => void optimisticDeleteBlock(b)}
            onMouseEnter={handleEdgeEnter}
            onMouseLeave={handleEdgeLeave}
          />
        </div>
      </div>

      {/* Right-Edge Hover-Glide Reveal Strip (visible when rail is auto-collapsed) */}
      {!isRightRailVisible && (
        <div
          onMouseEnter={handleEdgeEnter}
          onMouseLeave={handleEdgeLeave}
          aria-label="Reveal schedule panel"
          className="hidden lg:flex fixed top-24 bottom-8 right-0 w-6 z-30 items-center justify-end pr-1.5 group cursor-pointer"
        >
          <div className="w-[3px] h-10 rounded-full bg-white/15 group-hover:bg-[#D98B2B]/70 transition-colors" />
        </div>
      )}

      {/* Anchored Notion-Style Quick-Create Popover */}
      {draftCreate && (
        <QuickCreatePopover
          draft={draftCreate}
          onDraftChange={setDraftCreate}
          onSubmit={(payload) => void optimisticCreateCommitment(payload)}
          onCancel={() => setDraftCreate(null)}
        />
      )}

      {/* Floating Pill While Dragging Unscheduled Task */}
      {activeTaskDrag && (
        <div
          style={{
            transform: `translate3d(${activeTaskDrag.clientX + 12}px, ${
              activeTaskDrag.clientY + 12
            }px, 0)`,
          }}
          className="fixed top-0 left-0 z-50 pointer-events-none px-3 py-1.5 rounded-xl bg-[#1E1F24] border border-[#6B8E7B] shadow-2xl text-xs font-semibold text-[#F7F5F0]"
        >
          {activeTaskDrag.task.title}
        </div>
      )}

      {/* Modal 1: + New Commitment Modal */}
      {isNewCommitmentOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#17171A] border border-[#2A2B33] rounded-2xl max-w-md w-full p-6 text-[#F7F5F0] shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-[#23242A]">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#D98B2B]" />
                <h3 className="text-sm font-bold">New Commitment</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsNewCommitmentOpen(false)}
                className="text-stone-400 hover:text-white p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateCommitmentModal}
              className="mt-4 flex flex-col gap-4"
            >
              <div>
                <label className="text-[11px] font-medium text-stone-400 block mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Deep Focus Session"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <CustomDatePicker
                  label="Date"
                  value={newDate}
                  onChange={(val) => setNewDate(val)}
                />
                <CustomTimePicker
                  label="Start Time"
                  value={newStartTime}
                  onChange={(val) => setNewStartTime(val)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-stone-400 block">
                  Duration (Mins)
                </label>
                <div className="flex items-center gap-2">
                  {[
                    { label: "15m", val: "15" },
                    { label: "30m", val: "30" },
                    { label: "45m", val: "45" },
                    { label: "60m", val: "60" },
                    { label: "90m", val: "90" },
                  ].map((dp) => (
                    <button
                      key={dp.val}
                      type="button"
                      onClick={() => setNewDuration(dp.val)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-mono transition-colors cursor-pointer border ${
                        newDuration === dp.val
                          ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52] font-bold"
                          : "bg-[#111113] border-[#2A2B33] text-stone-400 hover:text-white"
                      }`}
                    >
                      {dp.label}
                    </button>
                  ))}
                  <input
                    type="number"
                    min="15"
                    step="15"
                    value={newDuration}
                    onChange={(e) => setNewDuration(e.target.value)}
                    className="w-20 bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-1.5 text-xs text-white outline-none ml-auto text-right font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-stone-400 block">
                  Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {CREATE_KIND_OPTIONS.map((cat) => {
                    const isSelected = newKind === cat.value;
                    return (
                      <button
                        key={cat.value}
                        type="button"
                        onClick={() => setNewKind(cat.value)}
                        className={`py-2 px-3 rounded-xl text-xs font-medium border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                          isSelected
                            ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52] font-semibold"
                            : "bg-[#111113] border-[#2A2B33] text-stone-400 hover:text-white hover:bg-[#1E1F24]"
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${cat.dot}`} />
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#23242A]">
                <button
                  type="button"
                  onClick={() => setIsNewCommitmentOpen(false)}
                  className="px-4 py-2 bg-[#1E1F24] hover:bg-[#25262D] text-stone-300 rounded-xl text-xs font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#E29D52] hover:bg-[#F0AF62] text-[#141517] rounded-xl text-xs font-bold transition-colors shadow-sm"
                >
                  {submitting ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Edit / Inspect Block Modal */}
      {selectedBlock && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#17171A] border border-[#2A2B33] rounded-2xl max-w-md w-full p-6 text-[#F7F5F0] shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-[#23242A]">
              <div>
                <span className="text-[11px] font-medium text-stone-400">
                  {isTaskBlock(selectedBlock)
                    ? "Task"
                    : getKindDisplay(selectedBlock.kind).label}
                </span>
                <h3 className="text-base font-bold text-white mt-0.5">
                  {selectedBlock.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBlock(null)}
                className="text-stone-400 hover:text-white p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-4">
              <div>
                <label className="text-[11px] font-medium text-stone-400 block mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-medium text-stone-400 block mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={editStartTime}
                    onChange={(e) => setEditStartTime(e.target.value)}
                    className="w-full bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-stone-400 block mb-1">
                    Duration (Mins)
                  </label>
                  <input
                    type="number"
                    min="15"
                    step="15"
                    value={editDuration}
                    onChange={(e) => setEditDuration(e.target.value)}
                    className="w-full bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-[#23242A]">
                <button
                  type="button"
                  onClick={() => void optimisticDeleteBlock(selectedBlock)}
                  disabled={submitting}
                  className="px-3 py-1.5 bg-red-950/40 hover:bg-red-900/60 border border-red-800/40 text-red-300 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isTaskBlock(selectedBlock) ? "Unschedule" : "Remove"}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedBlock(null)}
                    className="px-4 py-2 bg-[#1E1F24] hover:bg-[#25262D] text-stone-300 rounded-xl text-xs font-semibold transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveEditModal()}
                    disabled={submitting}
                    className="px-4 py-2 bg-[#E29D52] hover:bg-[#F0AF62] text-[#141517] rounded-xl text-xs font-bold transition-colors shadow-sm"
                  >
                    {submitting ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
