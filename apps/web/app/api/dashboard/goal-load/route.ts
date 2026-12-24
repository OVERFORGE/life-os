import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { Goal } from "@/features/goals/models/Goal";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import {
  LifeOSApplication,
  classifyPressureBand100,
  normalizePressureScore100,
} from "@life-os/execution-kernel";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const [goals, world] = await Promise.all([
    Goal.find({ userId, status: { $nin: ["archived", "deleted"] } }).lean(),
    LifeOSApplication.world.getWorld(userId),
  ]);

  if (!goals.length) {
    return Response.json({
      ok: true,
      goalLoad: {
        global: {
          mode: "balanced",
          score: 0,
          globalPressureScore: 0,
          normalizedGlobalPressure: 0,
          activeDeliverablesCount: 0,
          supportingHabitsCount: 0,
          distribution: { aligned: 0, elevated: 0, strained: 0, overloaded: 0, conflicting: 0, toxic: 0 },
        },
        perGoal: [],
      },
    });
  }

  const goalIds = goals
    .map((g: any) => String(g._id ?? "").trim())
    .filter((id) => id && id !== "undefined" && id !== "null");

  const stats = await GoalStatsModel.find({
    goalId: { $in: goalIds, $nin: ["undefined", "null", ""] },
  }).lean();
  const statMap = new Map(stats.map((s: any) => [String(s.goalId), s]));

  const canonicalGlobal = (world as any)?.globalGoalPressure ?? (world as any)?.goalPressure ?? null;
  const canonicalPerGoalMap = new Map<string, any>(
    Array.isArray(canonicalGlobal?.perGoal)
      ? canonicalGlobal.perGoal.map((p: any) => [String(p.goalId), p])
      : []
  );

  const distribution = {
    aligned: 0,
    elevated: 0,
    strained: 0,
    overloaded: 0,
    // backwards-compat aliases
    conflicting: 0,
    toxic: 0,
  };

  let activeDeliverablesCount = 0;
  let supportingHabitsCount = 0;

  const perGoal = goals.map((g: any) => {
    const gid = String(g._id);
    const nature = g.nature === "finite_deliverable" ? "finite_deliverable" : "habitual_cadence";
    if (nature === "finite_deliverable") activeDeliverablesCount++;
    else supportingHabitsCount++;

    const st: any = statMap.get(gid);
    const canonicalGoal = canonicalPerGoalMap.get(gid);

    // Always normalize to canonical 0-100 scale for display & band classification
    const pressureScore =
      typeof canonicalGoal?.pressureScore === "number"
        ? normalizePressureScore100(canonicalGoal.pressureScore, canonicalGoal.normalizedPressure)
        : typeof st?.normalizedPressure === "number" && st.normalizedPressure > 0
          ? normalizePressureScore100(undefined, st.normalizedPressure)
          : normalizePressureScore100(st?.pressureScore);

    const normalizedPressure = Number((pressureScore / 100).toFixed(4));
    const band = classifyPressureBand100(pressureScore);

    if (band === "OVERLOADED") {
      distribution.overloaded++;
      distribution.toxic++;
    } else if (band === "STRAINED") {
      distribution.strained++;
      distribution.conflicting++;
    } else if (band === "ELEVATED") {
      distribution.elevated++;
    } else {
      distribution.aligned++;
    }

    const milestones: any[] = Array.isArray(g.milestones) ? g.milestones : [];
    const completedMilestonesCount = milestones.filter((m) => m?.completed).length;
    const totalMilestonesCount = milestones.length;
    const progressPercent =
      nature === "finite_deliverable"
        ? totalMilestonesCount > 0
          ? Math.round((completedMilestonesCount / totalMilestonesCount) * 100)
          : Math.min(100, Math.max(0, Math.round(st?.deliverableProgressPercent ?? g.deliverableProgressPercent ?? 0)))
        : Math.min(100, Math.max(0, Math.round(st?.currentScore ?? canonicalGoal?.progressPercent ?? 0)));

    return {
      goalId: gid,
      title: g.title,
      nature,
      pressureScore, // Canonical 0-100
      normalizedPressure, // Canonical 0-1
      pressureStatus: band,
      deliverableProgressPercent: progressPercent,
      completedMilestonesCount,
      totalMilestonesCount,
      currentStreak: st?.currentStreak ?? 0,
      targetCompletionDate: g.targetCompletionDate ?? null,
      cadence: g.cadence ?? "daily",
      signals: Array.isArray(g.signals) ? g.signals : [],
      habitMetrics: st?.habitMetrics ?? null,
      deliverableMetrics: st?.deliverableMetrics ?? null,
      factors: canonicalGoal?.factors ?? [],
    };
  });

  const globalPressureScore =
    typeof canonicalGlobal?.globalPressureScore === "number"
      ? normalizePressureScore100(canonicalGlobal.globalPressureScore, canonicalGlobal.normalizedGlobalPressure)
      : perGoal.length > 0
        ? Math.round(
            perGoal.reduce((acc, g) => acc + g.pressureScore * (g.nature === "finite_deliverable" ? 1 : 0.35), 0) /
              perGoal.reduce((acc, g) => acc + (g.nature === "finite_deliverable" ? 1 : 0.35), 0)
          )
        : 0;
  const normalizedGlobalPressure = Number((globalPressureScore / 100).toFixed(4));
  const band = classifyPressureBand100(globalPressureScore);
  const globalMode =
    band === "OVERLOADED"
      ? "overloaded"
      : band === "STRAINED"
        ? "strained"
        : band === "ELEVATED"
          ? "elevated"
          : "balanced";

  return Response.json({
    ok: true,
    goalLoad: {
      global: {
        mode: globalMode,
        score: globalPressureScore, // Canonical 0-100
        globalPressureScore,
        normalizedGlobalPressure,
        activeDeliverablesCount,
        supportingHabitsCount,
        distribution,
        details: canonicalGlobal,
      },
      perGoal,
    },
  });
}
