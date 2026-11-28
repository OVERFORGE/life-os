import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { LifeOSApplication } from "@life-os/execution-kernel";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const world: any = await LifeOSApplication.world.getWorld(userId);
  const currentLifeState = world?.lifeState?.current ?? world?.lifeState ?? "InsufficientData";

  return Response.json({
    ok: true,
    insight: {
      phase: currentLifeState,
      confidence: world?.lifeState?.confidence ?? world?.confidence ?? 0,
      capacity: world?.capacity ?? null,
      demand: world?.demand ?? null,
      sleepRecovery: world?.sleepRecovery ?? null,
      goalPressure: world?.goalPressure ?? null,
      cognitiveState: world?.cognitiveState ?? null,
      insights: world?.insights ?? [],
    },
  });
}
