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

  const rawEras =
    persistedEras.length > 0
      ? persistedEras
      : lifeEraEngine.segment(
          blocks.map((b: any) => ({
            state: b.state,
            startDate: b.startDate,
            endDate: b.endDate,
            durationDays: b.durationDays,
            contextMode: b.contextMode ?? null,
            confidence: b.confidence,
            avgCapacity: b.avgCapacity ?? null,
            avgStrain: b.avgStrain ?? null,
            avgSleepRecovery: b.avgSleepRecovery ?? null,
            avgExecutionVelocity: b.avgExecutionVelocity ?? null,
            avgMood: b.avgMood ?? null,
            pendingCandidateState: b.pendingCandidateState ?? null,
            pendingDays: b.pendingDays ?? 0,
            lastCommittedScore: b.lastCommittedScore ?? 0,
            reason: b.reason ?? "",
          }))
        );

  const eras = rawEras.map((e: any) => {
    const eraId = e.eraId || e.id || String(e._id || "");
    const fromDate = e.fromDate || e.from;
    const toDate = e.toDate ?? e.to ?? null;
    const dominantState = e.dominantState || e.dominantPhase;
    const narrative = e.narrative ?? {
      title: e.title || "Untitled Era",
      subtitle: e.subtitle || "",
      theme: e.theme || "",
      story: e.story || "",
      risks: e.risks || [],
      opportunities: e.opportunities || [],
    };
    const matchingBlocks =
      Array.isArray(e.phases) && e.phases.length > 0
        ? e.phases
        : timeline.filter(
            (b: any) =>
              b.startDate >= fromDate && (!toDate || b.startDate <= toDate)
          );

    return {
      ...e,
      eraId,
      fromDate,
      toDate,
      dominantState,
      title: e.title || narrative.title,
      subtitle: e.subtitle || narrative.subtitle,
      theme: e.theme || narrative.theme,
      story: e.story || narrative.story,
      // Backward-compatible legacy UI aliases
      id: eraId,
      from: fromDate,
      to: toDate,
      dominantPhase: dominantState,
      narrative,
      phases: matchingBlocks,
    };
  });

  return NextResponse.json({ eras, timeline });
}
