import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";

type RouteParams = { params: Promise<{ id: string; day: string }> };

// GET /api/admin/simulation/[id]/days/[day]
export async function GET(_req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id, day } = await props.params;
    const dayIndex = Number(day);
    if (!Number.isInteger(dayIndex) || dayIndex < 1) {
      return NextResponse.json({ error: "Invalid day index" }, { status: 400 });
    }
    const simConn = await connectSimDB();
    const snapshot = await LongitudinalRunOrchestrator.getDaySnapshot(simConn, id, dayIndex);
    if (!snapshot) {
      return NextResponse.json({ error: `Day ${dayIndex} snapshot not found` }, { status: 404 });
    }
    return NextResponse.json({ snapshot });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}
