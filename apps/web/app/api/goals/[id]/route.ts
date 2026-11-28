import { connectDB } from "@/server/db/connect";
import { Goal } from "@/features/goals/models/Goal";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import { getAuthSession } from "@/lib/auth";
import { LifeOSApplication } from "@life-os/execution-kernel";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const { id } = await context.params;
  await connectDB();

  const goal: any = await Goal.findOne({ _id: id, userId }).lean();
  if (!goal) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const [stats, world]: any = await Promise.all([
    GoalStatsModel.findOne({ goalId: String(goal._id) }).lean(),
    LifeOSApplication.world.getWorld(userId),
  ]);

  const currentLifeState = world?.lifeState?.current ?? world?.lifeState ?? "Stable";

  return Response.json({
    goal,
    stats,
    explanation: {
      summary: stats
        ? `Goal progress ${stats.deliverableProgressPercent ?? 0}%, status ${stats.pressureStatus || "BALANCED"}`
        : "No stats computed yet",
      state: stats?.state ?? "on_track",
    },
    pressure: stats
      ? {
          score: stats.pressureScore ?? 0,
          status: stats.pressureStatus ?? "BALANCED",
          habitMetrics: stats.habitMetrics ?? null,
          deliverableMetrics: stats.deliverableMetrics ?? null,
        }
      : null,
    globalLoad: world?.goalPressure ?? null,
    lifeState: currentLifeState,
  });
}
