import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";
import { serializeRun } from "../../serializeRun";

type RouteParams = { params: Promise<{ id: string }> };

// POST /api/admin/simulation/[id]/resume
export async function POST(req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id } = await props.params;
    const body = await req.json().catch(() => ({}));
    const simConn = await connectSimDB();
    const doc = await LongitudinalRunOrchestrator.resumeRun(simConn, id, {
      maxDaysPerChunk: body.maxDaysPerChunk,
    });
    return NextResponse.json({ run: serializeRun(doc) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
