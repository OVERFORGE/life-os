import { requireAdminSession } from "@/lib/adminAuth";
import { NextResponse } from "next/server";
import { bindSimModels, connectSimDB } from "@/simulation/db/simConnection";

// GET /api/admin/overview — Live Simulation Lab DB overview (no mocked metrics)
export async function GET() {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;

  try {
    const simConn = await connectSimDB();
    const { SimulationPersona, SimulationRun, SimulationDaySnapshot } = bindSimModels(simConn);

    const [
      totalPersonas,
      activePersonas,
      totalRuns,
      activeRuns,
      completedRuns,
      totalDaySnapshots,
      latestRuns,
    ] = await Promise.all([
      SimulationPersona.countDocuments({ isDeleted: { $ne: true } }),
      SimulationPersona.countDocuments({ isDeleted: { $ne: true }, isActive: true }),
      SimulationRun.countDocuments({}),
      SimulationRun.countDocuments({ status: { $in: ["RUNNING", "PAUSED"] } }),
      SimulationRun.countDocuments({ status: "COMPLETED" }),
      SimulationDaySnapshot.countDocuments({}),
      SimulationRun.find({})
        .select("runUid status mode currentDay durationDays seed startDate timezone runHash context.personaName context.personaCode createdAt")
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    return NextResponse.json({
      metrics: {
        totalPersonas,
        activePersonas,
        totalRuns,
        activeRuns,
        completedRuns,
        totalDaySnapshots,
        kernelVersion: "v1.1.0-canonical",
        generatorVersion: "sim-gen-v1.1",
        simulationDbName: "lifeos_simulation",
      },
      latestRuns: (latestRuns as any[]).map((r) => ({
        id: r._id?.toString(),
        runUid: r.runUid,
        status: r.status,
        mode: r.mode ?? "full_pipeline",
        currentDay: r.currentDay ?? 0,
        durationDays: r.durationDays ?? 1,
        seed: r.seed ?? 42,
        startDate: r.startDate ?? null,
        timezone: r.timezone ?? "UTC",
        runHash: r.runHash ?? null,
        personaName: r.context?.personaName ?? "Unknown",
        personaCode: r.context?.personaCode ?? "",
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load admin overview" },
      { status: 500 }
    );
  }
}
