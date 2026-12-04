import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";

// GET /api/admin/simulation/compare-runs?runA=...&runB=...
export async function GET(req: NextRequest) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { searchParams } = new URL(req.url);
    const runA = searchParams.get("runA");
    const runB = searchParams.get("runB");
    if (!runA || !runB) {
      return NextResponse.json({ error: "runA and runB query params are required" }, { status: 400 });
    }
    const simConn = await connectSimDB();
    const comparison = await LongitudinalRunOrchestrator.compareRuns(simConn, runA, runB);
    return NextResponse.json({ comparison });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
