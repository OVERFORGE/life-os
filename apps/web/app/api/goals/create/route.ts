import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { evaluateGoal } from "@/features/goals/engine/evaluateGoal";
import { executeRouteMutation } from "@/server/kernel/routeMutationHelper";

export async function POST(req: Request) {
  const session = await getAuthSession();

  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();

  await connectDB();

  const execRes = await executeRouteMutation({
    userId: String(session.user.id),
    domain: "productivity",
    actionType: "create_goal",
    payload: body,
    rationale: "User goal creation via /api/goals/create",
    req,
  });

  const result = execRes.data || { success: execRes.success, goal: null };

  if (!execRes.success || !result.goal) {
    return Response.json({ error: execRes.error || "Failed to create goal" }, { status: execRes.success ? 500 : 400 });
  }

  try {
    await evaluateGoal({
      goal: result.goal,
      userId: session.user.id,
    });
  } catch (evalErr) {
    console.error("evaluateGoal background error:", evalErr);
  }

  return Response.json(
    {
      ok: true,
      id: result.goal._id,
      goal: result.goal,
      version: result.newVersion,
    },
    { status: 201 }
  );
}
