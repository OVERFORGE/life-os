"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  clampMinutes,
  computeOverlappingLayout,
  DayTimelineProjection,
  DraftCreateSelection,
  DragTaskPreview,
  formatCompactTime,
  formatDurationCompact,
  formatHourAxisLabel,
  formatTimeRange,
  getKindDisplay,
  getLinkedTaskId,
  getWeekDays,
  HOURS_24,
  isTaskBlock,
  KIND_DISPLAY_MAP,
  MIN_DURATION_MINUTES,
  SNAP_MINUTES,
  snapMinutes,
  TimelineBlock,
  UnscheduledTask,
  WEEK_HOUR_HEIGHT,
} from "./calendarLabels";

interface WeekTimelineViewProps {
  selectedDate: string;
  todayStr: string;
  nowTotalMinutes: number;
  weekDaysData: DayTimelineProjection[];
  unscheduledTasks?: UnscheduledTask[];
  activeDraft: DraftCreateSelection | null;
  dragTaskPreview: DragTaskPreview | null;
  onDraftCreate: (draft: DraftCreateSelection) => void;
  onMoveOrResizeBlock: (
    block: TimelineBlock,
    newDateOnly: string,
    newStartMin: number,
    newDurationMin: number
  ) => void;
  onSelectBlock: (block: TimelineBlock) => void;
  onJumpToDay: (dateOnly: string) => void;
  onToggleTaskComplete?: (taskId: string, currentlyCompleted: boolean) => void;
  onStartTaskDrag?: (task: UnscheduledTask, e: React.PointerEvent) => void;
}

type WeekGesture =
  | {
      mode: "create";
      pointerId: number;
      dateOnly: string;
      colIndex: number;
      startClientY: number;
      anchorMin: number;
      currentMin: number;
      hasMoved: boolean;
    }
  | {
      mode: "move" | "resize-top" | "resize-bottom";
      pointerId: number;
      block: TimelineBlock;
      startClientY: number;
      origDateOnly: string;
      origStartMin: number;
      origDurationMin: number;
      liveDateOnly: string;
      liveStartMin: number;
      liveDurationMin: number;
      hasMoved: boolean;
    };

export function WeekTimelineView({
  selectedDate,
  todayStr,
  nowTotalMinutes,
  weekDaysData,
  unscheduledTasks = [],
  activeDraft,
  dragTaskPreview,
  onDraftCreate,
  onMoveOrResizeBlock,
  onSelectBlock,
  onJumpToDay,
  onToggleTaskComplete,
  onStartTaskDrag,
}: WeekTimelineViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const columnsGridRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<WeekGesture | null>(null);
  const rafRef = useRef<number | null>(null);
  const [, setRenderTick] = useState(0);

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);

  const forceGestureRender = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setRenderTick((t) => t + 1);
    });
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const now = new Date();
    const target = Math.max(0, (now.getHours() - 1) * WEEK_HOUR_HEIGHT);
    el.scrollTo({ top: target, behavior: "smooth" });
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const clientYToMinutes = (clientY: number): number => {
    const rect = columnsGridRef.current?.getBoundingClientRect();
    if (!rect) return 540;
    const relY = clientY - rect.top;
    const rawMin = (relY / WEEK_HOUR_HEIGHT) * 60;
    return clampMinutes(snapMinutes(rawMin, SNAP_MINUTES), 0, 1440);
  };

  const clientXToDay = (clientX: number): string => {
    const rect = columnsGridRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return selectedDate;
    const colW = rect.width / 7;
    const idx = Math.max(0, Math.min(6, Math.floor((clientX - rect.left) / colW)));
    return weekDays[idx] || selectedDate;
  };

  // ─── Empty Column Pointer Down -> Drag-to-Create ───
  const handleColumnPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    dateOnly: string,
    colIndex: number
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-calendar-block]")) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const anchorMin = clampMinutes(clientYToMinutes(e.clientY), 0, 1425);

    gestureRef.current = {
      mode: "create",
      pointerId: e.pointerId,
      dateOnly,
      colIndex,
      startClientY: e.clientY,
      anchorMin,
      currentMin: anchorMin + 30,
      hasMoved: false,
    };
    setRenderTick((t) => t + 1);
  };

  const handleColumnPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.mode !== "create" || g.pointerId !== e.pointerId) return;

    if (Math.abs(e.clientY - g.startClientY) > 6) {
      g.hasMoved = true;
    }
    if (g.hasMoved) {
      g.currentMin = clientYToMinutes(e.clientY);
    }
    forceGestureRender();
  };

  const handleColumnPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.mode !== "create" || g.pointerId !== e.pointerId) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    gestureRef.current = null;
    setRenderTick((t) => t + 1);

    const startMin = g.hasMoved
      ? Math.min(g.anchorMin, g.currentMin)
      : g.anchorMin;
    const rawEnd = g.hasMoved
      ? Math.max(g.anchorMin, g.currentMin)
      : g.anchorMin + 30;
    const durationMin = Math.max(
      MIN_DURATION_MINUTES,
      Math.min(1440 - startMin, rawEnd - startMin || 30)
    );

    const gridRect = columnsGridRef.current?.getBoundingClientRect();
    const colW = gridRect ? gridRect.width / 7 : 120;
    const anchorX = gridRect
      ? gridRect.left + (g.colIndex + 0.85) * colW
      : e.clientX;
    const anchorY = gridRect
      ? gridRect.top + (startMin / 60) * WEEK_HOUR_HEIGHT
      : e.clientY;

    onDraftCreate({
      dateOnly: g.dateOnly,
      startMinute: clampMinutes(startMin, 0, 1425),
      durationMinutes: durationMin,
      anchorRect: { x: anchorX, y: anchorY },
    });
  };

  // ─── Block Move (Vertical + Cross-Day Horizontal) & Resize ───
  const handleBlockPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    block: TimelineBlock,
    mode: "move" | "resize-top" | "resize-bottom"
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    const origStartMin = block.planned?.startMinute ?? 540;
    const origDurationMin = block.planned?.durationMinutes ?? 60;

    gestureRef.current = {
      mode,
      pointerId: e.pointerId,
      block,
      startClientY: e.clientY,
      origDateOnly: block.dateOnly,
      origStartMin,
      origDurationMin,
      liveDateOnly: block.dateOnly,
      liveStartMin: origStartMin,
      liveDurationMin: origDurationMin,
      hasMoved: false,
    };
  };

  const handleBlockPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.mode === "create" || g.pointerId !== e.pointerId) return;

    const deltaPx = e.clientY - g.startClientY;
    if (!g.hasMoved && Math.abs(deltaPx) > 5) {
      g.hasMoved = true;
    }
    if (!g.hasMoved && g.mode === "move") {
      const hoveredDay = clientXToDay(e.clientX);
      if (hoveredDay !== g.origDateOnly) {
        g.hasMoved = true;
      }
    }
    if (!g.hasMoved) return;

    const deltaMins = snapMinutes((deltaPx / WEEK_HOUR_HEIGHT) * 60, SNAP_MINUTES);
    const origEnd = g.origStartMin + g.origDurationMin;

    if (g.mode === "move") {
      g.liveDateOnly = clientXToDay(e.clientX);
      g.liveStartMin = clampMinutes(
        g.origStartMin + deltaMins,
        0,
        1440 - g.origDurationMin
      );
      g.liveDurationMin = g.origDurationMin;
    } else if (g.mode === "resize-bottom") {
      g.liveStartMin = g.origStartMin;
      const nextEnd = clampMinutes(
        origEnd + deltaMins,
        g.origStartMin + MIN_DURATION_MINUTES,
        1440
      );
      g.liveDurationMin = nextEnd - g.origStartMin;
    } else if (g.mode === "resize-top") {
      const nextStart = clampMinutes(
        g.origStartMin + deltaMins,
        0,
        origEnd - MIN_DURATION_MINUTES
      );
      g.liveStartMin = nextStart;
      g.liveDurationMin = origEnd - nextStart;
    }

    forceGestureRender();
  };

  const handleBlockPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.mode === "create" || g.pointerId !== e.pointerId) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    gestureRef.current = null;
    setRenderTick((t) => t + 1);

    if (!g.hasMoved) {
      onSelectBlock(g.block);
      return;
    }

    if (
      g.liveDateOnly !== g.origDateOnly ||
      g.liveStartMin !== g.origStartMin ||
      g.liveDurationMin !== g.origDurationMin
    ) {
      onMoveOrResizeBlock(
        g.block,
        g.liveDateOnly,
        g.liveStartMin,
        g.liveDurationMin
      );
    }
  };

  const activeGesture = gestureRef.current;
  const liveNeedleTop = (nowTotalMinutes / 60) * WEEK_HOUR_HEIGHT;

  // Group blocks by day, placing any cross-day moved block into its live target day
  const blocksByDay = useMemo(() => {
    const map = new Map<string, TimelineBlock[]>();
    for (const d of weekDays) map.set(d, []);

    for (const dayProj of weekDaysData) {
      for (const b of dayProj.blocks || []) {
        const isMovingThis =
          activeGesture &&
          activeGesture.mode !== "create" &&
          activeGesture.hasMoved &&
          activeGesture.block.blockId === b.blockId;

        if (isMovingThis) {
          const arr = map.get(activeGesture.liveDateOnly) || [];
          arr.push({
            ...b,
            dateOnly: activeGesture.liveDateOnly,
            planned: {
              ...(b.planned || {
                startIsoUtc: "",
                endIsoUtc: "",
              }),
              startMinute: activeGesture.liveStartMin,
              endMinute: activeGesture.liveStartMin + activeGesture.liveDurationMin,
              durationMinutes: activeGesture.liveDurationMin,
            },
          });
          map.set(activeGesture.liveDateOnly, arr);
        } else {
          const arr = map.get(b.dateOnly) || [];
          arr.push(b);
          map.set(b.dateOnly, arr);
        }
      }
    }
    return map;
  }, [weekDays, weekDaysData, activeGesture]);

  const anytimeByDay = useMemo(() => {
    const map = new Map<string, UnscheduledTask[]>();
    for (const d of weekDays) map.set(d, []);
    for (const t of unscheduledTasks) {
      if (t.dueDate && map.has(t.dueDate)) {
        map.get(t.dueDate)!.push(t);
      }
    }
    return map;
  }, [weekDays, unscheduledTasks]);

  const hasWeekAnytime = useMemo(
    () => Array.from(anytimeByDay.values()).some((list) => list.length > 0),
    [anytimeByDay]
  );

  return (
    <div className="bg-[#17171A]/80 border border-[#23242A] rounded-2xl p-4 sm:p-5 backdrop-blur-md shadow-xl overflow-hidden flex flex-col">
      {/* Header Row */}
      <div className="flex items-center border-b border-[#23242A]/70 pb-3">
        <div className="w-12 sm:w-14 shrink-0" />
        <div className="flex-1 grid grid-cols-7 gap-1 min-w-[660px]">
          {weekDays.map((dayStr) => {
            const [y, m, d] = dayStr.split("-").map(Number);
            const colDate = new Date(y, m - 1, d);
            const dayName = colDate.toLocaleDateString("en-US", {
              weekday: "short",
            });
            const isColToday = dayStr === todayStr;
            const dayProj = weekDaysData.find((w) => w.dateOnly === dayStr);
            const totalMins = (dayProj?.blocks || []).reduce(
              (acc, b) => acc + (b.planned?.durationMinutes ?? 60),
              0
            );

            return (
              <button
                key={dayStr}
                type="button"
                onClick={() => onJumpToDay(dayStr)}
                className="flex items-center justify-between px-2 py-1 rounded-lg hover:bg-[#1E1F24] transition-colors text-left"
                title="Open Day view"
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-stone-400">
                    {dayName}
                  </span>
                  <span
                    className={`text-xs font-bold px-1.5 py-0.5 rounded-md ${
                      isColToday
                        ? "bg-[#D98B2B] text-[#111113]"
                        : "text-stone-200"
                    }`}
                  >
                    {d}
                  </span>
                </div>
                {totalMins > 0 && (
                  <span className="text-[10px] font-mono text-stone-500">
                    {(totalMins / 60).toFixed(1)}h
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Per-day Anytime Tasks Row */}
      {hasWeekAnytime && (
        <div className="flex items-start border-b border-[#23242A]/70 py-2">
          <div className="w-12 sm:w-14 shrink-0 text-[10px] font-mono text-stone-500 pt-1 pr-2 text-right">
            Anytime
          </div>
          <div className="flex-1 grid grid-cols-7 gap-1 min-w-[660px]">
            {weekDays.map((dayStr) => {
              const list = anytimeByDay.get(dayStr) || [];
              return (
                <div key={`any-${dayStr}`} className="flex flex-col gap-1 px-0.5">
                  {list.map((task) => {
                    const done = task.status === "completed";
                    return (
                      <div
                        key={task.id}
                        onPointerDown={(e) => {
                          if ((e.target as HTMLElement).closest("button")) return;
                          onStartTaskDrag?.(task, e);
                        }}
                        className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] select-none ${
                          onStartTaskDrag ? "cursor-grab active:cursor-grabbing" : ""
                        } ${
                          done
                            ? "bg-[#17171A]/50 border-[#23242A] text-stone-500"
                            : "bg-[#191B1F] border-[#2D313A] text-[#F7F5F0]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onToggleTaskComplete?.(task.id, done)}
                          className={`w-3 h-3 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                            done
                              ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                              : "border-stone-500 hover:border-emerald-400"
                          }`}
                        >
                          {done && <Check className="w-2 h-2" />}
                        </button>
                        <span className={`truncate ${done ? "line-through" : ""}`}>
                          {task.title}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable 24-hour 7-Column Grid */}
      <div
        ref={scrollRef}
        className="relative mt-2 overflow-y-auto overflow-x-auto pr-1 scrollbar-thin scrollbar-thumb-[#23242A]"
        style={{ height: "680px" }}
      >
        <div
          className="relative flex min-w-[710px]"
          style={{
            height: `${24 * WEEK_HOUR_HEIGHT}px`,
            minHeight: `${24 * WEEK_HOUR_HEIGHT}px`,
          }}
        >
          {/* Left Time Axis */}
          <div className="w-12 sm:w-14 shrink-0 select-none">
            {HOURS_24.map((hour) => (
              <div
                key={hour}
                className="text-[10px] font-mono text-stone-500 flex items-start justify-end pr-2.5"
                style={{ height: `${WEEK_HOUR_HEIGHT}px` }}
              >
                {hour > 0 && (
                  <span className="-mt-2">{formatHourAxisLabel(hour)}</span>
                )}
              </div>
            ))}
          </div>

          {/* 7 Columns Grid */}
          <div
            ref={columnsGridRef}
            className="flex-1 grid grid-cols-7 relative border-l border-[#23242A]"
          >
            {/* Shared Hour Lines */}
            {HOURS_24.map((hour) => (
              <div
                key={`w-line-${hour}`}
                className="absolute left-0 right-0 border-t border-[#23242A]/45 pointer-events-none"
                style={{ top: `${hour * WEEK_HOUR_HEIGHT}px` }}
              />
            ))}

            {weekDays.map((dayStr, colIdx) => {
              const isColToday = dayStr === todayStr;
              const colBlocks = blocksByDay.get(dayStr) || [];
              const colLayout = computeOverlappingLayout(colBlocks);

              let ghostCreate: { startMin: number; durationMin: number } | null =
                null;
              if (
                activeGesture &&
                activeGesture.mode === "create" &&
                activeGesture.dateOnly === dayStr
              ) {
                const s = activeGesture.hasMoved
                  ? Math.min(activeGesture.anchorMin, activeGesture.currentMin)
                  : activeGesture.anchorMin;
                const e = activeGesture.hasMoved
                  ? Math.max(activeGesture.anchorMin, activeGesture.currentMin)
                  : activeGesture.anchorMin + 30;
                ghostCreate = {
                  startMin: clampMinutes(s, 0, 1425),
                  durationMin: Math.max(MIN_DURATION_MINUTES, e - s || 30),
                };
              } else if (activeDraft && activeDraft.dateOnly === dayStr) {
                ghostCreate = {
                  startMin: activeDraft.startMinute,
                  durationMin: activeDraft.durationMinutes,
                };
              }

              return (
                <div
                  key={dayStr}
                  data-calendar-day={dayStr}
                  data-hour-height={WEEK_HOUR_HEIGHT}
                  onPointerDown={(e) => handleColumnPointerDown(e, dayStr, colIdx)}
                  onPointerMove={handleColumnPointerMove}
                  onPointerUp={handleColumnPointerUp}
                  className={`relative border-r border-[#23242A]/50 last:border-r-0 cursor-crosshair touch-none select-none ${
                    isColToday ? "bg-[#D98B2B]/[0.03]" : ""
                  }`}
                >
                  {/* Today Live Playhead */}
                  {isColToday && (
                    <div
                      className="absolute left-0 right-0 z-30 pointer-events-none flex items-center"
                      style={{ top: `${liveNeedleTop}px` }}
                    >
                      <div className="w-2 h-2 rounded-full bg-[#D98B2B] -ml-1" />
                      <div className="flex-1 h-[1.5px] bg-[#D98B2B]" />
                    </div>
                  )}

                  {/* Drag-to-Create Ghost */}
                  {ghostCreate && (
                    <div
                      style={{
                        top: `${(ghostCreate.startMin / 60) * WEEK_HOUR_HEIGHT}px`,
                        height: `${Math.max(
                          20,
                          (ghostCreate.durationMin / 60) * WEEK_HOUR_HEIGHT - 2
                        )}px`,
                        left: "3px",
                        right: "3px",
                      }}
                      className="absolute z-30 pointer-events-none rounded-lg bg-[#D98B2B]/14 border border-[#D98B2B]/45 px-1.5 py-1 overflow-hidden"
                    >
                      <div className="text-[10px] font-semibold text-[#F5E6C8] truncate">
                        New event
                      </div>
                      <div className="text-[9px] font-mono text-[#E29D52] truncate">
                        {formatTimeRange(
                          ghostCreate.startMin,
                          ghostCreate.startMin + ghostCreate.durationMin
                        )}
                      </div>
                    </div>
                  )}

                  {/* Unscheduled Task Drop Preview */}
                  {dragTaskPreview && dragTaskPreview.dateOnly === dayStr && (
                    <div
                      style={{
                        top: `${(dragTaskPreview.startMinute / 60) * WEEK_HOUR_HEIGHT}px`,
                        height: `${Math.max(
                          20,
                          (dragTaskPreview.durationMinutes / 60) * WEEK_HOUR_HEIGHT - 2
                        )}px`,
                        left: "3px",
                        right: "3px",
                      }}
                      className="absolute z-30 pointer-events-none rounded-lg bg-[#6B8E7B]/20 border border-dashed border-[#6B8E7B] px-1.5 py-1"
                    >
                      <div className="text-[10px] font-semibold text-[#B8D8C6] truncate">
                        {formatCompactTime(dragTaskPreview.startMinute)}
                      </div>
                    </div>
                  )}

                  {/* Column Event Blocks */}
                  {colBlocks.map((block) => {
                    const startMin = block.planned?.startMinute ?? 540;
                    const durMin = block.planned?.durationMinutes ?? 60;
                    const topPx = (startMin / 60) * WEEK_HOUR_HEIGHT;
                    const heightPx = Math.max(
                      20,
                      (durMin / 60) * WEEK_HOUR_HEIGHT - 2
                    );

                    const linkedTaskId = getLinkedTaskId(block);
                    const isTask = isTaskBlock(block);
                    const isCompleted = block.status === "COMPLETED";
                    const isTransit =
                      block.kind === "TRANSITION_BUFFER" || Boolean(block.isNonProductiveBuffer);
                    const kindMeta = isTask ? KIND_DISPLAY_MAP.TASK : getKindDisplay(block.kind);
                    const layout = colLayout.get(block.blockId) || {
                      col: 0,
                      totalCols: 1,
                    };
                    const widthPct =
                      layout.totalCols > 1 ? 94 / layout.totalCols : 94;
                    const leftPct = layout.col * (100 / layout.totalCols) + 3;

                    const isMovingThis =
                      activeGesture &&
                      activeGesture.mode !== "create" &&
                      activeGesture.hasMoved &&
                      activeGesture.block.blockId === block.blockId;

                    return (
                      <div
                        key={block.blockId}
                        data-calendar-block
                        onPointerDown={(e) =>
                          handleBlockPointerDown(e, block, "move")
                        }
                        onPointerMove={handleBlockPointerMove}
                        onPointerUp={handleBlockPointerUp}
                        style={{
                          top: `${topPx}px`,
                          height: `${heightPx}px`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                        className={`group absolute rounded-lg border px-1.5 py-1 overflow-hidden select-none touch-none ${
                          isMovingThis
                            ? "z-40 shadow-2xl ring-1 ring-white/20 opacity-95 cursor-grabbing"
                            : "z-10 hover:z-20 cursor-grab shadow-sm"
                        } ${kindMeta.bg} ${kindMeta.border} ${kindMeta.hoverBorder} ${
                          isTransit ? "border-dashed opacity-75" : ""
                        } ${isCompleted ? "opacity-60" : ""}`}
                      >
                        {/* Top Resize Handle */}
                        <div
                          onPointerDown={(e) =>
                            handleBlockPointerDown(e, block, "resize-top")
                          }
                          onPointerMove={handleBlockPointerMove}
                          onPointerUp={handleBlockPointerUp}
                          className="absolute top-0 left-0 right-0 h-[5px] cursor-ns-resize z-20"
                        />

                        <div className="flex items-center gap-1.5 min-w-0">
                          {isTask && linkedTaskId ? (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleTaskComplete?.(linkedTaskId, isCompleted);
                              }}
                              className={`w-3 h-3 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                isCompleted
                                  ? "bg-emerald-500/25 border-emerald-400 text-emerald-300"
                                  : "border-stone-500 hover:border-emerald-400"
                              }`}
                              title={isCompleted ? "Mark pending" : "Complete task"}
                            >
                              {isCompleted && <Check className="w-2 h-2" />}
                            </button>
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${kindMeta.dot}`}
                            />
                          )}
                          <div
                            className={`text-[11px] font-semibold truncate leading-tight ${
                              isCompleted
                                ? "line-through text-stone-400"
                                : isTransit
                                ? "text-stone-300 font-medium"
                                : "text-[#F7F5F0]"
                            }`}
                          >
                            {block.title}
                          </div>
                        </div>
                        {heightPx >= 34 && (
                          <div className="text-[9px] font-mono text-stone-400 truncate mt-0.5">
                            {formatCompactTime(startMin)} ·{" "}
                            {formatDurationCompact(durMin)}
                          </div>
                        )}

                        {/* Bottom Resize Handle */}
                        <div
                          onPointerDown={(e) =>
                            handleBlockPointerDown(e, block, "resize-bottom")
                          }
                          onPointerMove={handleBlockPointerMove}
                          onPointerUp={handleBlockPointerUp}
                          className="absolute bottom-0 left-0 right-0 h-[5px] cursor-ns-resize z-20"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
