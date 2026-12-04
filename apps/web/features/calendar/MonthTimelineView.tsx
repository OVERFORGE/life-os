"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DayTimelineProjection,
  DraftCreateSelection,
  DragTaskPreview,
  formatCompactTime,
  getKindDisplay,
  getMonthGridDays,
  TimelineBlock,
} from "./calendarLabels";

interface MonthTimelineViewProps {
  selectedDate: string;
  todayStr: string;
  monthDaysData: DayTimelineProjection[];
  activeDraft: DraftCreateSelection | null;
  dragTaskPreview: DragTaskPreview | null;
  onDraftCreate: (draft: DraftCreateSelection) => void;
  onMoveBlockToDate: (block: TimelineBlock, newDateOnly: string) => void;
  onSelectBlock: (block: TimelineBlock) => void;
  onJumpToDay: (dateOnly: string) => void;
}

interface MonthDragState {
  pointerId: number;
  block: TimelineBlock;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  hoveredDate: string;
  hasMoved: boolean;
}

export function MonthTimelineView({
  selectedDate,
  todayStr,
  monthDaysData,
  activeDraft,
  dragTaskPreview,
  onDraftCreate,
  onMoveBlockToDate,
  onSelectBlock,
  onJumpToDay,
}: MonthTimelineViewProps) {
  const gridCells = useMemo(() => getMonthGridDays(selectedDate), [selectedDate]);
  const dragRef = useRef<MonthDragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const [, setRenderTick] = useState(0);

  const forceRender = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setRenderTick((t) => t + 1);
    });
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const findDateUnderPointer = (x: number, y: number): string | null => {
    const els = document.elementsFromPoint(x, y);
    for (const el of els) {
      const day = (el as HTMLElement).getAttribute?.("data-calendar-day");
      if (day) return day;
    }
    return null;
  };

  const handlePillPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    block: TimelineBlock
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    dragRef.current = {
      pointerId: e.pointerId,
      block,
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      hoveredDate: block.dateOnly,
      hasMoved: false,
    };
  };

  const handlePillPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.hasMoved && dist > 5) {
      d.hasMoved = true;
    }
    if (!d.hasMoved) return;

    d.clientX = e.clientX;
    d.clientY = e.clientY;
    const hitDate = findDateUnderPointer(e.clientX, e.clientY);
    if (hitDate) d.hoveredDate = hitDate;

    forceRender();
  };

  const handlePillPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    dragRef.current = null;
    setRenderTick((t) => t + 1);

    if (!d.hasMoved) {
      onSelectBlock(d.block);
      return;
    }

    if (d.hoveredDate && d.hoveredDate !== d.block.dateOnly) {
      onMoveBlockToDate(d.block, d.hoveredDate);
    }
  };

  const activeDrag = dragRef.current;

  return (
    <div className="bg-[#17171A]/80 border border-[#23242A] rounded-2xl p-4 sm:p-5 backdrop-blur-md shadow-xl relative">
      <div className="flex items-center justify-between pb-3 border-b border-[#23242A]/60 text-xs">
        <span className="text-stone-200 font-semibold">Monthly Grid</span>
        <span className="text-stone-500 text-[11px]">
          Click any day to add · Drag events across days
        </span>
      </div>

      {/* Day Names */}
      <div className="grid grid-cols-7 gap-2 mt-3 text-center text-[11px] font-medium text-stone-400 pb-2 border-b border-[#23242A]">
        <span>Mon</span>
        <span>Tue</span>
        <span>Wed</span>
        <span>Thu</span>
        <span>Fri</span>
        <span>Sat</span>
        <span>Sun</span>
      </div>

      {/* Month Day Cells */}
      <div className="grid grid-cols-7 gap-2 mt-2">
        {gridCells.map((cell) => {
          const isCellToday = cell.dateStr === todayStr;
          const dayData = monthDaysData.find((m) => m.dateOnly === cell.dateStr);
          const dayBlocks = dayData?.blocks || [];

          const isDragHovered =
            (activeDrag?.hasMoved && activeDrag.hoveredDate === cell.dateStr) ||
            dragTaskPreview?.dateOnly === cell.dateStr ||
            activeDraft?.dateOnly === cell.dateStr;

          return (
            <div
              key={cell.dateStr}
              data-calendar-day={cell.dateStr}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("[data-month-pill]")) return;
                if ((e.target as HTMLElement).closest("[data-day-jump]")) return;
                const rect = e.currentTarget.getBoundingClientRect();
                onDraftCreate({
                  dateOnly: cell.dateStr,
                  startMinute: 540,
                  durationMinutes: 60,
                  anchorRect: { x: rect.left + rect.width * 0.5, y: rect.top + 28 },
                });
              }}
              className={`min-h-[112px] rounded-xl p-2 border flex flex-col gap-1.5 cursor-pointer transition-colors select-none ${
                isDragHovered
                  ? "bg-[#D98B2B]/10 border-[#D98B2B]/70 ring-1 ring-[#D98B2B]/40"
                  : !cell.isCurrentMonth
                  ? "opacity-35 bg-[#121214] border-[#1C1D21] hover:opacity-60"
                  : isCellToday
                  ? "bg-[#1E1F24] border-[#D98B2B]/70"
                  : "bg-[#141518] border-[#23242A] hover:border-stone-600"
              }`}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  data-day-jump
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToDay(cell.dateStr);
                  }}
                  className={`text-xs font-bold px-1.5 py-0.5 rounded-md transition-colors ${
                    isCellToday
                      ? "bg-[#D98B2B] text-[#111113]"
                      : "text-stone-300 hover:bg-[#23242A]"
                  }`}
                  title="Open Day view"
                >
                  {cell.dayNumber}
                </button>
                {dayBlocks.length > 0 && (
                  <span className="text-[10px] font-mono text-stone-500">
                    {dayBlocks.length}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1 overflow-hidden">
                {dayBlocks.slice(0, 3).map((b) => {
                  const kindMeta = getKindDisplay(b.kind);
                  const startMin = b.planned?.startMinute ?? 540;
                  const isBeingDragged =
                    activeDrag?.hasMoved && activeDrag.block.blockId === b.blockId;

                  return (
                    <div
                      key={b.blockId}
                      data-month-pill
                      onPointerDown={(e) => handlePillPointerDown(e, b)}
                      onPointerMove={handlePillPointerMove}
                      onPointerUp={handlePillPointerUp}
                      className={`flex items-center gap-1.5 text-[10px] px-1.5 py-0.5 rounded-md bg-[#1D1E23] hover:bg-[#25262E] border border-white/[0.06] text-stone-200 cursor-grab touch-none ${
                        isBeingDragged ? "opacity-35" : ""
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${kindMeta.dot}`}
                      />
                      <span className="text-stone-400 font-mono shrink-0">
                        {formatCompactTime(startMin).replace(":00", "")}
                      </span>
                      <span className="font-medium truncate">{b.title}</span>
                    </div>
                  );
                })}
                {dayBlocks.length > 3 && (
                  <button
                    type="button"
                    data-day-jump
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToDay(cell.dateStr);
                    }}
                    className="text-[10px] text-stone-400 hover:text-stone-200 text-left px-1 font-mono"
                  >
                    +{dayBlocks.length - 3} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating GPU-accelerated Drag Preview Pill */}
      {activeDrag?.hasMoved && (
        <div
          style={{
            transform: `translate3d(${activeDrag.clientX + 12}px, ${
              activeDrag.clientY + 12
            }px, 0)`,
          }}
          className="fixed top-0 left-0 z-50 pointer-events-none px-2.5 py-1.5 rounded-lg bg-[#1E1F24] border border-[#D98B2B]/70 shadow-2xl text-xs font-semibold text-[#F7F5F0]"
        >
          {activeDrag.block.title}
        </div>
      )}
    </div>
  );
}
