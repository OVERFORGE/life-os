"use client";

import React from "react";
import { Cpu, Terminal, ShieldCheck, Hash } from "lucide-react";
import { SimulationRunDTO, RuntimeStatus } from "../../types";

interface RuntimeHeaderProps {
  activeRun: SimulationRunDTO | null;
}

const STATUS_STYLE: Record<RuntimeStatus, { bg: string; text: string; border: string; label: string }> = {
  CREATED: { bg: "bg-[#1E1E22]", text: "text-[#A1A1AA]", border: "border-[#27272A]", label: "CREATED" },
  INITIALIZING: { bg: "bg-blue-950/40", text: "text-blue-400", border: "border-blue-800/40", label: "INITIALIZING" },
  RUNNING: { bg: "bg-emerald-950/40", text: "text-emerald-400", border: "border-emerald-800/40", label: "RUNNING" },
  PAUSED: { bg: "bg-amber-950/40", text: "text-amber-400", border: "border-amber-800/40", label: "PAUSED" },
  COMPLETED: { bg: "bg-indigo-950/40", text: "text-indigo-400", border: "border-indigo-800/40", label: "COMPLETED" },
  FAILED: { bg: "bg-red-950/40", text: "text-red-400", border: "border-red-800/40", label: "FAILED" },
  CANCELLED: { bg: "bg-zinc-900", text: "text-zinc-500", border: "border-zinc-800", label: "CANCELLED" },
};

export function RuntimeHeader({ activeRun }: RuntimeHeaderProps) {
  const statusInfo = activeRun ? STATUS_STYLE[activeRun.status] : STATUS_STYLE.CREATED;
  const durationDays = activeRun?.durationDays ?? activeRun?.configuration?.totalDays ?? 0;
  const currentDay = activeRun?.currentDay ?? 0;

  return (
    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b border-[#27272A]">
      <div>
        <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
          <span className="p-1.5 rounded-md bg-[#1E1E22] border border-[#27272A] text-[#E8414A]">
            <Cpu className="w-4 h-4" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-white font-mono">
            Longitudinal Simulation Lab
          </h1>
          {activeRun && (
            <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold uppercase rounded border ${statusInfo.bg} ${statusInfo.text} ${statusInfo.border}`}>
              {statusInfo.label}
            </span>
          )}
          {activeRun?.mode && (
            <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-[#18181B] border border-[#27272A] text-[#A1A1AA]">
              {activeRun.mode}
            </span>
          )}
        </div>
        <p className="text-sm text-[#A1A1AA] max-w-2xl font-sans">
          Canonical Kernel V1.1 multi-day simulation runner with isolated full-pipeline Outbox execution, deterministic replay verification, and cross-mode parity inspection.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0 mt-1">
        {activeRun && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs bg-[#18181B] px-3 py-1.5 rounded-md border border-[#27272A]">
            <Terminal className="w-3.5 h-3.5 text-[#E8414A]" />
            <span className="text-[#E8414A] font-bold">{activeRun.runUid}</span>
            <span className="text-[#52525B]">|</span>
            <span className="text-white">Day {currentDay}/{durationDays}</span>
            <span className="text-[#52525B]">|</span>
            <span className="text-[#A1A1AA]">seed:{activeRun.seed}</span>
            {activeRun.runHash && (
              <>
                <span className="text-[#52525B]">|</span>
                <span className="inline-flex items-center gap-1 text-emerald-400" title={activeRun.runHash}>
                  <Hash className="w-3 h-3" />
                  {activeRun.runHash.slice(0, 12)}
                </span>
              </>
            )}
          </div>
        )}
        <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#1E1E22] border border-[#27272A] text-[11px] font-mono text-[#A1A1AA]">
          <ShieldCheck className="w-3 h-3 text-[#E8414A]" />
          <span>{activeRun?.kernelVersion ?? "v1.1.0-canonical"}</span>
        </div>
      </div>
    </div>
  );
}
