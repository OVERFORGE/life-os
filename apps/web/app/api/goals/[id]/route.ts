import { connectDB } from "@/server/db/connect";
import { Goal } from "@/features/goals/models/Goal";
import { Task } from "@/server/db/models/Task";
import { DailyLog } from "@/server/db/models/DailyLog";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import { goalEngine, type CreateGoalInput } from "@/features/goals/engine/goalEngine";
import { getAuthSession } from "@/lib/auth";
import { executeRouteMutation } from "@/server/kernel/routeMutationHelper";
import {
  LifeOSApplication,
  classifyPressureBand100,
  getDefaultTargetDaysPerWeek,
  getSignalDefinition,
  normalizePressureScore100,
  normalizeSignalWeights,
  resolveCanonicalSignalKey,
} from "@life-os/execution-kernel";
import mongoose from "mongoose";

function getUserIdMatcher(userId: string) {
  const matchers: any[] = [userId, String(userId)];
  if (mongoose.Types.ObjectId.isValid(userId)) {
    matchers.push(new mongoose.Types.ObjectId(userId));
  }
  return { $in: matchers };
}

function readSignalHit(log: any, signalKey: string): boolean {
  if (!log || !signalKey) return false;
  if (log.signals?.[signalKey] !== undefined && log.signals?.[signalKey] !== null) {
    return Boolean(log.signals[signalKey]);
  }
  const underKey = signalKey.replace(/\./g, "_");
  if (log.signals?.[underKey] !== undefined && log.signals?.[underKey] !== null) {
    return Boolean(log.signals[underKey]);
  }
  const parts = signalKey.split(".");
  let cur: any = log;
  for (const part of parts) {
    if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      cur = undefined;
      break;
    }
  }
  if (cur !== undefined && cur !== null) {
    if (typeof cur === "boolean") return cur;
    if (typeof cur === "number") return cur > 0;
    return Boolean(cur);
  }
  const leaf = parts[parts.length - 1];
  if (log.habits && Object.prototype.hasOwnProperty.call(log.habits, leaf)) {
    return Boolean(log.habits[leaf]);
  }
  return false;
}

function getTrailing14Dates(): string[] {
  const out: string[] = [];
  const today = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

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
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return Response.json({ error: "Invalid goal ID" }, { status: 400 });
  }
  await connectDB();

  const userIdMatcher = getUserIdMatcher(userId);
  const goal: any = await Goal.findOne({
    _id: id,
    userId: userIdMatcher,
    status: { $ne: "archived" },
  }).lean();
  if (!goal) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const trailingDates = getTrailing14Dates();
  const [stats, world, linkedTasks, recentLogs]: any = await Promise.all([
    GoalStatsModel.findOne({ goalId: String(goal._id) }).lean(),
    LifeOSApplication.world.getWorld(userId),
    Task.find({ userId: userIdMatcher, goalId: goal._id, status: { $nin: ["deleted", "archived"] } })
      .sort({ dueDate: 1, dueTime: 1 })
      .lean(),
    goal.nature === "habitual_cadence"
      ? DailyLog.find({ userId: userIdMatcher, date: { $in: trailingDates } }).lean()
      : Promise.resolve([]),
  ]);

  const tasksByMilestone: Record<string, any[]> = {};
  for (const t of linkedTasks || []) {
    const key = t.milestoneId ? String(t.milestoneId) : "_unassigned";
    if (!tasksByMilestone[key]) tasksByMilestone[key] = [];
    tasksByMilestone[key].push(t);
  }

  // Fair per-signal 14-day breakdown for Supporting Habits
  const rawSignals: any[] = Array.isArray(goal.signals) ? goal.signals : [];
  const normalizedSignals = normalizeSignalWeights(
    rawSignals.map((s) => {
      const canonical = resolveCanonicalSignalKey(s?.key);
      return {
        ...s,
        key: canonical,
        weight: Number(s?.weight) > 0 ? Number(s.weight) : 25,
        targetDaysPerWeek:
          Number.isFinite(Number(s?.targetDaysPerWeek)) && Number(s.targetDaysPerWeek) >= 1
            ? Math.min(7, Math.round(Number(s.targetDaysPerWeek)))
            : getDefaultTargetDaysPerWeek(canonical),
      };
    })
  );

  const logByDate = new Map<string, any>((recentLogs || []).map((l: any) => [String(l.date), l]));
  const signalBreakdown = normalizedSignals.map((sig) => {
    const def = getSignalDefinition(sig.key);
    let hitDays14d = 0;
    for (const dt of trailingDates) {
      if (readSignalHit(logByDate.get(dt), sig.key)) hitDays14d++;
    }
    const expectedDays14d = Math.max(1, 2 * sig.targetDaysPerWeek);
    const adherencePercent = Math.min(100, Math.round((hitDays14d / expectedDays14d) * 100));
    return {
      key: sig.key,
      label:
        def?.label ||
        sig.key.replace(/^custom\./, "").replace(/[._]/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase()),
      weight: sig.weight,
      direction: sig.direction || "higher_better",
      targetDaysPerWeek: sig.targetDaysPerWeek,
      hitDays14d,
      expectedDays14d,
      adherencePercent,
    };
  });

  const weightedConsistency =
    signalBreakdown.length > 0
      ? Math.round(
          signalBreakdown.reduce((acc, s) => acc + (s.weight / 100) * s.adherencePercent, 0)
        )
      : Math.min(100, Math.max(0, Math.round(stats?.currentScore ?? 0)));

  const rhythm14Days = trailingDates.map((date) => {
    const log = logByDate.get(date);
    const hitSignals = normalizedSignals
      .filter((s) => readSignalHit(log, s.key))
      .map((s) => getSignalDefinition(s.key)?.label || s.key);
    const completionRatio =
      normalizedSignals.length > 0 ? hitSignals.length / normalizedSignals.length : 0;
    return { date, completionRatio: Number(completionRatio.toFixed(2)), hitSignals };
  });

  const canonicalScore = normalizePressureScore100(stats?.pressureScore, stats?.normalizedPressure);
  const canonicalBand = classifyPressureBand100(canonicalScore);
  const currentLifeState = world?.lifeState?.current ?? world?.lifeState ?? "Stable";

  return Response.json({
    goal: { ...goal, signals: goal.nature === "habitual_cadence" ? normalizedSignals : goal.signals },
    stats,
    consistencyPercent: goal.nature === "habitual_cadence" ? weightedConsistency : stats?.deliverableProgressPercent ?? 0,
    signalBreakdown,
    rhythm14Days,
    tasks: linkedTasks || [],
    tasksByMilestone,
    explanation: {
      summary:
        goal.nature === "habitual_cadence"
          ? `${weightedConsistency}% consistency across ${signalBreakdown.length} signals over the last 14 days.`
          : stats
            ? `Progress ${stats.deliverableProgressPercent ?? 0}%, load ${canonicalScore}% (${canonicalBand.toLowerCase()}).`
            : "No stats computed yet.",
      state: stats?.state ?? "on_track",
      last14Days: trailingDates,
    },
    pressure: {
      score: canonicalScore,
      normalizedScore: Number((canonicalScore / 100).toFixed(4)),
      status: canonicalBand,
      habitMetrics: stats?.habitMetrics ?? null,
      deliverableMetrics: stats?.deliverableMetrics ?? null,
    },
    globalLoad: world?.goalPressure ?? null,
    lifeState: currentLifeState,
  });
}

async function handleGoalUpdate(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const { id } = await context.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return Response.json({ error: "Invalid goal ID" }, { status: 400 });
  }

  const body: any = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const allowedUpdates: Partial<CreateGoalInput> = {};
  if (typeof body.title === "string") allowedUpdates.title = body.title.trim();
  if (typeof body.description === "string") allowedUpdates.description = body.description;
  if (body.nature === "finite_deliverable" || body.nature === "habitual_cadence") {
    allowedUpdates.nature = body.nature;
  }
  if (["1 Month", "3 Months", "6 Months", "1 Year", "Custom"].includes(body.horizon)) {
    allowedUpdates.horizon = body.horizon;
  }
  if (["identity", "performance", "maintenance"].includes(body.type)) {
    allowedUpdates.type = body.type;
  }
  if (["daily", "weekly", "flexible"].includes(body.cadence)) {
    allowedUpdates.cadence = body.cadence;
  }
  if (["active", "proposed", "archived", "completed"].includes(body.status)) {
    allowedUpdates.status = body.status;
  }
  if (typeof body.definitionOfDone === "string") {
    allowedUpdates.definitionOfDone = body.definitionOfDone;
  }
  if (body.targetCompletionDate !== undefined) {
    allowedUpdates.targetCompletionDate = body.targetCompletionDate;
  }
  if (Array.isArray(body.milestones)) {
    allowedUpdates.milestones = body.milestones;
  }
  if (typeof body.deliverableProgressPercent === "number") {
    allowedUpdates.deliverableProgressPercent = Math.max(
      0,
      Math.min(100, body.deliverableProgressPercent)
    );
  }
  if (Array.isArray(body.signals)) {
    const cleaned = body.signals
      .filter((s: any) => s && typeof s.key === "string" && s.key.trim())
      .map((s: any) => {
        const canonical = resolveCanonicalSignalKey(s.key.trim());
        const rawDays = Number(s.targetDaysPerWeek);
        return {
          key: canonical,
          weight: typeof s.weight === "number" && s.weight > 0 ? s.weight : 25,
          direction: (s.direction === "lower_better" ? "lower_better" : "higher_better") as "higher_better" | "lower_better",
          targetDaysPerWeek:
            Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 7
              ? Math.round(rawDays)
              : getDefaultTargetDaysPerWeek(canonical),
        };
      });
    allowedUpdates.signals = normalizeSignalWeights(cleaned);
  }
  if (body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)) {
    allowedUpdates.rules = body.rules;
  }

  if (Object.keys(allowedUpdates).length === 0) {
    return Response.json({ error: "No valid goal fields provided for update" }, { status: 400 });
  }

  await connectDB();

  const expectedVersion =
    typeof body.expectedVersion === "number" ? body.expectedVersion : undefined;
  const clientMutationId =
    typeof body.clientMutationId === "string" ? body.clientMutationId : undefined;

  const result = await goalEngine.updateGoal(
    userId,
    id,
    allowedUpdates,
    expectedVersion,
    { clientMutationId }
  );

  if (!result.success) {
    return Response.json(
      { error: result.error, code: (result as any).code },
      { status: result.statusCode || 400 }
    );
  }

  return Response.json({
    success: true,
    goal: result.goal,
    version: result.newVersion,
  });
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleGoalUpdate(req, context);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleGoalUpdate(req, context);
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const { id } = await context.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return Response.json({ error: "Invalid goal ID" }, { status: 400 });
  }

  const body: any = await req.json().catch(() => ({}));
  const expectedVersion =
    typeof body?.expectedVersion === "number" ? body.expectedVersion : undefined;
  const clientMutationId =
    typeof body?.clientMutationId === "string" ? body.clientMutationId : undefined;
  const reason = typeof body?.reason === "string" ? body.reason : undefined;

  await connectDB();

  const execRes = await executeRouteMutation({
    userId,
    domain: "productivity",
    actionType: "delete_goal",
    targetEntityId: id,
    payload: {
      goalId: id,
      expectedVersion,
      clientMutationId,
      reason,
    },
    rationale: reason || "User deleted goal via /api/goals/[id]",
    req,
  });

  if (!execRes.success) {
    return Response.json(
      { error: execRes.error || "Failed to delete goal" },
      { status: 400 }
    );
  }

  return Response.json({ success: true, data: execRes.data });
}
