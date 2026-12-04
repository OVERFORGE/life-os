import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";

type RouteParams = { params: Promise<{ id: string }> };

// POST /api/admin/simulation/[id]/replay
export async function POST(_req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id } = await props.params;
    const simConn = await connectSimDB();
    const report = await LongitudinalRunOrchestrator.replayRun(simConn, id);
    return NextResponse.json({ replay: report });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
