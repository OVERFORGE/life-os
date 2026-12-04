import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";

type RouteParams = { params: Promise<{ id: string }> };

// GET /api/admin/simulation/[id]/compare?from=1&to=15
export async function GET(req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id } = await props.params;
    const { searchParams } = new URL(req.url);
    const fromDay = Number(searchParams.get("from") ?? 1);
    const toDay = Number(searchParams.get("to") ?? 2);
    if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay < 1 || toDay < 1) {
      return NextResponse.json({ error: "from and to must be positive integers" }, { status: 400 });
    }

    const simConn = await connectSimDB();
    const comparison = await LongitudinalRunOrchestrator.compareDays(simConn, id, fromDay, toDay);
    return NextResponse.json({ comparison });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
