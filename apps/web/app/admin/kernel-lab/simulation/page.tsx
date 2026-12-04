"use client";

import React, { useState } from "react";
import { AlertCircle, RefreshCw, Loader2, Trash2 } from "lucide-react";
import { useSimulationRuntime } from "@/simulation/hooks";
import {
  RuntimeHeader,
  RuntimeToolbar,
  StartSimulationModal,
} from "@/simulation/components/runtime";
import {
  AnomalySummaryBanner,
  DayComparisonView,
  DayInspectorPanel,
  LongitudinalTimeline,
  ReplayVerificationBadge,
  RunComparisonView,
} from "@/simulation/components/longitudinal";

type LabTab = "timeline" | "day_compare" | "run_compare";

export default function SimulationLabPage() {
  const {
    runs,
    activeRun,
    daySummaries,
    daySnapshotsByIndex,
    selectedDayIndex,
    activeDaySnapshot,
    replayResult,
    isLoading,
    isExecuting,
    isReplaying,
    error,
    selectRun,
    createAndStartRun,
    startOrContinue,
    stepOneDay,
    pauseRun,
    cancelRun,
    resetRun,
    deleteRun,
    replayActiveRun,
    inspectDay,
    refresh,
  } = useSimulationRuntime();

  const [showStartModal, setShowStartModal] = useState(false);
  const [activeTab, setActiveTab] = useState<LabTab>("timeline");

  return (
    <div className="space-y-5 font-sans">
      <RuntimeHeader activeRun={activeRun} />

      <RuntimeToolbar
        activeRun={activeRun}
        isExecuting={isExecuting}
        onStartClick={() => setShowStartModal(true)}
        onStartOrContinue={startOrContinue}
        onStepDay={stepOneDay}
        onPause={pauseRun}
        onCancel={cancelRun}
        onReset={resetRun}
        onDelete={() => deleteRun()}
      />

      {error && (
        <div className="flex items-center gap-2.5 rounded-lg border border-red-900/40 bg-red-950/30 px-4 py-3 text-xs text-red-400 font-mono">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={refresh}
            className="text-red-400/70 hover:text-red-300 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {isLoading && !activeRun && (
        <div className="flex items-center justify-center py-16 gap-2 text-[#71717A]">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm font-mono">Loading simulation runs...</span>
        </div>
      )}

      {!isLoading && (
        <div className="space-y-4">
          {/* Persisted Run Selector */}
          <div className="rounded-xl border border-[#27272A] bg-[#0F0F10] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
                Persisted Simulation Runs ({runs.length})
              </span>
              <button
                type="button"
                onClick={refresh}
                className="text-[10px] font-mono text-[#A1A1AA] hover:text-white inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Refresh
              </button>
            </div>
            {runs.length === 0 ? (
              <div className="py-6 text-center text-xs font-mono text-[#71717A]">
                No simulation runs persisted yet. Click &quot;New Simulation Run&quot; to begin.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {runs.map((run) => {
                  const isActive = activeRun?.runUid === run.runUid;
                  return (
                    <div
                      key={run.runUid}
                      className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border transition-all ${
                        isActive
                          ? "border-[#E8414A]/50 bg-[#E8414A]/5"
                          : "border-[#27272A] hover:border-[#3F3F46]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectRun(run)}
                        className="flex-1 text-left flex items-center justify-between gap-3 min-w-0"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[11px] font-mono text-white truncate">
                            {run.runUid}
                          </span>
                          <span className="text-[10px] font-sans text-[#71717A] truncate hidden sm:inline">
                            {run.context.personaName}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono text-[10px]">
                          <span className="px-1.5 py-0.5 rounded bg-[#18181B] text-[#A1A1AA]">
                            {run.mode ?? "full_pipeline"}
                          </span>
                          <span className="text-[#A1A1AA]">
                            Day {run.currentDay ?? 0}/{run.durationDays ?? run.configuration?.totalDays ?? 1}
                          </span>
                          <span className="text-[#E8414A]">{run.status}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        title="Delete run"
                        onClick={() => deleteRun(run.runUid)}
                        disabled={isExecuting}
                        className="p-1 text-[#52525B] hover:text-red-400 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Anomaly & Replay Status */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AnomalySummaryBanner daySummaries={daySummaries} onSelectDay={inspectDay} />
            <ReplayVerificationBadge
              activeRun={activeRun}
              replayResult={replayResult}
              isReplaying={isReplaying}
              onReplay={replayActiveRun}
            />
          </div>

          {/* Inspection Mode Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-[#27272A] pb-2 font-mono text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("timeline")}
              className={`px-3 py-1.5 rounded-md border transition-colors ${
                activeTab === "timeline"
                  ? "border-[#E8414A] bg-[#E8414A]/10 text-white"
                  : "border-[#27272A] text-[#A1A1AA] hover:text-white"
              }`}
            >
              Timeline &amp; Day Inspector
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("day_compare")}
              className={`px-3 py-1.5 rounded-md border transition-colors ${
                activeTab === "day_compare"
                  ? "border-[#E8414A] bg-[#E8414A]/10 text-white"
                  : "border-[#27272A] text-[#A1A1AA] hover:text-white"
              }`}
            >
              Day Comparison
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("run_compare")}
              className={`px-3 py-1.5 rounded-md border transition-colors ${
                activeTab === "run_compare"
                  ? "border-[#E8414A] bg-[#E8414A]/10 text-white"
                  : "border-[#27272A] text-[#A1A1AA] hover:text-white"
              }`}
            >
              Run Comparison &amp; Mode Parity
            </button>
          </div>

          {activeTab === "timeline" && (
            <div className="space-y-4">
              <LongitudinalTimeline
                daySummaries={daySummaries}
                daySnapshotsByIndex={daySnapshotsByIndex}
                selectedDayIndex={selectedDayIndex}
                onSelectDay={inspectDay}
              />
              <DayInspectorPanel
                snapshot={activeDaySnapshot}
                timezone={activeRun?.timezone ?? "UTC"}
              />
            </div>
          )}

          {activeTab === "day_compare" && activeRun && (
            <DayComparisonView runUid={activeRun.runUid} daySummaries={daySummaries} />
          )}

          {activeTab === "run_compare" && (
            <RunComparisonView runs={runs} activeRun={activeRun} />
          )}
        </div>
      )}

      <StartSimulationModal
        isOpen={showStartModal}
        isExecuting={isExecuting}
        onClose={() => setShowStartModal(false)}
        onStart={async (payload) => {
          setShowStartModal(false);
          await createAndStartRun(payload);
        }}
      />
    </div>
  );
}
