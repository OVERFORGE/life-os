import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { executeRouteMutation } from "@/server/kernel/routeMutationHelper";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  await connectDB();

  const res = await executeRouteMutation({
    userId: String(session.user.id),
    domain: "productivity",
    actionType: "discard_goal_proposal",
    payload: { proposalId: id },
    targetEntityId: id,
    rationale: "User discarded goal proposal via UI",
    req,
  });

  if (!res.success) {
    return Response.json({ ok: false, error: res.error || "Failed to discard goal proposal" }, { status: 400 });
  }

  return Response.json({ ok: true, data: res.data ?? res });
}
