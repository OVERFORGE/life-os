import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { StateHistoryModel } from "@/server/db/models/StateHistoryModel";
import { PhaseHistory } from "@/features/insights/models/PhaseHistory";
import { trajectoryForecaster, capacityEstimator, demandAggregator } from "@life-os/execution-kernel";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const { id } = await context.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return Response.json({ error: "Invalid ID" }, { status: 400 });
  }

  const _id = new mongoose.Types.ObjectId(id);
  const currentBlock: any = await StateHistoryModel.findOne({ _id, userId }).lean();

  if (currentBlock) {
    const allBlocks: any[] = await StateHistoryModel.find({ userId })
      .sort({ startDate: 1 })
      .lean();
    const idx = allBlocks.findIndex((b) => String(b._id) === id);
    const previous = idx > 0 ? allBlocks[idx - 1] : null;

    const delta = previous
      ? {
        capacity: (currentBlock.avgCapacity ?? 0) - (previous.avgCapacity ?? 0),
        strain: (currentBlock.avgStrain ?? 0) - (previous.avgStrain ?? 0),
        sleep: (currentBlock.avgSleepRecovery ?? 0) - (previous.avgSleepRecovery ?? 0),
        mood: (currentBlock.avgMood ?? 0) - (previous.avgMood ?? 0),
      }
      : null;

    const nowMs = Date.now();
    const cap = capacityEstimator.compute({
      referenceTimestampMs: nowMs,
      latestEnergySignal:
        typeof currentBlock.avgCapacity === "number"
          ? { value: currentBlock.avgCapacity, status: "OBSERVED", provenance: "HYBRID", confidence: 0.8, observedAtMs: nowMs }
          : null,
      latestStrainSignal:
        typeof currentBlock.avgStrain === "number"
          ? { value: currentBlock.avgStrain, status: "OBSERVED", provenance: "HYBRID", confidence: 0.8, observedAtMs: nowMs }
          : null,
    });
    const dem = demandAggregator.compute([], cap, new Date().toISOString().slice(0, 10));
    const forecast = trajectoryForecaster.forecast({
      capacity: cap,
      demand: dem,
    });

    return Response.json({
      phase: { ...currentBlock, _id: String(currentBlock._id), phase: currentBlock.state },
      previousPhase: previous ? { ...previous, _id: String(previous._id), phase: previous.state } : null,
      delta,
      interpretation: previous
        ? { summary: `Transitioned from ${previous.state} to ${currentBlock.state}` }
        : null,
      selfExplanation: {
        summary: currentBlock.reason || `Canonical ${currentBlock.state} block`,
        scores: {
          energy: currentBlock.avgCapacity ?? 0.5,
          stress: currentBlock.avgStrain ?? 0.4,
          sleep: currentBlock.avgSleepRecovery ?? 0.5,
          mood: currentBlock.avgMood ?? 0.5,
          load: currentBlock.avgStrain ?? 0.4,
          stability: currentBlock.confidence ?? 0.5,
        },
      },
      forecast,
    });
  }

  // Read-only fallback for legacy PhaseHistory IDs
  const legacy: any = await PhaseHistory.findOne({ _id, userId }).lean();
  if (!legacy) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json({
    phase: { ...legacy, _id: String(legacy._id), origin: "migrated_legacy_phase" },
    previousPhase: null,
    delta: null,
    interpretation: null,
    selfExplanation: { summary: legacy.reason || "Migrated legacy phase", scores: legacy.snapshot || {} },
    forecast: null,
  });
}
