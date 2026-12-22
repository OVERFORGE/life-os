import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/adminAuth";
import { connectSimDB, bindSimModels } from "@/simulation/db/simConnection";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Math.min(50, Math.max(1, Number(searchParams.get("limit") || 20)));
    const runIdA = searchParams.get("runA");
    const runIdB = searchParams.get("runB");

    const simConn = await connectSimDB();
    const models = bindSimModels(simConn);

    const runs = await models.SimulationRun.find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const personas = await models.SimulationPersona.find({})
      .select("personaId name archetype")
      .lean()
      .catch(() => []);
    const personaMap = new Map(personas.map((p: any) => [String(p.personaId || p._id), p]));

    const enrichedRuns = runs.map((r: any) => {
      const persona = personaMap.get(String(r.personaId));
      return {
        runUid: r.runUid,
        personaId: r.personaId,
        personaName: persona?.name || r.personaId || "Unknown Persona",
        status: r.status,
        tick: r.tick ?? 0,
        currentDay: r.currentDay ?? 0,
        runHash: r.runHash || null,
        createdAt: r.createdAt,
        completedAt: r.completedAt || null,
        error: r.error || null,
      };
    });

    let comparison: any = null;
    if (runIdA && runIdB) {
      const [snapsA, snapsB] = await Promise.all([
        models.SimulationDaySnapshot.find({ runUid: runIdA }).sort({ day: 1 }).lean(),
        models.SimulationDaySnapshot.find({ runUid: runIdB }).sort({ day: 1 }).lean(),
      ]);

      const runA: any = enrichedRuns.find((r: any) => r.runUid === runIdA) || { runUid: runIdA };
      const runB: any = enrichedRuns.find((r: any) => r.runUid === runIdB) || { runUid: runIdB };
      const hashMatch = Boolean(runA.runHash && runB.runHash && runA.runHash === runB.runHash);

      comparison = {
        runA,
        runB,
        snapshotCountA: snapsA.length,
        snapshotCountB: snapsB.length,
        hashMatch,
        dayDelta: Math.abs((snapsA.length || 0) - (snapsB.length || 0)),
      };
    }

    return NextResponse.json({
      source: "lifeos_simulation",
      runs: enrichedRuns,
      comparison,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        source: "lifeos_simulation",
        runs: [],
        comparison: null,
        error: err?.message || "Simulation database unavailable",
      },
      { status: 503 }
    );
  }
}
