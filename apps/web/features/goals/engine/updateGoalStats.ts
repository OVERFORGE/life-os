import { GoalStats } from "../models/GoalStats";
import { Goal } from "../models/Goal";
import { DailyLog } from "@/server/db/models/DailyLog";
import { goalEngine } from "./goalEngine";

export async function rebuildGoalStats(goalId: string) {
    const goal = await Goal.findById(goalId).lean();
    if (!goal || !goal.userId) return null;

    const userId = goal.userId.toString();
    const isFinite = goal.nature === "finite_deliverable";

    if (isFinite) {
        const { Task } = await import("@/server/db/models/Task");
        const linkedTasks = await Task.find({
          userId,
          goalId: goal._id,
          status: { $nin: ["deleted", "archived"] },
        }).lean();
        const totalTasks = linkedTasks.length;
        const completedTasks = linkedTasks.filter((t: any) => t.status === "completed").length;

        const milestones = (goal.milestones || []).map((m: any) => ({ ...m }));
        const totalMilestones = milestones.length;
        let completedMilestones = 0;

        for (const m of milestones) {
            if (m.linkedTaskId) {
                const task = linkedTasks.find((t: any) => t._id.toString() === m.linkedTaskId);
                if (task && task.status === "completed") {
                    m.completed = true;
                    if (!m.completedAt) m.completedAt = task.completedAt || new Date();
                }
            }
            if (m.completed) {
                completedMilestones++;
            }
        }

        let progressPercent = 0;
        if (totalMilestones > 0) {
            progressPercent = Math.round((completedMilestones / totalMilestones) * 100);
        } else if (totalTasks > 0) {
            progressPercent = Math.round((completedTasks / totalTasks) * 100);
        }

        const isCompleted = progressPercent === 100 && (totalMilestones > 0 || totalTasks > 0);
        const newState = isCompleted ? "completed" : progressPercent >= 75 ? "on_track" : progressPercent >= 40 ? "slow" : "stalled";

        if (isCompleted && goal.status !== "completed") {
            await goalEngine.completeGoal(userId, String(goal._id));
        } else {
            await goalEngine.updateGoal(userId, String(goal._id), {
                deliverableProgressPercent: progressPercent,
                milestones,
            });
        }

        const stats = await GoalStats.findOne({ goalId: String(goal._id) });
        const bestScore = Math.max(stats?.bestScoreEver || 0, progressPercent);

        return await GoalStats.findOneAndUpdate(
            { goalId: String(goal._id) },
            {
                $set: {
                    goalId: String(goal._id),
                    userId,
                    nature: "finite_deliverable",
                    currentScore: progressPercent,
                    deliverableProgressPercent: progressPercent,
                    completedMilestonesCount: completedMilestones,
                    totalMilestonesCount: totalMilestones,
                    completedTasksCount: completedTasks,
                    totalTasksCount: totalTasks,
                    state: newState,
                    bestScoreEver: bestScore,
                    lastEvaluatedAt: new Date(),
                    lastAppliedAt: new Date(),
                },
                $inc: { projectionRevision: 1 },
                $setOnInsert: {
                    derivedFromVersions: {
                        goalVersion: goal.version ?? 0,
                        taskVersions: {},
                    },
                },
            },
            { upsert: true, new: true }
        );
    }

    // Habitual Cadence Goal Engine (14-day DailyLog window)
    const recentLogs: any[] = await DailyLog.find({ userId }).sort({ date: -1 }).limit(14).lean();
    const orderedLogs = [...recentLogs].reverse();
    const goalSignals: Array<{ key: string; weight?: number }> = Array.isArray(goal.signals) ? goal.signals : [];

    let totalWeight = 0;
    let earnedScore = 0;
    const activeDayFlags = orderedLogs.map((log: any) => {
        let dayActive = false;
        for (const sig of goalSignals) {
            const baseKey = sig.key.split(".").slice(1).join(".") || sig.key;
            const val = log.signals?.[sig.key] ?? log.signals?.[baseKey];
            if ((typeof val === "boolean" && val) || (typeof val === "number" && val > 0)) {
                dayActive = true;
            }
        }
        return dayActive;
    });

    for (const sig of goalSignals) {
        const w = sig.weight || 1;
        totalWeight += w * Math.max(1, orderedLogs.length);
        let activeDays = 0;
        for (const log of orderedLogs) {
            const baseKey = sig.key.split(".").slice(1).join(".") || sig.key;
            const val = log.signals?.[sig.key] ?? log.signals?.[baseKey];
            if ((typeof val === "boolean" && val) || (typeof val === "number" && val > 0)) {
                activeDays++;
            }
        }
        earnedScore += activeDays * w;
    }

    const currentScore = totalWeight > 0 ? Math.round((earnedScore / totalWeight) * 100) : 0;

    let currentStreak = 0;
    for (let i = activeDayFlags.length - 1; i >= 0; i--) {
        if (activeDayFlags[i]) {
            currentStreak++;
        } else {
            break;
        }
    }

    let state = "on_track";
    if (currentScore < 30) state = "stalled";
    else if (currentScore < 60) state = "drifting";
    else if (currentScore < 80) state = "slow";

    const stats = await GoalStats.findOne({ goalId: String(goal._id) });
    const bestScore = Math.max(stats?.bestScoreEver || 0, currentScore);
    const bestStreak = Math.max(stats?.bestStreakEver || 0, currentStreak);

    return await GoalStats.findOneAndUpdate(
        { goalId: String(goal._id) },
        {
            $set: {
                goalId: String(goal._id),
                userId,
                nature: "habitual_cadence",
                currentScore,
                currentStreak,
                state,
                bestScoreEver: bestScore,
                bestStreakEver: bestStreak,
                lastEvaluatedAt: new Date(),
                lastAppliedAt: new Date(),
            },
            $inc: { projectionRevision: 1 },
            $setOnInsert: {
                deliverableProgressPercent: 0,
                completedMilestonesCount: 0,
                totalMilestonesCount: 0,
                completedTasksCount: 0,
                totalTasksCount: 0,
                derivedFromVersions: {
                    goalVersion: goal.version ?? 0,
                    taskVersions: {},
                },
            },
        },
        { upsert: true, new: true }
    );
}

export async function updateGoalStats(userId: string) {
    const goals = await Goal.find({ userId }).lean();
    for (const goal of goals) {
        await rebuildGoalStats(String(goal._id));
    }
}
