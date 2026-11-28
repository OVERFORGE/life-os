import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";

export async function evaluateGoal(goal: any) {
  let stats: any = await GoalStatsModel.findOne({ goalId: String(goal._id) });

  if (!stats) {
    stats = await GoalStatsModel.create({
      goalId: String(goal._id),
      userId: goal.userId ? String(goal.userId) : "",
      nature: goal.nature === "finite_deliverable" ? "finite_deliverable" : "habitual_cadence",
      currentScore: 0,
      deliverableProgressPercent: 0,
      completedMilestonesCount: 0,
      totalMilestonesCount: Array.isArray(goal.milestones) ? goal.milestones.length : 0,
      completedTasksCount: 0,
      totalTasksCount: 0,
      projectionRevision: 0,
      state: "on_track",
      momentum: "flat",
      bestScoreEver: 0,
      bestStreakEver: 0,
      currentStreak: 0,
      daysSinceProgress: 0,
      pressureScore: 0,
      pressureStatus: "BALANCED",
      derivedFromVersions: {
        goalVersion: goal.version ?? 0,
        taskVersions: {},
      },
    });
  }

  return {
    ...goal,
    stats,
    pressure: {
      status: stats.pressureStatus || "BALANCED",
      pressureScore: stats.pressureScore ?? 0,
      reasons: [],
    },
  };
}
