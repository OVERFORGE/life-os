"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import {
  DaySummaryDTO,
  ReplayVerificationDTO,
  SimulationDaySnapshotDTO,
  SimulationRunDTO,
  StartSimulationPayload,
} from "../types";
import { runtimeService } from "../services/runtimeService";

export function useSimulationRuntime() {
  const [runs, setRuns] = useState<SimulationRunDTO[]>([]);
  const [activeRun, setActiveRun] = useState<SimulationRunDTO | null>(null);
  const [daySummaries, setDaySummaries] = useState<DaySummaryDTO[]>([]);
  const [daySnapshotsByIndex, setDaySnapshotsByIndex] = useState<Record<number, SimulationDaySnapshotDTO>>({});
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const [replayResult, setReplayResult] = useState<ReplayVerificationDTO | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pauseRequestedRef = useRef(false);

  const loadRunDetail = useCallback(async (runUid: string, autoInspectLatest = true) => {
    try {
      const detail = await runtimeService.getRunDetail(runUid);
      setActiveRun(detail.run);
      setDaySummaries(detail.daySummaries ?? []);
      setRuns((prev) => prev.map((r) => (r.runUid === detail.run.runUid ? detail.run : r)));

      if (autoInspectLatest && detail.daySummaries && detail.daySummaries.length > 0) {
        const latestDay = detail.daySummaries[detail.daySummaries.length - 1].dayIndex;
        setSelectedDayIndex(latestDay);
        const snap = await runtimeService.getDaySnapshot(runUid, latestDay);
        setDaySnapshotsByIndex((prev) => ({ ...prev, [latestDay]: snap }));
      } else if (!detail.daySummaries || detail.daySummaries.length === 0) {
        setSelectedDayIndex(null);
      }
      return detail;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load run details.");
      return null;
    }
  }, []);

  const fetchRuns = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await runtimeService.listRuns();
      setRuns(list);
      if (list.length > 0) {
        const target = activeRun
          ? list.find((r) => r.runUid === activeRun.runUid) ?? list[0]
          : list[0];
        await loadRunDetail(target.runUid, true);
      } else {
        setActiveRun(null);
        setDaySummaries([]);
        setSelectedDayIndex(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch simulation runs.");
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  const selectRun = useCallback(
    async (run: SimulationRunDTO) => {
      setReplayResult(null);
      setDaySnapshotsByIndex({});
      setActiveRun(run);
      await loadRunDetail(run.runUid, true);
    },
    [loadRunDetail]
  );

  const runChunkedLoop = useCallback(
    async (initialRun: SimulationRunDTO, isResume: boolean, stepOnly = false) => {
      pauseRequestedRef.current = false;
      setIsExecuting(true);
      setError(null);
      setReplayResult(null);

      try {
        let current = initialRun;
        const duration = current.durationDays ?? current.configuration?.totalDays ?? 15;
        const chunkSize = stepOnly
          ? 1
          : current.mode === "fast_in_memory"
            ? duration
            : 5;

        let first = true;
        while (
          !pauseRequestedRef.current &&
          current.status !== "COMPLETED" &&
          current.status !== "CANCELLED" &&
          current.status !== "FAILED" &&
          (current.currentDay ?? 0) < duration
        ) {
          current =
            isResume && first
              ? await runtimeService.resumeRun(current.runUid, chunkSize)
              : await runtimeService.startRun(current.runUid, chunkSize);
          first = false;

          await loadRunDetail(current.runUid, true);
          if (stepOnly || current.status === "PAUSED") {
            break;
          }
        }

        if (pauseRequestedRef.current && current.status !== "COMPLETED") {
          const paused = await runtimeService.pauseRun(current.runUid);
          await loadRunDetail(paused.runUid, true);
        }

        const refreshedList = await runtimeService.listRuns();
        setRuns(refreshedList);
        return current;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Simulation execution failed.");
        throw err;
      } finally {
        setIsExecuting(false);
      }
    },
    [loadRunDetail]
  );

  const createAndStartRun = useCallback(
    async (payload: StartSimulationPayload) => {
      setIsExecuting(true);
      setError(null);
      setDaySnapshotsByIndex({});
      setReplayResult(null);
      try {
        const created = await runtimeService.createRun({ ...payload, autoStart: false });
        setActiveRun(created);
        setRuns((prev) => [created, ...prev]);
        return await runChunkedLoop(created, false, false);
      } catch (err) {
        setIsExecuting(false);
        setError(err instanceof Error ? err.message : "Failed to create simulation run.");
        throw err;
      }
    },
    [runChunkedLoop]
  );

  const startOrContinue = useCallback(async () => {
    if (!activeRun) return;
    await runChunkedLoop(activeRun, activeRun.status === "PAUSED", false);
  }, [activeRun, runChunkedLoop]);

  const stepOneDay = useCallback(async () => {
    if (!activeRun) return;
    await runChunkedLoop(activeRun, activeRun.status === "PAUSED", true);
  }, [activeRun, runChunkedLoop]);

  const pauseRun = useCallback(async () => {
    if (!activeRun) return;
    pauseRequestedRef.current = true;
    try {
      const paused = await runtimeService.pauseRun(activeRun.runUid);
      setActiveRun(paused);
      setRuns((prev) => prev.map((r) => (r.runUid === paused.runUid ? paused : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause simulation.");
    }
  }, [activeRun]);

  const cancelRun = useCallback(async () => {
    if (!activeRun) return;
    pauseRequestedRef.current = true;
    try {
      const cancelled = await runtimeService.cancelRun(activeRun.runUid);
      setActiveRun(cancelled);
      setRuns((prev) => prev.map((r) => (r.runUid === cancelled.runUid ? cancelled : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel simulation.");
    }
  }, [activeRun]);

  const resetRun = useCallback(async () => {
    if (!activeRun) return;
    setIsExecuting(true);
    setError(null);
    setReplayResult(null);
    try {
      const reset = await runtimeService.resetRun(activeRun.runUid);
      setDaySnapshotsByIndex({});
      setDaySummaries([]);
      setSelectedDayIndex(null);
      setActiveRun(reset);
      setRuns((prev) => prev.map((r) => (r.runUid === reset.runUid ? reset : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset simulation.");
    } finally {
      setIsExecuting(false);
    }
  }, [activeRun]);

  const deleteRun = useCallback(
    async (runUid?: string) => {
      const targetUid = runUid ?? activeRun?.runUid;
      if (!targetUid) return;
      setIsExecuting(true);
      setError(null);
      try {
        await runtimeService.deleteRun(targetUid);
        const remaining = runs.filter((r) => r.runUid !== targetUid);
        setRuns(remaining);
        if (activeRun?.runUid === targetUid) {
          setDaySnapshotsByIndex({});
          setReplayResult(null);
          if (remaining.length > 0) {
            await loadRunDetail(remaining[0].runUid, true);
          } else {
            setActiveRun(null);
            setDaySummaries([]);
            setSelectedDayIndex(null);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete simulation.");
      } finally {
        setIsExecuting(false);
      }
    },
    [activeRun, runs, loadRunDetail]
  );

  const replayActiveRun = useCallback(async () => {
    if (!activeRun) return null;
    setIsReplaying(true);
    setError(null);
    try {
      const res = await runtimeService.replayRun(activeRun.runUid);
      setReplayResult(res);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Replay verification failed.");
      return null;
    } finally {
      setIsReplaying(false);
    }
  }, [activeRun]);

  const inspectDay = useCallback(
    async (dayIndex: number) => {
      if (!activeRun) return null;
      setSelectedDayIndex(dayIndex);
      if (daySnapshotsByIndex[dayIndex]) {
        return daySnapshotsByIndex[dayIndex];
      }
      try {
        const snap = await runtimeService.getDaySnapshot(activeRun.runUid, dayIndex);
        setDaySnapshotsByIndex((prev) => ({ ...prev, [dayIndex]: snap }));
        return snap;
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to load Day ${dayIndex} snapshot.`);
        return null;
      }
    },
    [activeRun, daySnapshotsByIndex]
  );

  const activeDaySnapshot =
    selectedDayIndex !== null ? daySnapshotsByIndex[selectedDayIndex] ?? null : null;

  return {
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
    refresh: fetchRuns,
  };
}
