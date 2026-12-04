"use client";

import React, { useState, useEffect } from "react";
import { X, Loader2, Cpu } from "lucide-react";
import { StartSimulationPayload } from "../../types";

interface PersonaOption {
  id: string;
  personaUid: string;
  name: string;
  personaCode: string;
  archetype: string;
}

interface StartSimulationModalProps {
  isOpen: boolean;
  isExecuting: boolean;
  onClose: () => void;
  onStart: (payload: StartSimulationPayload) => void;
}

const DURATION_PRESETS = [1, 3, 7, 15, 20, 30, 40];

const DISRUPTION_PRESETS: Record<string, { label: string; value: unknown }> = {
  none: { label: "None (Natural Persona Rhythm)", value: null },
  sprint_recovery: {
    label: "Sprint Deficit (Days 5-9) + Recovery (Days 10-15)",
    value: {
      stochasticEventProbability: 0,
      windows: [
        {
          code: "SPRINT_SLEEP_DEFICIT",
          startDay: 5,
          endDay: 9,
          sleepDeltaHours: -2.2,
          sleepQualityDelta: -1.4,
          strainDelta01: 0.25,
          workloadMultiplier: 1.45,
        },
        {
          code: "RECOVERY_PHASE",
          startDay: 10,
          endDay: 15,
          sleepDeltaHours: 0.8,
          sleepQualityDelta: 0.7,
          strainDelta01: -0.15,
          workloadMultiplier: 0.75,
        },
      ],
    },
  },
  burnout_30d: {
    label: "30d Burnout Arc (Days 8-15 Deficit + Days 16-30 Recovery)",
    value: {
      stochasticEventProbability: 0,
      windows: [
        {
          code: "SPRINT_SLEEP_DEFICIT",
          startDay: 8,
          endDay: 15,
          sleepDeltaHours: -2.4,
          sleepQualityDelta: -1.5,
          strainDelta01: 0.28,
          workloadMultiplier: 1.5,
        },
        {
          code: "RECOVERY_PHASE",
          startDay: 16,
          endDay: 30,
          sleepDeltaHours: 0.9,
          sleepQualityDelta: 0.8,
          strainDelta01: -0.18,
          workloadMultiplier: 0.75,
        },
      ],
    },
  },
};

export function StartSimulationModal({
  isOpen,
  isExecuting,
  onClose,
  onStart,
}: StartSimulationModalProps) {
  const [personas, setPersonas] = useState<PersonaOption[]>([]);
  const [isLoadingPersonas, setIsLoadingPersonas] = useState(false);
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>("");
  const [mode, setMode] = useState<"full_pipeline" | "fast_in_memory">("full_pipeline");
  const [durationDays, setDurationDays] = useState<number>(15);
  const [seed, setSeed] = useState<number>(1337);
  const [startDate, setStartDate] = useState<string>("2026-02-02");
  const [timezone, setTimezone] = useState<string>("UTC");
  const [disruptionKey, setDisruptionKey] = useState<string>("none");

  useEffect(() => {
    if (!isOpen) return;
    setIsLoadingPersonas(true);
    fetch("/api/admin/personas?status=active")
      .then((r) => r.json())
      .then((data) => {
        const list: PersonaOption[] = (data.personas ?? data.data ?? []).map((p: any) => ({
          id: p._id ?? p.id,
          personaUid: p.personaUid,
          name: p.name,
          personaCode: p.code ?? p.personaCode ?? p.personaUid,
          archetype: p.archetype ?? p.metadata?.archetype ?? "CUSTOM",
        }));
        setPersonas(list);
        if (list.length > 0) setSelectedPersonaId(list[0].id);
      })
      .catch(() => setPersonas([]))
      .finally(() => setIsLoadingPersonas(false));
  }, [isOpen]);

  const handleStart = () => {
    if (!selectedPersonaId) return;
    onStart({
      personaId: selectedPersonaId,
      mode,
      durationDays,
      seed: Number.isFinite(seed) ? seed : 1337,
      startDate,
      timezone,
      disruptionProfile: DISRUPTION_PRESETS[disruptionKey]?.value ?? null,
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg bg-[#0F0F10] border border-[#27272A] rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#27272A]">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#E8414A]" />
            <h2 className="text-sm font-semibold font-mono text-white">New Longitudinal Simulation Run</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded text-[#52525B] hover:text-white hover:bg-[#27272A] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Persona Selection */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
              Select Persona
            </label>
            {isLoadingPersonas ? (
              <div className="flex items-center gap-2 h-10 text-[#71717A]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="text-xs font-mono">Loading personas...</span>
              </div>
            ) : personas.length === 0 ? (
              <div className="text-xs font-mono text-[#71717A] py-2">
                No active personas found. Create one in Personas first.
              </div>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {personas.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPersonaId(p.id)}
                    className={`w-full text-left flex items-center gap-3 px-3 py-2 rounded-lg border transition-all ${
                      selectedPersonaId === p.id
                        ? "border-[#E8414A] bg-[#E8414A]/10"
                        : "border-[#27272A] bg-[#18181B] hover:border-[#3F3F46]"
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold font-sans text-white truncate">{p.name}</div>
                      <div className="text-[10px] font-mono text-[#71717A] mt-0.5">
                        {p.personaCode} · {p.personaUid}
                      </div>
                    </div>
                    <span className="shrink-0 px-1.5 py-0.5 text-[9px] font-mono uppercase rounded bg-[#27272A] text-[#A1A1AA]">
                      {p.archetype}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Execution Mode */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
              Execution Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode("full_pipeline")}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  mode === "full_pipeline"
                    ? "border-[#E8414A] bg-[#E8414A]/10"
                    : "border-[#27272A] bg-[#18181B] hover:border-[#3F3F46]"
                }`}
              >
                <div className="text-xs font-mono font-semibold text-white">Full Pipeline</div>
                <div className="text-[10px] text-[#71717A] mt-0.5">
                  Isolated DB + 8 Outbox consumers
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode("fast_in_memory")}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  mode === "fast_in_memory"
                    ? "border-[#E8414A] bg-[#E8414A]/10"
                    : "border-[#27272A] bg-[#18181B] hover:border-[#3F3F46]"
                }`}
              >
                <div className="text-xs font-mono font-semibold text-white">Fast In-Memory</div>
                <div className="text-[10px] text-[#71717A] mt-0.5">
                  Sub-second canonical evaluator sweep
                </div>
              </button>
            </div>
          </div>

          {/* Duration Days Presets */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
              Duration (Days)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDurationDays(d)}
                  className={`px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                    durationDays === d
                      ? "border-[#E8414A] bg-[#E8414A] text-white font-semibold"
                      : "border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:text-white"
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>

          {/* Seed, Start Date, Timezone */}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
                Seed
              </label>
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-md bg-[#18181B] border border-[#27272A] text-white text-xs font-mono focus:outline-none focus:border-[#E8414A]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
                Start Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-9 px-2.5 rounded-md bg-[#18181B] border border-[#27272A] text-white text-xs font-mono focus:outline-none focus:border-[#E8414A]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
                Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full h-9 px-2 rounded-md bg-[#18181B] border border-[#27272A] text-white text-xs font-mono focus:outline-none focus:border-[#E8414A]"
              >
                <option value="UTC">UTC</option>
                <option value="America/New_York">America/New_York</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
                <option value="Europe/London">Europe/London</option>
                <option value="Asia/Kolkata">Asia/Kolkata</option>
              </select>
            </div>
          </div>

          {/* Disruption Profile */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
              Disruption Profile
            </label>
            <select
              value={disruptionKey}
              onChange={(e) => setDisruptionKey(e.target.value)}
              className="w-full h-9 px-3 rounded-md bg-[#18181B] border border-[#27272A] text-white text-xs font-mono focus:outline-none focus:border-[#E8414A]"
            >
              {Object.entries(DISRUPTION_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-[#27272A]">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded text-xs font-mono text-[#A1A1AA] hover:text-white hover:bg-[#27272A] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleStart}
            disabled={!selectedPersonaId || isExecuting || isLoadingPersonas}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded bg-[#E8414A] hover:bg-[#D62C35] text-white text-xs font-mono font-semibold transition-colors disabled:opacity-40"
          >
            {isExecuting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Running...
              </>
            ) : (
              <>
                <Cpu className="w-3.5 h-3.5" />
                Create &amp; Run
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
