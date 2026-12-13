"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, GripVertical } from "lucide-react";
import {
  clampMinutes,
  computeOverlappingLayout,
  ConflictPair,
  DAY_HOUR_HEIGHT,
  DraftCreateSelection,
  DragTaskPreview,
  formatDurationCompact,
  formatHourAxisLabel,
  formatTimeRange,
  getKindDisplay,
  getLinkedTaskId,
  HOURS_24,
  isTaskBlock,
  KIND_DISPLAY_MAP,
  MIN_DURATION_MINUTES,
  SNAP_MINUTES,
  snapMinutes,
  TimelineBlock,
  UnscheduledTask,
} from "./calendarLabels";

interface DayTimelineViewProps {
  selectedDate: string;
  isToday: boolean;
  nowTotalMinutes: number;
  liveTimeBadge: string;
  blocks: TimelineBlock[];
  conflicts: ConflictPair[];
  anytimeTasks?: UnscheduledTask[];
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
  onToggleTaskComplete?: (taskId: string, currentlyCompleted: boolean) => void;
  onStartTaskDrag?: (task: UnscheduledTask, e: React.PointerEvent) => void;
}

type GestureState =
  | {
      mode: "create";
      pointerId: number;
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
      origStartMin: number;
      origDurationMin: number;
      liveStartMin: number;
      liveDurationMin: number;
      hasMoved: boolean;
    };

export function DayTimelineView({
  selectedDate,
  isToday,
  nowTotalMinutes,
  liveTimeBadge,
  blocks,
  conflicts,
  anytimeTasks = [],
  activeDraft,
  dragTaskPreview,
  onDraftCreate,
  onMoveOrResizeBlock,
  onSelectBlock,
  onToggleTaskComplete,
  onStartTaskDrag,
}: DayTimelineViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<GestureState | null>(null);
  const rafRef = useRef<number | null>(null);
  const [anytimeExpanded, setAnytimeExpanded] = useState(true);

  const [renderTick, setRenderTick] = useState(0);
  const forceGestureRender = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setRenderTick((t) => t + 1);
    });
  };

  // Auto-scroll near current hour on mount
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const now = new Date();
    const target = Math.max(0, (now.getHours() - 1) * DAY_HOUR_HEIGHT);
    el.scrollTo({ top: target, behavior: "smooth" });
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const blockLayoutMap = useMemo(() => computeOverlappingLayout(blocks), [blocks]);

  const conflictBlockIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) {
      set.add(c.blockA.blockId);
      set.add(c.blockB.blockId);
    }
    return set;
  }, [conflicts]);

  const clientYToMinutes = (clientY: number): number => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return 540;
    const relY = clientY - rect.top;
    const rawMin = (relY / DAY_HOUR_HEIGHT) * 60;
    return clampMinutes(snapMinutes(rawMin, SNAP_MINUTES), 0, 1440);
  };

  // ─── Empty Grid Pointer Down -> Drag-to-Create ───
  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-calendar-block]")) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const anchorMin = clampMinutes(clientYToMinutes(e.clientY), 0, 1425);

    gestureRef.current = {
      mode: "create",
      pointerId: e.pointerId,
      startClientY: e.clientY,
      anchorMin,
      currentMin: anchorMin + 30,
      hasMoved: false,
    };
    setRenderTick((t) => t + 1);
  };

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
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

  const handleGridPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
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

    const gridRect = gridRef.current?.getBoundingClientRect();
    const anchorX = gridRect ? gridRect.left + gridRect.width * 0.45 : e.clientX;
    const anchorY = gridRect
      ? gridRect.top + (startMin / 60) * DAY_HOUR_HEIGHT
      : e.clientY;

    onDraftCreate({
      dateOnly: selectedDate,
      startMinute: clampMinutes(startMin, 0, 1425),
      durationMinutes: durationMin,
      anchorRect: { x: anchorX, y: anchorY },
    });
  };

  // ─── Existing Block Pointer Handlers (Move & Resize) ───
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
      origStartMin,
      origDurationMin,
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
    if (!g.hasMoved) return;

    const deltaMins = snapMinutes((deltaPx / DAY_HOUR_HEIGHT) * 60, SNAP_MINUTES);
    const origEnd = g.origStartMin + g.origDurationMin;

    if (g.mode === "move") {
      const nextStart = clampMinutes(
        g.origStartMin + deltaMins,
        0,
        1440 - g.origDurationMin
      );
      g.liveStartMin = nextStart;
      g.liveDurationMin = g.origDurationMin;
    } else if (g.mode === "resize-bottom") {
      const nextEnd = clampMinutes(
        origEnd + deltaMins,
        g.origStartMin + MIN_DURATION_MINUTES,
        1440
      );
      g.liveStartMin = g.origStartMin;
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
      g.liveStartMin !== g.origStartMin ||
      g.liveDurationMin !== g.origDurationMin
    ) {
      onMoveOrResizeBlock(
        g.block,
        g.block.dateOnly,
        g.liveStartMin,
        g.liveDurationMin
      );
    }
  };

  // Compute live ghost create rect (either active drag or open popover draft)
  const activeGesture = gestureRef.current;
  void renderTick;

  let ghostCreate: { startMin: number; durationMin: number } | null = null;
  if (activeGesture && activeGesture.mode === "create") {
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
  } else if (activeDraft && activeDraft.dateOnly === selectedDate) {
    ghostCreate = {
      startMin: activeDraft.startMinute,
      durationMin: activeDraft.durationMinutes,
    };
  }

  const liveNeedleTop = (nowTotalMinutes / 60) * DAY_HOUR_HEIGHT;

  return (
    <div className="bg-[#17171A]/80 border border-[#23242A] rounded-2xl p-4 sm:p-5 backdrop-blur-md relative overflow-hidden shadow-xl flex flex-col">
      {/* Subtle Substrip */}
      <div className="flex items-center justify-between pb-3.5 border-b border-[#23242A]/60 text-xs">
        <div className="flex items-center gap-3">
          <span className="text-stone-200 font-semibold">Day Schedule</span>
          <span className="text-stone-500 text-[11px]">
            Drag anywhere to create · Drag edges to resize
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-3 text-[11px] text-stone-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            Task
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            Focus
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#D98B2B]" />
            Event
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#6B8E7B]" />
            Routine
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-stone-500" />
            Transit
          </span>
        </div>
      </div>

      {/* Collapsible Anytime Tasks Strip (untimed tasks due on selectedDate) */}
      {anytimeTasks.length > 0 && (
        <div className="mt-3 rounded-xl bg-[#111113]/75 border border-[#23242A] px-3 py-2">
          <button
            type="button"
            onClick={() => setAnytimeExpanded((prev) => !prev)}
            className="flex items-center justify-between w-full text-left cursor-pointer"
          >
            <div className="flex items-center gap-2">
              {anytimeExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-stone-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-stone-400" />
              )}
              <span className="text-[11px] font-semibold text-stone-300">
                Anytime today
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1F24] text-stone-400">
                {anytimeTasks.length}
              </span>
            </div>
            <span className="text-[10px] text-stone-500">
              Check off or drag onto an hour slot
            </span>
          </button>

          {anytimeExpanded && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {anytimeTasks.map((task) => {
                const done = task.status === "completed";
                return (
                  <div
                    key={task.id}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement).closest("button")) return;
                      onStartTaskDrag?.(task, e);
                    }}
                    className={`group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors select-none ${
                      onStartTaskDrag ? "cursor-grab active:cursor-grabbing" : ""
                    } ${
                      done
                        ? "bg-[#17171A]/60 border-[#23242A] text-stone-500"
                        : "bg-[#191B1F] border-[#2D313A] hover:border-[#D98B2B]/50 text-[#F7F5F0]"
                    }`}
                  >
                    {onStartTaskDrag && (
                      <GripVertical className="w-3 h-3 text-stone-600 group-hover:text-stone-400 shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleTaskComplete?.(task.id, done)}
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        done
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                          : "border-stone-500 hover:border-emerald-400"
                      }`}
                      title={done ? "Mark pending" : "Complete task"}
                    >
                      {done && <Check className="w-2.5 h-2.5" />}
                    </button>
                    <span className={done ? "line-through" : ""}>{task.title}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 24-Hour Scrollable Grid */}
      <div
        ref={scrollRef}
        className="relative mt-3 overflow-y-auto pr-1.5 scrollbar-thin scrollbar-thumb-[#23242A]"
        style={{ height: "720px" }}
      >
        <div
          className="relative flex"
          style={{
            height: `${24 * DAY_HOUR_HEIGHT}px`,
            minHeight: `${24 * DAY_HOUR_HEIGHT}px`,
          }}
        >
          {/* Left Time Axis */}
          <div className="w-14 sm:w-16 flex-shrink-0 select-none">
            {HOURS_24.map((hour) => (
              <div
                key={hour}
                className="text-[11px] font-mono text-stone-500 flex items-start justify-end pr-3"
                style={{ height: `${DAY_HOUR_HEIGHT}px` }}
              >
                {hour > 0 && (
                  <span className="-mt-2">{formatHourAxisLabel(hour)}</span>
                )}
              </div>
            ))}
          </div>

          {/* Interactive Timeline Canvas */}
          <div
            ref={gridRef}
            data-calendar-day={selectedDate}
            data-hour-height={DAY_HOUR_HEIGHT}
            onPointerDown={handleGridPointerDown}
            onPointerMove={handleGridPointerMove}
            onPointerUp={handleGridPointerUp}
            className="flex-1 relative border-l border-[#23242A] cursor-crosshair touch-none select-none"
          >
            {/* Hour & Half-Hour Lines */}
            {HOURS_24.map((hour) => (
              <React.Fragment key={`grid-${hour}`}>
                <div
                  className="absolute left-0 right-0 border-t border-[#23242A]/55 pointer-events-none"
                  style={{ top: `${hour * DAY_HOUR_HEIGHT}px` }}
                />
                <div
                  className="absolute left-0 right-0 border-t border-dashed border-[#23242A]/20 pointer-events-none"
                  style={{
                    top: `${hour * DAY_HOUR_HEIGHT + DAY_HOUR_HEIGHT / 2}px`,
                  }}
                />
              </React.Fragment>
            ))}

            {/* Live Playhead */}
            {isToday && (
              <div
                className="absolute left-0 right-0 z-30 pointer-events-none flex items-center"
                style={{ top: `${liveNeedleTop}px` }}
              >
                <div className="w-2 h-2 rounded-full bg-[#D98B2B] -ml-[4px]" />
                <div className="flex-1 h-[1.5px] bg-gradient-to-r from-[#D98B2B] via-[#D98B2B]/70 to-transparent" />
                <span className="bg-[#D98B2B] text-[#111113] text-[9px] font-bold tracking-wider px-1.5 py-0.5 rounded mr-2">
                  {liveTimeBadge}
                </span>
              </div>
            )}

            {/* Drag-to-Create Ghost Block */}
            {ghostCreate && (
              <div
                style={{
                  top: `${(ghostCreate.startMin / 60) * DAY_HOUR_HEIGHT}px`,
                  height: `${Math.max(22, (ghostCreate.durationMin / 60) * DAY_HOUR_HEIGHT - 2)}px`,
                  left: "1%",
                  width: "98%",
                }}
                className="absolute z-30 pointer-events-none rounded-xl bg-[#D98B2B]/12 border border-[#D98B2B]/45 px-3 py-1.5 flex flex-col justify-center shadow-lg"
              >
                <div className="text-xs font-semibold text-[#F5E6C8] truncate">
                  New event
                </div>
                <div className="text-[11px] font-mono text-[#E29D52]">
                  {formatTimeRange(
                    ghostCreate.startMin,
                    ghostCreate.startMin + ghostCreate.durationMin
                  )}{" "}
                  · {formatDurationCompact(ghostCreate.durationMin)}
                </div>
              </div>
            )}

            {/* Unscheduled Task Drag Drop Preview */}
            {dragTaskPreview && dragTaskPreview.dateOnly === selectedDate && (
              <div
                style={{
                  top: `${(dragTaskPreview.startMinute / 60) * DAY_HOUR_HEIGHT}px`,
                  height: `${Math.max(24, (dragTaskPreview.durationMinutes / 60) * DAY_HOUR_HEIGHT - 2)}px`,
                  left: "1%",
                  width: "98%",
                }}
                className="absolute z-30 pointer-events-none rounded-xl bg-[#6B8E7B]/20 border border-dashed border-[#6B8E7B] px-3 py-1.5 flex items-center justify-between"
              >
                <span className="text-xs font-semibold text-[#B8D8C6]">
                  Drop to schedule
                </span>
                <span className="text-[11px] font-mono text-[#B8D8C6]">
                  {formatTimeRange(
                    dragTaskPreview.startMinute,
                    dragTaskPreview.startMinute + dragTaskPreview.durationMinutes
                  )}
                </span>
              </div>
            )}

            {/* Scheduled Event Blocks */}
            {blocks.map((block) => {
              const origStart = block.planned?.startMinute ?? 540;
              const origDur = block.planned?.durationMinutes ?? 60;

              const isGestureTarget =
                activeGesture &&
                activeGesture.mode !== "create" &&
                activeGesture.block.blockId === block.blockId &&
                activeGesture.hasMoved;

              const startMin = isGestureTarget
                ? activeGesture.liveStartMin
                : origStart;
              const durMin = isGestureTarget
                ? activeGesture.liveDurationMin
                : origDur;
              const endMin = startMin + durMin;

              const topPx = (startMin / 60) * DAY_HOUR_HEIGHT;
              const heightPx = Math.max(
                22,
                (durMin / 60) * DAY_HOUR_HEIGHT - 2
              );
              const isCompact = heightPx < 40;
              const isTiny = heightPx < 28;

              const linkedTaskId = getLinkedTaskId(block);
              const isTask = isTaskBlock(block);
              const isCompleted = block.status === "COMPLETED";
              const isTransit =
                block.kind === "TRANSITION_BUFFER" || Boolean(block.isNonProductiveBuffer);
              const kindMeta = isTask ? KIND_DISPLAY_MAP.TASK : getKindDisplay(block.kind);
              const isConflict = conflictBlockIds.has(block.blockId);
              const layout = blockLayoutMap.get(block.blockId) || {
                col: 0,
                totalCols: 1,
              };
              const widthPct =
                layout.totalCols > 1 ? 97 / layout.totalCols : 98;
              const leftPct = layout.col * (100 / layout.totalCols) + 1;

              return (
                <React.Fragment key={block.blockId}>
                  {/* Faint ghost at original slot while dragging */}
                  {isGestureTarget && (
                    <div
                      style={{
                        top: `${(origStart / 60) * DAY_HOUR_HEIGHT}px`,
                        height: `${Math.max(22, (origDur / 60) * DAY_HOUR_HEIGHT - 2)}px`,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                      className="absolute z-10 pointer-events-none rounded-xl border border-dashed border-stone-600/60 bg-stone-800/20"
                    />
                  )}

                  <div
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
                    className={`group absolute rounded-xl border overflow-hidden select-none touch-none ${
                      isGestureTarget
                        ? "z-40 shadow-2xl ring-1 ring-white/20 opacity-95 cursor-grabbing"
                        : "z-10 hover:z-20 cursor-grab transition-[box-shadow,border-color] duration-150 shadow-sm"
                    } ${
                      isConflict
                        ? "bg-[#251F18]/95 border-amber-500/35"
                        : `${kindMeta.bg} ${kindMeta.border} ${kindMeta.hoverBorder}`
                    } ${isTransit ? "border-dashed opacity-75" : ""} ${
                      isCompleted ? "opacity-60" : ""
                    }`}
                  >
                    {/* Top Resize Handle */}
                    <div
                      onPointerDown={(e) =>
                        handleBlockPointerDown(e, block, "resize-top")
                      }
                      onPointerMove={handleBlockPointerMove}
                      onPointerUp={handleBlockPointerUp}
                      className="absolute top-0 left-0 right-0 h-[7px] cursor-ns-resize z-20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <span className="w-8 h-[2px] rounded-full bg-stone-400/70" />
                    </div>

                    {/* Card Content */}
                    <div
                      className={`h-full px-3 ${
                        isTiny
                          ? "py-0.5 flex items-center justify-between gap-2"
                          : isCompact
                          ? "py-1 flex items-center justify-between gap-2"
                          : "py-2 flex flex-col justify-between"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {isTask && linkedTaskId ? (
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleTaskComplete?.(linkedTaskId, isCompleted);
                                }}
                                className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                  isCompleted
                                    ? "bg-emerald-500/25 border-emerald-400 text-emerald-300"
                                    : "border-stone-500 hover:border-emerald-400"
                                }`}
                                title={isCompleted ? "Mark pending" : "Complete task"}
                              >
                                {isCompleted && <Check className="w-2.5 h-2.5" />}
                              </button>
                            ) : (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isConflict ? "bg-amber-400" : kindMeta.dot
                                }`}
                              />
                            )}
                            <h3
                              className={`text-xs font-semibold truncate ${
                                isCompleted
                                  ? "line-through text-stone-400"
                                  : isTransit
                                  ? "text-stone-300 font-medium"
                                  : "text-[#F7F5F0]"
                              }`}
                            >
                              {block.title}
                            </h3>
                          </div>
                          {!isCompact && (
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md shrink-0 ${
                                isConflict
                                  ? "bg-amber-500/15 text-amber-300"
                                  : kindMeta.pillBg
                              }`}
                            >
                              {isConflict ? "Overlap" : kindMeta.label}
                            </span>
                          )}
                        </div>

                        {!isTiny && (
                          <p className="text-[11px] font-mono text-stone-400 truncate mt-0.5">
                            {formatTimeRange(startMin, endMin)}
                            {!isCompact && ` · ${formatDurationCompact(durMin)}`}
                          </p>
                        )}
                      </div>

                      {isCompact && (
                        <span className="text-[10px] font-mono text-stone-400 shrink-0">
                          {formatTimeRange(startMin, endMin)}
                        </span>
                      )}
                    </div>

                    {/* Bottom Resize Handle */}
                    <div
                      onPointerDown={(e) =>
                        handleBlockPointerDown(e, block, "resize-bottom")
                      }
                      onPointerMove={handleBlockPointerMove}
                      onPointerUp={handleBlockPointerUp}
                      className="absolute bottom-0 left-0 right-0 h-[7px] cursor-ns-resize z-20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <span className="w-8 h-[2px] rounded-full bg-stone-400/70" />
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
