import { connectDB } from "@/server/db/connect";
import { Goal } from "@/features/goals/models/Goal";
import { Task } from "@/server/db/models/Task";
import { GoalStatsModel } from "@/server/db/models/GoalStatsModel";
import { goalEngine, type CreateGoalInput } from "@/features/goals/engine/goalEngine";
import { getAuthSession } from "@/lib/auth";
import { executeRouteMutation } from "@/server/kernel/routeMutationHelper";
import {
  LifeOSApplication,
  classifyPressureBand100,
  normalizePressureScore100,
} from "@life-os/execution-kernel";
import mongoose from "mongoose";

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

  const goal: any = await Goal.findOne({ _id: id, userId }).lean();
  if (!goal) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const [stats, world, linkedTasks]: any = await Promise.all([
    GoalStatsModel.findOne({ goalId: String(goal._id) }).lean(),
    LifeOSApplication.world.getWorld(userId),
    Task.find({ userId, goalId: goal._id, status: { $nin: ["deleted", "archived"] } })
      .sort({ dueDate: 1, dueTime: 1 })
      .lean(),
  ]);

  const tasksByMilestone: Record<string, any[]> = {};
  for (const t of linkedTasks || []) {
    const key = t.milestoneId ? String(t.milestoneId) : "_unassigned";
    if (!tasksByMilestone[key]) tasksByMilestone[key] = [];
    tasksByMilestone[key].push(t);
  }

  const canonicalScore = normalizePressureScore100(stats?.pressureScore, stats?.normalizedPressure);
  const canonicalBand = classifyPressureBand100(canonicalScore);
  const currentLifeState = world?.lifeState?.current ?? world?.lifeState ?? "Stable";

  return Response.json({
    goal,
    stats,
    tasks: linkedTasks || [],
    tasksByMilestone,
    explanation: {
      summary: stats
        ? `Progress ${stats.deliverableProgressPercent ?? stats.currentScore ?? 0}%, load ${canonicalScore}% (${canonicalBand.toLowerCase()})`
        : "No stats computed yet",
      state: stats?.state ?? "on_track",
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
    allowedUpdates.signals = body.signals
      .filter((s: any) => s && typeof s.key === "string" && s.key.trim())
      .map((s: any) => ({
        key: s.key.trim(),
        weight: typeof s.weight === "number" ? Math.max(1, Math.min(100, s.weight)) : 25,
        direction: s.direction === "lower_better" ? "lower_better" : "higher_better",
      }));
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
    payload: { goalId: id, expectedVersion, clientMutationId, reason },
    rationale: "User goal archival via DELETE /api/goals/[id]",
    req,
  });

  const result = execRes.data || { success: execRes.success, error: execRes.error };
  if (!execRes.success || !result.success) {
    return Response.json(
      { error: result.error || execRes.error, code: (result as any).code },
      { status: result.statusCode || (execRes.success ? 404 : 400) }
    );
  }

  return Response.json({
    success: true,
    goal: result.goal,
    version: result.newVersion,
  });
}
