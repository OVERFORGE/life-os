import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import {
  LifeOSApplication,
  trajectoryForecaster,
  capacityEstimator,
  demandAggregator,
} from "@life-os/execution-kernel";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const world: any = await LifeOSApplication.world.getWorld(userId);
  const currentLifeState =
    typeof world?.lifeState === "string"
      ? world.lifeState
      : world?.lifeState?.state ?? world?.lifeState?.current ?? "InsufficientData";
  const confidence = world?.lifeState?.confidence ?? world?.confidence ?? 0;

  const fallbackCap = capacityEstimator.compute({ referenceTimestampMs: Date.now() });
  const capacity = world?.capacity ?? fallbackCap;
  const demand =
    world?.demand ??
    demandAggregator.compute([], capacity, new Date().toISOString().slice(0, 10));
  const goalPressure = world?.globalGoalPressure ?? world?.goalPressure ?? null;

  const forecast =
    world?.trajectoryForecast ??
    trajectoryForecaster.forecast({
      capacity,
      demand,
      sleepRecovery: world?.sleepRecovery ?? null,
      globalPressure: goalPressure,
    });

  return Response.json({
    phase: currentLifeState,
    confidence,
    reason: world?.lifeState?.explanation ?? "Canonical Kernel V1 state",
    snapshot: {
      capacity,
      demand,
      sleepRecovery: world?.sleepRecovery ?? null,
      cognitiveState: world?.cognitiveState ?? null,
      goalPressure,
    },
    insights: world?.insights ?? [],
    forecast,
  });
}
