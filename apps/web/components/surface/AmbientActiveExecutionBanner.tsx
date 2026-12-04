"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Check, Clock, Pause, Play, Sparkles } from "lucide-react";
import { useInteractionSurface } from "@/hooks/useInteractionSurface";

export function AmbientActiveExecutionBanner() {
  const {
    projection,
    syncStatus,
    errorMessage,
    startExecution,
    completeTask,
    deferExecution,
    pauseExecution,
    resumeExecution,
  } = useInteractionSurface();

  const active = projection?.activeExecution;
  const isExecuting = Boolean(active && active.status === "ACTIVE" && projection?.interactionMode !== "SILENT");
  const isBusy = syncStatus === "SYNCING";

  // Local live tick to keep chronometer smooth every second only when execution is active
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isExecuting) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [isExecuting]);

  // Silence Invariant: When dormant or silent, display nothing
  if (!active || projection?.interactionMode === "SILENT") {
    return null;
  }

  const entityId = active.occurrenceId || active.taskId || "active_entity";

  // Calculate live elapsed seconds
  const startedAt = active.startedAtMs || Date.now();
  const liveElapsedSeconds =
    active.status === "PAUSED"
      ? Math.max(0, active.elapsedSeconds || 0)
      : Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const elapsedMins = Math.floor(liveElapsedSeconds / 60);
  const elapsedSecs = liveElapsedSeconds % 60;
  const timeFormatted = `${elapsedMins}:${elapsedSecs < 10 ? "0" : ""}${elapsedSecs}`;

  return (
    <div className="fixed bottom-5 right-5 z-50 animate-in fade-in slide-in-from-right-4 duration-300 pointer-events-auto">
      <div className="flex flex-col gap-1.5 px-4 py-3 rounded-2xl bg-[#17171A]/95 border border-[#2A2B33] shadow-2xl backdrop-blur-xl max-w-sm">
        <div className="flex items-center gap-3">
          {/* Status Indicator */}
          <div className="w-7 h-7 rounded-xl bg-[#1E1F24] border border-[#23242A] flex items-center justify-center shrink-0">
            {active.status === "PROPOSAL_PENDING" ? (
              <Sparkles size={14} className="text-[#ffb86c]" />
            ) : active.status === "PAUSED" ? (
              <Pause size={14} className="text-[#7AA2B8]" />
            ) : (
              <Clock size={14} className="text-[#6B8E7B] animate-pulse" />
            )}
          </div>

          {active.status === "PROPOSAL_PENDING" ? (
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-[#F7F5F0] tracking-wide">
                  Ready to start?
                </span>
                <span className="text-[11px] text-[#85827A] truncate max-w-[180px]">
                  {active.title} ({active.plannedDurationMinutes}m)
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => startExecution(entityId, active.plannedDurationMinutes)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#D98B2B] hover:bg-[#EAA13F] disabled:opacity-50 text-[#111113] transition-colors cursor-pointer"
                >
                  <Play size={11} className="fill-current" />
                  <span>Start</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => deferExecution(entityId, 15, "defer")}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#1E1F24] hover:bg-[#272830] border border-[#23242A] disabled:opacity-50 text-[#C5C2BA] transition-colors cursor-pointer"
                >
                  Later
                </button>
              </div>
            </div>
          ) : active.status === "PAUSED" ? (
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#F7F5F0] truncate max-w-[160px]">
                    {active.title}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1F24] border border-[#23242A] text-[#7AA2B8]">
                    Paused · {timeFormatted}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => resumeExecution(entityId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#D98B2B] hover:bg-[#EAA13F] disabled:opacity-50 text-[#111113] transition-colors cursor-pointer"
                >
                  <Play size={11} className="fill-current" />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => completeTask(entityId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#6B8E7B] hover:bg-[#7ba18d] disabled:opacity-50 text-[#111113] transition-colors cursor-pointer"
                >
                  <Check size={11} />
                  <span>Done</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#F7F5F0] truncate max-w-[160px]">
                    {active.title}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1F24] border border-[#23242A] text-[#ffb86c]">
                    {timeFormatted}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => completeTask(entityId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#D98B2B] hover:bg-[#EAA13F] disabled:opacity-50 text-[#111113] transition-colors cursor-pointer"
                >
                  <Check size={11} />
                  <span>Done</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => pauseExecution(entityId)}
                  className="px-2 py-1.5 rounded-lg text-xs font-medium bg-[#1E1F24] hover:bg-[#272830] border border-[#23242A] disabled:opacity-50 text-[#C5C2BA] transition-colors cursor-pointer"
                  title="Pause"
                >
                  <Pause size={12} />
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => deferExecution(entityId, 15, "extend")}
                  className="px-2 py-1.5 rounded-lg text-[11px] font-mono bg-[#1E1F24] hover:bg-[#272830] border border-[#23242A] disabled:opacity-50 text-[#C5C2BA] transition-colors cursor-pointer"
                >
                  +15m
                </button>
              </div>
            </div>
          )}
        </div>

        {errorMessage && (
          <div className="flex items-center gap-1.5 text-[11px] text-[#E85656] px-1">
            <AlertCircle size={12} className="shrink-0" />
            <span className="truncate">{errorMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}
