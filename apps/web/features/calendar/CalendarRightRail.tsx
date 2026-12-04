"use client";

import React from "react";
import { Check, GripVertical, Plus } from "lucide-react";
import {
  ConflictPair,
  formatCompactTime,
  TimelineBlock,
  UnscheduledTask,
} from "./calendarLabels";

interface CalendarRightRailProps {
  isOpen: boolean;
  unscheduledTasks: UnscheduledTask[];
  conflicts: ConflictPair[];
  scheduledHours: string;
  focusHours: string;
  openHours: string;
  submitting: boolean;
  onScheduleTask: (task: UnscheduledTask) => void;
  onStartTaskDrag: (task: UnscheduledTask, e: React.PointerEvent) => void;
  onShiftConflict: (conflict: ConflictPair) => void;
  onRemoveBlock: (block: TimelineBlock) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

function getPriorityDot(priority: string): string {
  const p = (priority || "").toLowerCase();
  if (p === "high" || p === "urgent") return "bg-[#D98B2B]";
  if (p === "medium") return "bg-stone-400";
  return "bg-stone-600";
}

export function CalendarRightRail({
  isOpen,
  unscheduledTasks,
  conflicts,
  scheduledHours,
  focusHours,
  openHours,
  submitting,
  onScheduleTask,
  onStartTaskDrag,
  onShiftConflict,
  onRemoveBlock,
  onMouseEnter,
  onMouseLeave,
}: CalendarRightRailProps) {
  const activeConflict = conflicts[0] || null;

  return (
    <aside
      aria-hidden={!isOpen}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`shrink-0 transition-[width,opacity,margin] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden ${
        isOpen ? "w-full lg:w-[308px] opacity-100" : "w-0 opacity-0 pointer-events-none"
      }`}
    >
      <div className="w-full lg:w-[308px] flex flex-col gap-4">
        {/* 1. Unscheduled Tasks */}
        <section className="bg-[#17171A]/85 border border-[#23242A] rounded-2xl p-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#23242A]/70">
            <h2 className="text-xs font-semibold text-stone-200 tracking-tight">
              Unscheduled
            </h2>
            <span className="text-[11px] font-mono text-stone-400 bg-[#1E1F24] px-2 py-0.5 rounded-md">
              {unscheduledTasks.length}
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-1.5 max-h-[280px] overflow-y-auto pr-0.5">
            {unscheduledTasks.length > 0 ? (
              unscheduledTasks.map((task) => (
                <div
                  key={task.id}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest("button")) return;
                    onStartTaskDrag(task, e);
                  }}
                  className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#1C1D22]/80 hover:bg-[#22232A] border border-transparent hover:border-[#2E3039] transition-colors cursor-grab active:cursor-grabbing select-none"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <GripVertical className="w-3.5 h-3.5 text-stone-600 group-hover:text-stone-400 shrink-0" />
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${getPriorityDot(task.priority)}`}
                    />
                    <span className="text-xs font-medium text-stone-200 truncate">
                      {task.title}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onScheduleTask(task)}
                    disabled={submitting}
                    title="Add to selected day"
                    className="opacity-70 group-hover:opacity-100 p-1 rounded-lg text-stone-400 hover:text-[#141517] hover:bg-[#E29D52] transition-colors shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            ) : (
              <p className="text-xs text-stone-500 py-4 text-center">
                All tasks scheduled
              </p>
            )}
          </div>
        </section>

        {/* 2. Overlaps */}
        <section className="bg-[#17171A]/85 border border-[#23242A] rounded-2xl p-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#23242A]/70">
            <h2 className="text-xs font-semibold text-stone-200 tracking-tight">
              Overlaps
            </h2>
            {conflicts.length > 0 && (
              <span className="text-[11px] font-mono text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-md">
                {conflicts.length}
              </span>
            )}
          </div>

          <div className="mt-3">
            {activeConflict ? (
              <div className="flex flex-col gap-3">
                <p className="text-xs text-stone-300 leading-relaxed">
                  <span className="font-semibold text-[#F7F5F0]">
                    {activeConflict.blockA.title}
                  </span>{" "}
                  and{" "}
                  <span className="font-semibold text-[#F7F5F0]">
                    {activeConflict.blockB.title}
                  </span>{" "}
                  overlap at{" "}
                  <span className="text-amber-300 font-medium">
                    {formatCompactTime(activeConflict.overlapStart)}
                  </span>
                  .
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onShiftConflict(activeConflict)}
                    disabled={submitting}
                    className="px-3 py-1.5 bg-[#E29D52] hover:bg-[#F0AF62] text-[#141517] rounded-lg text-xs font-semibold transition-colors"
                  >
                    Move after
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveBlock(activeConflict.blockB)}
                    disabled={submitting}
                    className="px-3 py-1.5 bg-[#1E1F24] hover:bg-red-950/50 border border-[#2A2B33] hover:border-red-700/50 text-stone-300 hover:text-red-200 rounded-lg text-xs font-medium transition-colors"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 py-2 text-xs text-stone-400">
                <Check className="w-3.5 h-3.5 text-[#6B8E7B] shrink-0" />
                <span>No overlapping events</span>
              </div>
            )}
          </div>

          {/* Clean Day Summary */}
          <div className="mt-3 pt-3 border-t border-[#23242A]/70 flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Scheduled</span>
              <span className="text-stone-200 font-mono font-medium">
                {scheduledHours}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Focus</span>
              <span className="text-stone-200 font-mono font-medium">
                {focusHours}
              </span>
            </div>
            <div
              className="flex items-center justify-between"
              title="Unscheduled breathing room remaining in a 16-hour waking day"
            >
              <span className="text-stone-400">Open time</span>
              <span className="text-[#6B8E7B] font-mono font-medium">
                {openHours}
              </span>
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
