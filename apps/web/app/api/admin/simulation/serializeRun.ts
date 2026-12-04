import { mapDocToSnapshot } from "@/server/db/models/SimulationRun";
import { deriveRuntimeState } from "@/simulation/engine/state";
import { SimulationRunDTO } from "@/simulation/types";

export function serializeRun(doc: any): SimulationRunDTO & Record<string, any> {
  const snapshot = mapDocToSnapshot(doc);
  const state = deriveRuntimeState(snapshot.status, snapshot.tick, snapshot.configuration);

  return {
    id: doc._id?.toString() ?? doc.id ?? "",
    runUid: snapshot.context.runUid,
    personaId: snapshot.context.personaId,
    status: snapshot.status,
    startedAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    completedAt: doc.completedAt
      ? new Date(doc.completedAt).toISOString()
      : snapshot.status === "COMPLETED" && doc.updatedAt
        ? new Date(doc.updatedAt).toISOString()
        : null,
    pausedAt: doc.pausedAt ? new Date(doc.pausedAt).toISOString() : null,
    seed: snapshot.seed,
    mode: doc.mode ?? "full_pipeline",
    currentDay: doc.currentDay ?? 0,
    durationDays: doc.durationDays ?? snapshot.configuration?.totalDays ?? 1,
    startDate: doc.startDate ?? null,
    timezone: doc.timezone ?? "UTC",
    runHash: doc.runHash ?? null,
    runConfigHash: doc.runConfigHash ?? null,
    generatorVersion: doc.generatorVersion ?? "sim-gen-v1.1",
    disruptionProfile: doc.disruptionProfile ?? null,
    configuration: snapshot.configuration,
    context: snapshot.context,
    state,
    metrics: snapshot.metrics,
    logs: snapshot.logs,
    error: snapshot.error,
    kernelVersion: snapshot.context.kernelVersion,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : undefined,
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : undefined,
  };
}
