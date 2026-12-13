import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import mongoose from "mongoose";

const webEnvPath = path.resolve(process.cwd(), "apps/web/.env");
const rootEnvPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(webEnvPath)) dotenv.config({ path: webEnvPath });
if (!process.env.MONGODB_URI && fs.existsSync(rootEnvPath)) dotenv.config({ path: rootEnvPath });

import { User } from "../apps/web/server/db/models/User";
import { DailyLog } from "../apps/web/server/db/models/DailyLog";
import { DailySession } from "../apps/web/features/dailySession/models/DailySession";
import { Task } from "../apps/web/server/db/models/Task";
import { Goal } from "../apps/web/features/goals/models/Goal";
import { GoalStatsModel } from "../apps/web/server/db/models/GoalStatsModel";
import { TemporalOccurrence } from "../apps/web/server/db/models/TemporalOccurrence";
import { WorkoutSession } from "../apps/web/server/db/models/WorkoutSession";
import { NutritionLog } from "../apps/web/server/db/models/NutritionLog";
import { StateHistoryModel } from "../apps/web/server/db/models/StateHistoryModel";
import { LifeEraModel } from "../apps/web/server/db/models/LifeEraModel";
import { buildDiurnalEnergyCurve } from "../apps/web/lib/telemetry/energyRhythmCurve";
import { fetchAuthoritativeSurfaceProjection } from "../apps/web/server/services/surfaceProjection.service";
import { LifeOSApplication } from "../packages/execution-kernel/src/services/LifeOSApplication";
import { MemoryTimelineProjectionService } from "../packages/execution-kernel/src/memory/MemoryTimelineProjectionService";
import { MemoryRepository } from "../packages/execution-kernel/src/memory/MemoryRepository";

async function main() {
  const email = process.argv[2] || "cryptooverforge@gmail.com";
  await mongoose.connect(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 12000 });
  (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };

  const user: any = await User.findOne({ email }).lean();
  if (!user) throw new Error(`Demo user not found: ${email}`);
  const userObjId = user._id;
  const userId = String(userObjId);

  const [worldDto, dashboardDto, surfaceProj] = await Promise.all([
    LifeOSApplication.world.getWorld(userId),
    LifeOSApplication.dashboard.getDashboard(userId),
    fetchAuthoritativeSurfaceProjection(userId, "Asia/Kolkata"),
  ]);

  const [logs30, sess30] = await Promise.all([
    DailyLog.find({ userId: userObjId, date: { $gte: "2026-11-13" } }).sort({ date: 1 }).lean(),
    DailySession.find({ userId: userObjId, date: { $gte: "2026-11-13" } }).sort({ date: 1 }).lean(),
  ]);

  const curves = (["1d", "2d", "7d", "14d", "30d"] as const).map((range) => {
    const res = buildDiurnalEnergyCurve({
      range,
      timezone: "Asia/Kolkata",
      rolloverHour: user.preferences?.dayRolloverHour ?? 7,
      endDate: "2026-12-13",
      dailyLogs: logs30 as any,
      dailySessions: sess30 as any,
    });
    return {
      range,
      points: res.points.length,
      startLabel: res.window?.startLabel,
      midLabel: res.window?.midLabel,
      endLabel: res.window?.endLabel,
      avgEnergyPct: res.rangeAvgEnergyPct,
    };
  });

  const [tasks, goals, goalStats, phases, eras, dec13Occs, dec14Occs, workouts7d, dec13Nut] =
    await Promise.all([
      Task.find({ userId: userObjId }).lean(),
      Goal.find({ userId }).lean(),
      GoalStatsModel.find({ userId }).lean(),
      StateHistoryModel.find({ userId }).sort({ startDate: 1 }).lean(),
      LifeEraModel.find({ userId }).sort({ fromDate: 1 }).lean(),
      TemporalOccurrence.find({ userId, dateOnly: "2026-12-13" }).sort({ "plannedInterval.startMinute": 1 }).lean(),
      TemporalOccurrence.find({ userId, dateOnly: "2026-12-14" }).sort({ "plannedInterval.startMinute": 1 }).lean(),
      WorkoutSession.find({ userId, dateOnly: { $gte: "2026-12-06" } }).sort({ date: -1 }).lean(),
      NutritionLog.findOne({ userId: userObjId, date: "2026-12-13" }).lean(),
    ]);

  const memTimeline = await MemoryTimelineProjectionService.getInstance().getUnifiedTimeline(
    userId,
    { limit: 100 }
  );
  const timestamps = memTimeline.map((m) => m.timestamp);
  const earliestYear = new Date(Math.min(...timestamps)).getUTCFullYear();
  const latestYear = new Date(Math.max(...timestamps)).getUTCFullYear();

  const searchDeadlift = await MemoryRepository.getInstance().search({
    userId,
    queryText: "deadlift PR IronVault keyboard joke Ananya burnout",
    limit: 5,
  });

  const taskStatusCounts = tasks.reduce((acc: Record<string, number>, t: any) => {
    const k = t.recurring ? "recurring_template" : t.status;
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

  console.log(
    JSON.stringify(
      {
        user: { id: userId, email: user.email, timezone: user.settings?.timezone, rollover: user.preferences?.dayRolloverHour },
        worldLifeState: worldDto.lifeState,
        dashboardConfidence: dashboardDto.lifeState?.confidence,
        surfaceMode: surfaceProj.interactionMode,
        upcomingCommitment: surfaceProj.upcomingCommitment?.title ?? null,
        curves,
        taskStatusCounts,
        goalsCount: goals.length,
        goalStatsCount: goalStats.length,
        goalStatsMaxPressure: Math.max(...goalStats.map((g: any) => g.pressureScore ?? 0)),
        phasesCount: phases.length,
        eras: eras.map((e: any) => ({ title: e.title, from: e.fromDate, to: e.toDate, state: e.dominantState })),
        dec13ContinuousStream: dec13Occs.map((o: any) => ({ title: o.title, startMin: o.plannedInterval?.startMinute, kind: o.kind, status: o.status })),
        dec14DemoDaySchedule: dec14Occs.map((o: any) => ({ title: o.title, startMin: o.plannedInterval?.startMinute, kind: o.kind })),
        recent7dWorkouts: workouts7d.map((w: any) => ({ date: w.dateOnly, split: w.splitDayName, cal: w.calories })),
        dec13NutritionCalories: (dec13Nut as any)?.dailyTotals?.calories ?? 0,
        memoryTimelineCount: memTimeline.length,
        memoryYearSpan: { earliestYear, latestYear },
        semanticSearchTop3: searchDeadlift.map((m: any) => ({
          summary: m.memory?.summary ?? m.summary,
          score: typeof m.finalScore === "number" ? Number(m.finalScore.toFixed(3)) : m.score,
        })),
      },
      null,
      2
    )
  );

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Verify failed:", err);
  process.exit(1);
});
