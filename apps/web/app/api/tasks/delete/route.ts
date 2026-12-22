import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { executeRouteMutation } from "@/server/kernel/routeMutationHelper";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await connectDB();
  const userId = (session.user as any).id;
  const { taskId, deleteSeries = false } = await req.json();

  if (!taskId) return NextResponse.json({ error: "taskId required" }, { status: 400 });

  const execRes = await executeRouteMutation({
    userId,
    domain: "productivity",
    actionType: "delete_task",
    targetEntityId: String(taskId),
    payload: {
      taskId: String(taskId),
      deleteSeries: Boolean(deleteSeries),
    },
    rationale: "User task deletion via /api/tasks/delete",
    req,
  });
  if (!execRes.success) {
    return NextResponse.json(
      { success: false, error: execRes.error || "Failed to delete task" },
      { status: 400 }
    );
  }
  return NextResponse.json(execRes.data || { success: true, taskId });
}
