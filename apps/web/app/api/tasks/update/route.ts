import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { updateTask } from "@/features/tasks/engine/taskEngine";
import { User } from "@/server/db/models/User";
import { validateAndNormalizeTaskUpdate } from "@life-os/execution-kernel";

async function handler(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await connectDB();
  const userId = (session.user as any).id;
  const { taskId, updateSeries = false, ...updates } = await req.json();

  if (!taskId) return NextResponse.json({ error: "taskId required" }, { status: 400 });

  const user = await User.findById(userId).select("settings").lean();
  const timezone =
    req.headers.get("x-timezone") ||
    updates?.timezone ||
    (user as any)?.settings?.timezone ||
    "UTC";

  const validation = validateAndNormalizeTaskUpdate(updates, { timezone });
  if (!validation.valid) {
    return NextResponse.json(
      { success: false, error: validation.errors.join(" ") },
      { status: 400 }
    );
  }

  const normalized = validation.data;
  const result = await updateTask(
    userId,
    taskId,
    {
      ...normalized,
      dueTime: normalized.dueTime ?? undefined,
      goalId: normalized.goalId ?? undefined,
      recurring: normalized.recurring === null ? null : (normalized.recurring ?? undefined),
      updateSeries: Boolean(updateSeries),
    } as any
  );
  return NextResponse.json(result);
}

export const PATCH = handler;
export const POST = handler;
