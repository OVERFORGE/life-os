import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { createTask } from "@/features/tasks/engine/taskEngine";
import { User } from "@/server/db/models/User";
import { validateAndNormalizeTaskCreate } from "@life-os/execution-kernel";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await connectDB();
  const userId = (session.user as any).id;
  const body = await req.json();

  const user = await User.findById(userId).select("settings").lean();
  const timezone =
    req.headers.get("x-timezone") ||
    body?.timezone ||
    (user as any)?.settings?.timezone ||
    "UTC";

  const validation = validateAndNormalizeTaskCreate(body, {
    timezone,
    explicitPriorityProvided: Boolean(body?.priority),
  });
  if (!validation.valid) {
    return NextResponse.json(
      { success: false, error: validation.errors.join(" ") },
      { status: 400 }
    );
  }

  const normalized = validation.data;
  const result = await createTask(
    userId,
    {
      ...normalized,
      dueTime: normalized.dueTime ?? undefined,
      goalId: normalized.goalId ?? undefined,
      parentTaskId: normalized.parentTaskId ?? undefined,
      recurring: normalized.recurring ?? undefined,
    },
    timezone
  );
  return NextResponse.json(result);
}
