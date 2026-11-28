import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { LifeEraModel } from "@/server/db/models/LifeEraModel";
import { StateHistoryModel } from "@/server/db/models/StateHistoryModel";
import { lifeEraEngine } from "@life-os/execution-kernel";

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const [persistedEras, blocks] = await Promise.all([
    LifeEraModel.find({ userId }).sort({ fromDate: 1 }).lean(),
    StateHistoryModel.find({ userId }).sort({ startDate: 1 }).lean(),
  ]);

  const timeline = blocks.map((b: any) => ({
    ...b,
    _id: String(b._id),
    phase: b.state,
    isCurrent: !b.endDate,
  }));

  if (persistedEras.length > 0) {
    return NextResponse.json({ eras: persistedEras, timeline });
  }

  const computedEras = lifeEraEngine.segment(
    blocks.map((b: any) => ({
      state: b.state,
      startDate: b.startDate,
      endDate: b.endDate,
      durationDays: b.durationDays,
      confidence: b.confidence,
      avgCapacity: b.avgCapacity ?? null,
      avgStrain: b.avgStrain ?? null,
      avgSleepRecovery: b.avgSleepRecovery ?? null,
      avgExecutionVelocity: b.avgExecutionVelocity ?? null,
      avgMood: b.avgMood ?? null,
      reason: b.reason ?? "",
    }))
  );

  return NextResponse.json({ eras: computedEras, timeline });
}
