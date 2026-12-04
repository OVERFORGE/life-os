/**
 * Runtime Service — V1.1 Longitudinal Simulation Lab
 * Communicates strictly with the canonical /api/admin/simulation endpoints.
 */

import {
  DayComparisonDTO,
  DaySummaryDTO,
  ReplayVerificationDTO,
  RunComparisonDTO,
  SimulationDaySnapshotDTO,
  SimulationRunDTO,
  StartSimulationPayload,
} from "../types";

const BASE = "/api/admin/simulation";

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed: ${res.status}`);
  }
  return data as T;
}

export const runtimeService = {
  async listRuns(): Promise<SimulationRunDTO[]> {
    const res = await fetch(BASE);
    const data = await handleResponse<{ runs: SimulationRunDTO[] }>(res);
    return data.runs;
  },

  async getRunDetail(id: string): Promise<{ run: SimulationRunDTO; daySummaries: DaySummaryDTO[] }> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}`);
    return handleResponse<{ run: SimulationRunDTO; daySummaries: DaySummaryDTO[] }>(res);
  },

  async createRun(payload: StartSimulationPayload): Promise<SimulationRunDTO> {
    const res = await fetch(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async startRun(id: string, maxDaysPerChunk?: number): Promise<SimulationRunDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxDaysPerChunk }),
    });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async pauseRun(id: string): Promise<SimulationRunDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/pause`, { method: "POST" });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async resumeRun(id: string, maxDaysPerChunk?: number): Promise<SimulationRunDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxDaysPerChunk }),
    });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async cancelRun(id: string): Promise<SimulationRunDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async resetRun(id: string): Promise<SimulationRunDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/reset`, { method: "POST" });
    const data = await handleResponse<{ run: SimulationRunDTO }>(res);
    return data.run;
  },

  async deleteRun(id: string): Promise<{ deleted: boolean }> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
    return handleResponse<{ deleted: boolean }>(res);
  },

  async replayRun(id: string): Promise<ReplayVerificationDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/replay`, { method: "POST" });
    const data = await handleResponse<{ replay: ReplayVerificationDTO }>(res);
    return data.replay;
  },

  async getDaySnapshot(id: string, day: number): Promise<SimulationDaySnapshotDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/days/${day}`);
    const data = await handleResponse<{ snapshot: SimulationDaySnapshotDTO }>(res);
    return data.snapshot;
  },

  async compareDays(id: string, from: number, to: number): Promise<DayComparisonDTO> {
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/compare?from=${from}&to=${to}`);
    const data = await handleResponse<{ comparison: DayComparisonDTO }>(res);
    return data.comparison;
  },

  async compareRuns(runA: string, runB: string): Promise<RunComparisonDTO> {
    const res = await fetch(
      `${BASE}/compare-runs?runA=${encodeURIComponent(runA)}&runB=${encodeURIComponent(runB)}`
    );
    const data = await handleResponse<{ comparison: RunComparisonDTO }>(res);
    return data.comparison;
  },
};
