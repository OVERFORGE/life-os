import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { Goal } from "@/features/goals/models/Goal";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import { LifeOSApplication } from "@life-os/execution-kernel";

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
    return Response.json({
      ok: true,
      goalLoad: {
        global: {
          mode: "empty",
          score: 0,
          distribution: { aligned: 0, strained: 0, conflicting: 0, toxic: 0 },
        },
        perGoal: [],
      },
    });
  }

  const goalIds = goals.map((g: any) => String(g._id));
  const stats = await GoalStatsModel.find({ goalId: { $in: goalIds } }).lean();
  const statMap = new Map(stats.map((s: any) => [String(s.goalId), s]));

  const canonicalGlobal = (world as any)?.globalGoalPressure ?? (world as any)?.goalPressure ?? null;
  const canonicalPerGoalMap = new Map<string, any>(
    Array.isArray(canonicalGlobal?.perGoal)
      ? canonicalGlobal.perGoal.map((p: any) => [String(p.goalId), p])
      : []
  );

  const distribution = { aligned: 0, strained: 0, conflicting: 0, toxic: 0 };
  const perGoal = goals.map((g: any) => {
    const gid = String(g._id);
    const st: any = statMap.get(gid);
    const canonicalGoal = canonicalPerGoalMap.get(gid);
    const score =
      typeof st?.pressureScore === "number"
        ? st.pressureScore
        : typeof canonicalGoal?.pressureScore === "number"
          ? canonicalGoal.pressureScore
          : 0;
    const status = String(
      st?.pressureStatus || canonicalGoal?.status || "BALANCED"
    ).toUpperCase();

    if (status === "OVERLOADED" || score >= 0.78) distribution.toxic++;
    else if (status === "STRAINED" || score >= 0.55) distribution.conflicting++;
    else if (score >= 0.35) distribution.strained++;
    else distribution.aligned++;

    return {
      goalId: gid,
      title: g.title,
      nature: g.nature || "habitual_cadence",
      pressureScore: score,
      pressureStatus: status,
      deliverableProgressPercent: st?.deliverableProgressPercent ?? 0,
      habitMetrics: st?.habitMetrics ?? null,
      deliverableMetrics: st?.deliverableMetrics ?? null,
    };
  });

  const globalScore =
    canonicalGlobal?.normalizedGlobalPressure ??
    canonicalGlobal?.globalPressure ??
    (typeof canonicalGlobal?.globalPressureScore === "number"
      ? canonicalGlobal.globalPressureScore / 100
      : 0);
  const globalMode =
    globalScore >= 0.75
      ? "overloaded"
      : globalScore >= 0.5
        ? "strained"
        : "balanced";

  return Response.json({
    ok: true,
    goalLoad: {
      global: {
        mode: globalMode,
        score: globalScore,
        distribution,
        details: canonicalGlobal,
      },
      perGoal,
    },
  });
}
