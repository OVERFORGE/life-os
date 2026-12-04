"use client";

import React from "react";
import { Clock, Layers, CheckSquare, Brain, Activity, Hash } from "lucide-react";
import { SimulationDaySnapshotDTO } from "../../types";

interface DayInspectorPanelProps {
  snapshot: SimulationDaySnapshotDTO | null;
  timezone?: string;
}

function fmtUtcTime(utcMs: number | null | undefined, timezone = "UTC"): string {
  if (!utcMs || !Number.isFinite(utcMs)) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(utcMs));
  } catch {
    return new Date(utcMs).toISOString().slice(11, 16);
  }
}

function fmtNum(v: number | null | undefined, dp = 3): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return v.toFixed(dp);
}

export function DayInspectorPanel({ snapshot, timezone = "UTC" }: DayInspectorPanelProps) {
  if (!snapshot) {
    return (
      <div className="rounded-xl border border-[#27272A] border-dashed bg-[#0F0F10] p-8 text-center font-mono text-xs text-[#71717A]">
        Select a persisted day from the timeline above to inspect its inputs, check-in categories, and Kernel V1.1 outputs.
      </div>
    );
  }

  const inp = snapshot.inputs ?? {};
  const out = snapshot.calculatedState ?? {};
  const checkins: any[] = inp.scheduledEnergyCheckins ?? [];
  const eod = inp.eodSessionClosure ?? {};
  const feedback: any[] = inp.taskEnergyFeedback ?? [];
  const tasks: any[] = inp.tasks ?? [];
  const habits: any[] = inp.habits ?? [];
  const personalBaseline = out.personalBaseline ?? {};
  const perGoal: any[] = out.goalPressure?.perGoal ?? [];
  const archetypes: any[] = out.learningState?.learnedTaskArchetypes ?? [];
  const events: any[] = snapshot.events ?? [];

  const fbWithEnergyCount = feedback.filter((f) => f.currentEnergy !== null && f.currentEnergy !== undefined).length;
  const fbSuppressedCount = feedback.filter((f) => f.suppressedSlotIndex !== null && f.suppressedSlotIndex !== undefined).length;

  return (
    <div className="rounded-xl border border-[#27272A] bg-[#0F0F10] p-5 space-y-6 font-mono text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#27272A]">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-base font-bold text-white">
              Day {snapshot.dayIndex} · {snapshot.date}
            </span>
            <span className="px-2 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[10px] text-[#A1A1AA]">
              {snapshot.mode}
            </span>
          </div>
          <div className="text-[11px] text-[#71717A] mt-1">
            Wake: {inp.wakeTimeLocal ?? "—"} · Sleep: {inp.sleepHours ?? "—"}h (Q{inp.sleepQuality ?? "—"}/5) · Bed: {inp.sleepTimeLocal ?? "—"}
          </div>
        </div>
        <div className="text-right space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
            <Hash className="w-3 h-3" />
            <span>dayHash: {snapshot.canonicalDayHash.slice(0, 16)}…</span>
          </div>
          {snapshot.outboxStats && (
            <div className="text-[10px] text-[#A1A1AA]">
              Outbox: {snapshot.outboxStats.totalSucceeded}/{snapshot.outboxStats.totalDispatched} ok · failed={snapshot.outboxStats.totalFailed}
            </div>
          )}
        </div>
      </div>

      {/* Three Separate Check-In Categories (Section C.2) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Category 1: Scheduled Energy Check-In Slots */}
        <div className="lg:col-span-2 rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-white font-semibold">
              <Clock className="w-3.5 h-3.5 text-[#E8414A]" />
              <span>1. Scheduled Energy Check-In Slots ({checkins.length})</span>
            </div>
            <span className="text-[10px] text-[#71717A]">DailyCheckinScheduler</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {checkins.map((s) => (
              <div key={s.slotIndex} className="p-2.5 rounded bg-[#0F0F10] border border-[#27272A] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-white font-semibold">
                    Slot {s.slotIndex} · {s.slotIndex === 0 ? "MORNING" : "PULSE"}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] ${
                      s.status === "COMPLETED"
                        ? "bg-emerald-950/60 text-emerald-300"
                        : s.status === "SUPPRESSED"
                          ? "bg-amber-950/60 text-amber-300"
                          : "bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
                <div className="text-[10px] text-[#A1A1AA]">
                  Scheduled: {fmtUtcTime(s.scheduledAtUtc, timezone)} · Completed: {fmtUtcTime(s.completedAtUtc, timezone)}
                </div>
                <div className="text-[10px] text-[#71717A]">
                  Energy: {s.energyValue ?? "—"} {s.slotIndex === 0 ? `· SleepQ: ${s.sleepQualityValue ?? "—"}` : ""}
                  {s.suppressedByLogicalEventKey ? ` · Suppressed by ${s.suppressedByLogicalEventKey}` : ""}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Category 2 & 3: EOD Closure + Task Energy Feedback */}
        <div className="space-y-4">
          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-1.5">
            <div className="text-white font-semibold">2. EOD Session Closure</div>
            <div className="text-[10px] text-[#71717A]">Separate from scheduled slots</div>
            <div className="pt-1 space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[#A1A1AA]">Status</span>
                <span className="text-white">{eod.status ?? "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#A1A1AA]">Closed At</span>
                <span className="text-white">{fmtUtcTime(eod.closedAtUtc, timezone)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#A1A1AA]">EOD Mood / Strain</span>
                <span className="text-white">
                  {eod.eodMood ?? "—"} / {eod.eodStrain ?? "—"}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-1.5">
            <div className="text-white font-semibold">3. Task Energy Feedback</div>
            <div className="text-[10px] text-[#71717A]">
              Submitted: {feedback.length} · With Energy: {fbWithEnergyCount} · Suppressed: {fbSuppressedCount}
            </div>
            {feedback.length > 0 && (
              <div className="space-y-1 max-h-24 overflow-y-auto pt-1">
                {feedback.map((f, i) => (
                  <div key={i} className="text-[10px] text-[#A1A1AA] flex justify-between">
                    <span className="truncate mr-2">{f.simTaskKey}</span>
                    <span className="text-white shrink-0">
                      diff={f.taskDifficulty}/5{f.currentEnergy ? ` · E=${f.currentEnergy}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Kernel V1.1 Canonical Outputs Grid */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-white font-semibold">
          <Brain className="w-3.5 h-3.5 text-[#E8414A]" />
          <span>Canonical Kernel V1.1 Outputs</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">LIFE STATE</div>
            <div className="text-sm font-bold text-[#E8414A]">{out.lifeState?.state ?? "—"}</div>
            <div className="text-[10px] text-[#A1A1AA]">conf: {fmtNum(out.lifeState?.confidence, 2)}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">CAPACITY</div>
            <div className="text-sm font-bold text-emerald-400">{fmtNum(out.capacity?.rawCapacity, 4)}</div>
            <div className="text-[10px] text-[#A1A1AA]">budget: {fmtNum(out.capacity?.effortBudgetPts, 2)} pts</div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">DEMAND</div>
            <div className="text-sm font-bold text-white">{fmtNum(out.demand?.demandScore, 4)}</div>
            <div className="text-[10px] text-[#A1A1AA]">
              ratio: {fmtNum(out.demand?.demandToCapacityRatio, 2)} · tasks: {out.demand?.uniquePendingTaskCount ?? 0}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">SLEEP RECOVERY</div>
            <div className="text-sm font-bold text-blue-400">{fmtNum(out.sleepRecovery?.recoveryScore, 4)}</div>
            <div className="text-[10px] text-[#A1A1AA]">target: {fmtNum(out.sleepRecovery?.optimalTargetHours, 1)}h</div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">COGNITIVE STATE</div>
            <div className="text-sm font-bold text-amber-300">load {fmtNum(out.cognitiveState?.cognitiveLoad, 3)}</div>
            <div className="text-[10px] text-[#A1A1AA]">
              strain {fmtNum(out.cognitiveState?.strain, 3)} · focus {fmtNum(out.cognitiveState?.focusReadiness, 3)}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">GOAL PRESSURE</div>
            <div className="text-sm font-bold text-white">{fmtNum(out.goalPressure?.normalizedGlobalPressure, 4)}</div>
            <div className="text-[10px] text-[#A1A1AA]">
              mode: {out.goalPressure?.mode ?? "—"} ({perGoal.length} goals)
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">STATE HISTORY &amp; ERA</div>
            <div className="text-sm font-bold text-white">{out.stateHistory?.activeBlockState ?? "—"}</div>
            <div className="text-[10px] text-[#A1A1AA]">
              {out.stateHistory?.durationDays ?? 0}d · Era: {out.lifeEra?.activeEraDominantState ?? "—"} ({out.lifeEra?.direction ?? "—"})
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#18181B] border border-[#27272A] space-y-1">
            <div className="text-[10px] text-[#71717A]">TRAJECTORY &amp; TELEMETRY</div>
            <div className="text-sm font-bold text-white">{out.trajectory?.trajectoryLabel ?? "—"}</div>
            <div className="text-[10px] text-[#A1A1AA]">
              risk {fmtNum(out.trajectory?.burnoutRisk, 2)} · Q={fmtNum(out.telemetryQuality?.overallConfidence, 3)}
            </div>
          </div>
        </div>
      </div>

      {/* Tasks, Learned Archetypes & Personal Baseline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-white font-semibold">
            <CheckSquare className="w-3.5 h-3.5 text-[#E8414A]" />
            <span>Tasks ({tasks.length}) &amp; Habits ({habits.filter((h) => h.completed).length}/{habits.length})</span>
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {tasks.map((t) => (
              <div key={t.simTaskKey} className="flex items-center justify-between gap-2 text-[10px] p-1.5 rounded bg-[#0F0F10] border border-[#27272A]">
                <span className="truncate text-[#E4E4E7]">{t.title}</span>
                <span className="shrink-0 text-[#A1A1AA]">
                  E{t.assignedEnergyCost} ({t.energyCostSource}) ·{" "}
                  <span className={t.outcome === "completed" ? "text-emerald-400" : "text-amber-400"}>
                    {t.outcome}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-white font-semibold">
            <Layers className="w-3.5 h-3.5 text-[#E8414A]" />
            <span>Learned Task Archetypes ({archetypes.length})</span>
          </div>
          {archetypes.length === 0 ? (
            <div className="text-[10px] text-[#71717A]">No archetype observations yet.</div>
          ) : (
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {archetypes.map((a) => (
                <div key={a.archetypeKey} className="flex items-center justify-between text-[10px] p-1.5 rounded bg-[#0F0F10] border border-[#27272A]">
                  <span className="text-white">{a.archetypeKey}</span>
                  <span className="text-[#A1A1AA]">
                    cost={fmtNum(a.learnedCost, 2)} · n={a.observationCount} · conf={fmtNum(a.confidence, 2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-white font-semibold">
            <Activity className="w-3.5 h-3.5 text-[#E8414A]" />
            <span>Personal Baseline Dimensions</span>
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {Object.entries(personalBaseline).map(([dim, info]: [string, any]) => (
              <div key={dim} className="flex items-center justify-between text-[10px] p-1.5 rounded bg-[#0F0F10] border border-[#27272A]">
                <span className="text-[#A1A1AA]">{dim}</span>
                <span className="text-white">
                  {fmtNum(info?.blendedBaseline, 3)} ({info?.maturity ?? "—"}, n={info?.validObservationsCount ?? 0})
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Intra-Day Deterministic Event Timeline */}
      <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-3.5 space-y-2">
        <div className="text-white font-semibold">
          Intra-Day Deterministic Timeline ({events.length} events)
        </div>
        <div className="space-y-1 max-h-44 overflow-y-auto">
          {events.map((ev, i) => (
            <div key={`${ev.logicalKey}-${i}`} className="flex items-center justify-between gap-3 text-[10px] px-2 py-1 rounded bg-[#0F0F10] border border-[#27272A]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[#71717A] shrink-0">{fmtUtcTime(ev.simTimestampUtc, timezone)}</span>
                <span className="text-[#E8414A] shrink-0">[{ev.stageRank}]</span>
                <span className="text-[#A1A1AA] shrink-0">{ev.type}</span>
                <span className="text-[#E4E4E7] truncate">{ev.summary}</span>
              </div>
              <span className="text-[#52525B] shrink-0">{ev.logicalKey}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
