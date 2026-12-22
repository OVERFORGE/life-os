import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { requireAdminSession } from "@/lib/adminAuth";
import { ExecutionTraceRecordModel } from "@/server/db/models/ExecutionTraceRecordModel";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const environment = searchParams.get("environment");
    const windowHours = Math.min(720, Math.max(1, Number(searchParams.get("windowHours") || 168)));
    const since = new Date(Date.now() - windowHours * 3600_000);

    const match: Record<string, any> = {
      startedAt: { $gte: since },
      $or: [{ status: "FAILED" }, { "steps.status": "FAILED" }],
    };
    if (environment && environment !== "ALL") {
      match.environment = environment;
    }

    const [grouped, recent] = await Promise.all([
      ExecutionTraceRecordModel.aggregate([
        { $match: match },
        { $unwind: { path: "$steps", preserveNullAndEmptyArrays: true } },
        {
          $match: {
            $or: [{ "steps.status": "FAILED" }, { status: "FAILED" }],
          },
        },
        {
          $group: {
            _id: {
              component: { $ifNull: ["$steps.component", "unknown"] },
              operation: { $ifNull: ["$steps.operation", "unknown"] },
              errorCode: { $ifNull: ["$steps.errorCode", { $ifNull: ["$errorCode", "UNCLASSIFIED"] }] },
            },
            count: { $sum: 1 },
            lastSeenAt: { $max: "$startedAt" },
            sampleTraceId: { $first: "$traceId" },
            sampleError: { $first: { $ifNull: ["$steps.error", "$terminationReason"] } },
          },
        },
        { $sort: { count: -1, lastSeenAt: -1 } },
        { $limit: 50 },
      ]),
      ExecutionTraceRecordModel.find(match)
        .sort({ startedAt: -1 })
        .limit(30)
        .select("traceId executionId surface status errorCode terminationReason startedAt durationMs userMessagePreview environment")
        .lean(),
    ]);

    return NextResponse.json({
      windowHours,
      totalFailedTraces: recent.length,
      groups: grouped.map((g: any) => ({
        component: g._id.component,
        operation: g._id.operation,
        errorCode: g._id.errorCode,
        count: g.count,
        lastSeenAt: g.lastSeenAt,
        sampleTraceId: g.sampleTraceId,
        sampleError: g.sampleError,
      })),
      recent,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load observability errors" },
      { status: 500 }
    );
  }
}
