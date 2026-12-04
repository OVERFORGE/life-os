import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { bindSimModels, connectSimDB } from "@/simulation/db/simConnection";
import { LongitudinalRunOrchestrator } from "@/simulation/orchestrators/longitudinalRunOrchestrator";
import { serializeRun } from "./serializeRun";

// GET /api/admin/simulation — List simulation runs from dedicated simulation DB
export async function GET() {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const simConn = await connectSimDB();
    const { SimulationRun } = bindSimModels(simConn);
    const docs = await SimulationRun.find().sort({ createdAt: -1 }).lean();
    return NextResponse.json({ runs: docs.map(serializeRun) });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}

// POST /api/admin/simulation — Create a new longitudinal simulation run
export async function POST(req: NextRequest) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;
  try {
    const simConn = await connectSimDB();
    const body = await req.json();
    const {
      personaId,
      seed = 42,
      startDate,
      timezone,
      durationDays,
      mode = "full_pipeline",
      disruptionProfile,
      autoStart = false,
      maxDaysPerChunk,
    } = body;

    if (!personaId) {
      return NextResponse.json({ error: "personaId is required." }, { status: 400 });
    }

    let doc = await LongitudinalRunOrchestrator.createRun(simConn, {
      personaId,
      seed,
      startDate,
      timezone,
      durationDays: durationDays ?? body.configuration?.totalDays ?? 7,
      mode,
      disruptionProfile,
    });

    if (autoStart) {
      doc = await LongitudinalRunOrchestrator.startRun(simConn, doc.runUid, { maxDaysPerChunk });
    }

    return NextResponse.json({ run: serializeRun(doc) }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error";
    const status = msg.includes("not found") ? 404 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
