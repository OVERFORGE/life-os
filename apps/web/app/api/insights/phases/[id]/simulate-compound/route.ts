import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { StateHistoryModel } from "@/server/db/models/StateHistoryModel";
import { PhaseHistory } from "@/features/insights/models/PhaseHistory";
import {
  trajectoryForecaster,
  capacityEstimator,
  demandAggregator,
} from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function classifySimulatedPhase(projectedCap: number, burnoutRisk: number, recovery: number): string {
  if (burnoutRisk >= 0.65 || projectedCap < 0.35) return "burnout";
  if (burnoutRisk >= 0.45) return "grind";
  if (recovery >= 0.72 && projectedCap >= 0.68) return "balanced";
  if (projectedCap >= 0.58) return "recovery";
  return "slump";
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const { id } = await context.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return Response.json({ error: "Invalid phase ID" }, { status: 400 });
  }

  await connectDB();
  const _id = new mongoose.Types.ObjectId(id);
  const currentBlock: any = await StateHistoryModel.findOne({ _id, userId }).lean();
  const legacy: any = currentBlock ? null : await PhaseHistory.findOne({ _id, userId }).lean();

  if (!currentBlock && !legacy) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const baseCap = clamp01(
    typeof currentBlock?.avgCapacity === "number"
      ? currentBlock.avgCapacity
      : typeof legacy?.snapshot?.energy === "number"
        ? legacy.snapshot.energy
        : 0.5
  );
  const baseStrain = clamp01(
    typeof currentBlock?.avgStrain === "number"
      ? currentBlock.avgStrain
      : typeof legacy?.snapshot?.stress === "number"
        ? legacy.snapshot.stress
        : 0.45
  );
  const baseSleep = clamp01(
    typeof currentBlock?.avgSleepRecovery === "number"
      ? currentBlock.avgSleepRecovery
      : typeof legacy?.snapshot?.sleep === "number"
        ? legacy.snapshot.sleep
        : 0.55
  );

  const scenarios = [
    {
      id: "sleep_recovery_protocol",
      actions: ["prioritize 8h sleep", "cap evening work at 20:00"],
      capDelta: 0.16,
      strainDelta: -0.18,
      sleepDelta: 0.22,
    },
    {
      id: "load_deload_cycle",
      actions: ["defer non-critical tasks", "protect 90m morning recovery buffer"],
      capDelta: 0.1,
      strainDelta: -0.22,
      sleepDelta: 0.12,
    },
    {
      id: "steady_cadence_lock",
      actions: ["batch meetings", "preserve single focus block daily"],
      capDelta: 0.08,
      strainDelta: -0.1,
      sleepDelta: 0.08,
    },
  ];

  const nowMs = Date.now();
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);

  const simulations = scenarios.map((sc) => {
    const simCapVal = clamp01(baseCap + sc.capDelta);
    const simStrainVal = clamp01(baseStrain + sc.strainDelta);
    const simSleepVal = clamp01(baseSleep + sc.sleepDelta);

    const cap = capacityEstimator.compute({
      referenceTimestampMs: nowMs,
      latestEnergySignal: {
        value: simCapVal,
        status: "OBSERVED",
        provenance: "HYBRID",
        confidence: 0.8,
        observedAtMs: nowMs,
      },
      latestStrainSignal: {
        value: simStrainVal,
        status: "OBSERVED",
        provenance: "HYBRID",
        confidence: 0.8,
        observedAtMs: nowMs,
      },
    });
    const dem = demandAggregator.compute([], cap, todayIso);
    const forecast = trajectoryForecaster.forecast({
      capacity: cap,
      demand: dem,
      sleepRecovery: {
        recoveryScore: { value: simSleepVal, status: "OBSERVED", provenance: "HYBRID", confidence: 0.8 },
      } as any,
    });

    const resultPhase = classifySimulatedPhase(
      forecast.projectedCapacity,
      forecast.burnoutRisk,
      forecast.recoveryReadiness
    );

    return {
      scenarioId: sc.id,
      actions: sc.actions,
      resultPhase,
      confidence: Number((0.65 + 0.25 * (1 - forecast.burnoutRisk)).toFixed(2)),
      forecast,
    };
  });

  return Response.json({
    ok: true,
    phaseId: id,
    simulations,
  });
}
