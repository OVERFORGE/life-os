import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { bindSimModels, connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";
import { serializeRun } from "../serializeRun";
import mongoose from "mongoose";

type RouteParams = { params: Promise<{ id: string }> };

// GET /api/admin/simulation/[id]
export async function GET(_req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id } = await props.params;
    const simConn = await connectSimDB();
    const { SimulationRun, SimulationDaySnapshot } = bindSimModels(simConn);

    const query: Record<string, unknown> = mongoose.Types.ObjectId.isValid(id)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(id) }, { runUid: id }] }
      : { runUid: id };

    const doc = await SimulationRun.findOne(query).lean() as any;
    if (!doc) {
      return NextResponse.json({ error: "Simulation run not found" }, { status: 404 });
    }

    const daySummaries = await SimulationDaySnapshot.find({ runUid: doc.runUid })
      .select("dayIndex date mode canonicalDayHash cumulativeHash anomalies outboxStats durationMs")
      .sort({ dayIndex: 1 })
      .lean();

    return NextResponse.json({ run: serializeRun(doc), daySummaries });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}

// DELETE /api/admin/simulation/[id]
export async function DELETE(_req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const { id } = await props.params;
    const simConn = await connectSimDB();
    const result = await LongitudinalRunOrchestrator.deleteRun(simConn, id);
    return NextResponse.json({ deleted: true, cleanup: result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
