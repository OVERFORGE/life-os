import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { StateHistoryModel } from "@/server/db/models/StateHistoryModel";
import { PhaseHistory } from "@/features/insights/models/PhaseHistory";

const LEGACY_PHASE_MAP: Record<string, string> = {
  grind: "FocusedExecution",
  balanced: "Stable",
  slump: "Stagnant",
  drifting: "Stagnant",
  burnout: "Burnout",
  recovery: "Recovery",
};

function daysBetween(a: string, b: string) {
  const d1 = new Date(a);
  const d2 = new Date(b);
  const diff = Math.abs(d2.getTime() - d1.getTime());
  return Math.max(1, Math.ceil(diff / (1000 * 60 * 60 * 24)));
}

export async function GET() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const blocks = await StateHistoryModel.find({ userId }).sort({ startDate: 1 }).lean();
  const today = new Date().toISOString().slice(0, 10);

  if (blocks.length > 0) {
    const timeline = blocks.map((b: any) => {
      const strain = b.avgStrain ?? 0.4;
      const riskLevel = strain > 0.8 ? "high" : strain > 0.6 ? "medium" : "low";
      return {
        ...b,
        _id: String(b._id),
        phase: b.state,
        durationDays: b.durationDays || daysBetween(b.startDate, b.endDate || today),
        isCurrent: !b.endDate,
        riskLevel,
        intelligence: {
          summary: b.reason || `Canonical ${b.state} block`,
          scores: {
            energy: b.avgCapacity ?? 0.5,
            stress: b.avgStrain ?? 0.4,
            sleep: b.avgSleepRecovery ?? 0.5,
            mood: b.avgMood ?? 0.5,
            load: strain,
            stability: b.confidence ?? 0.5,
          },
        },
      };
    });
    return NextResponse.json({ timeline });
  }

  // Read-only fallback for unmigrated legacy PhaseHistory
  const legacyPhases = await PhaseHistory.find({ userId }).sort({ startDate: 1 }).lean();
  const timeline = legacyPhases.map((p: any) => {
    const mappedState = LEGACY_PHASE_MAP[String(p.phase || "").toLowerCase()] || "Stable";
    const load = p.snapshot?.stress ?? 0.4;
    const riskLevel = load > 0.8 ? "high" : load > 0.6 ? "medium" : "low";
    return {
      ...p,
      _id: String(p._id),
      phase: mappedState,
      state: mappedState,
      origin: "migrated_legacy_phase",
      durationDays: daysBetween(p.startDate, p.endDate || today),
      isCurrent: !p.endDate,
      riskLevel,
      intelligence: {
        summary: p.reason || `Migrated legacy ${p.phase} phase`,
        scores: {
          energy: p.snapshot?.energy ?? 0.5,
          stress: p.snapshot?.stress ?? 0.4,
          sleep: p.snapshot?.sleep ?? 0.5,
          mood: p.snapshot?.mood ?? 0.5,
          load,
          stability: 0.5,
        },
      },
    };
  });

  return NextResponse.json({ timeline });
}
