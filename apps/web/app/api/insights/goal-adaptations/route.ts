import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { Goal } from "@/features/goals/models/Goal";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import { LifeOSApplication } from "@life-os/execution-kernel";

export const runtime = "nodejs";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const [goals, world] = await Promise.all([
    Goal.find({ userId, status: { $ne: "archived" } }).lean(),
    LifeOSApplication.world.getWorld(userId),
  ]);

  if (!goals.length) {
    return Response.json({ ok: true, suggestions: [] });
  }

  const goalIds = goals.map((g: any) => String(g._id));
  const stats = await GoalStatsModel.find({ goalId: { $in: goalIds } }).lean();
  const statMap = new Map(stats.map((s: any) => [String(s.goalId), s]));

  const currentLifeState = (world as any)?.lifeState?.current ?? (world as any)?.lifeState ?? "Stable";
  const capacityRaw = (world as any)?.capacity?.raw ?? 0.5;

  const suggestions = goals
    .map((g: any) => {
      const st: any = statMap.get(String(g._id));
      const pressure = typeof st?.pressureScore === "number" ? st.pressureScore : 0;
      if (pressure < 0.65 && currentLifeState !== "Burnout") return null;

      return {
        goalId: String(g._id),
        title: g.title,
        recommendedAction:
          currentLifeState === "Burnout" || capacityRaw < 0.35
            ? "pause_or_reduce_cadence"
            : "defer_non_critical_tasks",
        pressureScore: pressure,
        reason: `Goal pressure ${(pressure * 100).toFixed(0)}% while LifeState is ${currentLifeState}`,
      };
    })
    .filter(Boolean);

  return Response.json({
    ok: true,
    lifeState: currentLifeState,
    globalGoalPressure: (world as any)?.goalPressure ?? null,
    suggestions,
  });
}
