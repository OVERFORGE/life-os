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

  return Response.json({
    ok: true,
    context: {
      lifeState: world?.lifeState ?? null,
      capacity: world?.capacity ?? null,
      demand: world?.demand ?? null,
      sleepRecovery: world?.sleepRecovery ?? null,
      cognitiveState: world?.cognitiveState ?? null,
      goalPressure: world?.goalPressure ?? null,
      telemetryQuality: world?.telemetryQuality ?? null,
    },
  });
}
