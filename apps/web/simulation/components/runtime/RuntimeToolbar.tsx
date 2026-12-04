"use client";

import React from "react";
import { Play, Pause, StepForward, RotateCcw, Plus, Trash2, XCircle } from "lucide-react";
import { SimulationRunDTO } from "../../types";

interface RuntimeToolbarProps {
  activeRun: SimulationRunDTO | null;
  isExecuting: boolean;
  onStartClick: () => void;
  onStartOrContinue: () => void;
  onStepDay: () => void;
  onPause: () => void;
  onCancel: () => void;
  onReset: () => void;
  onDelete: () => void;
}

export function RuntimeToolbar({
  activeRun,
  isExecuting,
  onStartClick,
  onStartOrContinue,
  onStepDay,
  onPause,
  onCancel,
  onReset,
  onDelete,
}: RuntimeToolbarProps) {
  const status = activeRun?.status ?? "CREATED";
  const currentDay = activeRun?.currentDay ?? 0;
  const durationDays = activeRun?.durationDays ?? activeRun?.configuration?.totalDays ?? 0;

  const canRun = Boolean(
    activeRun &&
      (status === "CREATED" || status === "PAUSED" || status === "RUNNING") &&
      currentDay < durationDays
  );
  const canPause = Boolean(activeRun && isExecuting && status === "RUNNING");
  const canCancel = Boolean(activeRun && (status === "RUNNING" || status === "PAUSED"));
  const canReset = Boolean(activeRun && currentDay > 0);

  return (
    <div className="flex flex-wrap items-center gap-2.5 py-3 border-b border-[#27272A] font-mono text-xs">
      <button
        type="button"
        onClick={onStartClick}
        disabled={isExecuting}
        className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-[#E8414A] hover:bg-[#D62C35] text-white font-medium transition-colors disabled:opacity-50"
      >
        <Plus className="w-3.5 h-3.5" />
        New Simulation Run
      </button>

      <div className="h-4 w-px bg-[#27272A] mx-1" />

      <button
        type="button"
        onClick={onStartOrContinue}
        disabled={!canRun || isExecuting}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-800/40 transition-colors disabled:opacity-40"
      >
        <Play className="w-3.5 h-3.5" />
        {status === "PAUSED" ? "Resume Run" : "Run to End"}
      </button>

      <button
        type="button"
        onClick={onStepDay}
        disabled={!canRun || isExecuting}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white border border-[#27272A] transition-colors disabled:opacity-40"
      >
        <StepForward className="w-3.5 h-3.5 text-[#E8414A]" />
        Step +1 Day
      </button>

      {canPause && (
        <button
          type="button"
          onClick={onPause}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#18181B] hover:bg-[#27272A] text-amber-400 border border-amber-900/40 transition-colors"
        >
          <Pause className="w-3.5 h-3.5" />
          Pause
        </button>
      )}

      {canCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#18181B] hover:bg-[#27272A] text-zinc-400 border border-[#27272A] transition-colors"
        >
          <XCircle className="w-3.5 h-3.5" />
          Cancel
        </button>
      )}

      <div className="h-4 w-px bg-[#27272A] mx-1" />

      <button
        type="button"
        onClick={onReset}
        disabled={!canReset || isExecuting}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#18181B] hover:bg-[#27272A] text-[#A1A1AA] hover:text-white border border-[#27272A] transition-colors disabled:opacity-40"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        Reset Run
      </button>

      <button
        type="button"
        onClick={onDelete}
        disabled={!activeRun || isExecuting}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#18181B] hover:bg-red-950/50 text-red-400 border border-red-900/40 transition-colors disabled:opacity-40"
      >
        <Trash2 className="w-3.5 h-3.5" />
        Delete Run
      </button>
    </div>
  );
}
