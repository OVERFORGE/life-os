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
    const surface = searchParams.get("surface");
    const status = searchParams.get("status");
    const routingStrategy = searchParams.get("routingStrategy");
    const userId = searchParams.get("userId")?.trim();
    const conversationId = searchParams.get("conversationId")?.trim();
    const errorCode = searchParams.get("errorCode")?.trim();
    const component = searchParams.get("component")?.trim();
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const q = searchParams.get("q")?.trim();

    const page = Math.max(1, Number(searchParams.get("page") || 1));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 40)));
    const skip = (page - 1) * limit;

    const filter: Record<string, any> = {};
    if (environment && environment !== "ALL") filter.environment = environment;
    if (surface && surface !== "ALL") filter.surface = surface;
    if (status && status !== "ALL") filter.status = status;
    if (routingStrategy && routingStrategy !== "ALL") filter.routingStrategy = routingStrategy;
    if (userId) filter.userId = userId;
    if (conversationId) filter.conversationId = conversationId;
    if (errorCode) {
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [{ errorCode }, { "steps.errorCode": errorCode }],
      });
    }
    if (component) {
      filter["steps.component"] = { $regex: component, $options: "i" };
    }
    if (from || to) {
      const range: Record<string, Date> = {};
      if (from) {
        const d = new Date(from);
        if (!Number.isNaN(d.getTime())) range.$gte = d;
      }
      if (to) {
        const d = new Date(to);
        if (!Number.isNaN(d.getTime())) range.$lte = d;
      }
      if (Object.keys(range).length > 0) filter.startedAt = range;
    }
    if (q) {
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { traceId: { $regex: q, $options: "i" } },
          { requestId: { $regex: q, $options: "i" } },
          { executionId: { $regex: q, $options: "i" } },
          { userId: { $regex: q, $options: "i" } },
          { errorCode: { $regex: q, $options: "i" } },
          { userMessagePreview: { $regex: q, $options: "i" } },
        ],
      });
    }

    const [traces, total] = await Promise.all([
      ExecutionTraceRecordModel.find(filter)
        .sort({ startedAt: -1 })
        .skip(skip)
        .limit(limit)
        .select(
          "traceId parentTraceId requestId executionId conversationId userId environment schemaVersion surface status routingStrategy terminationReason errorCode startedAt endedAt durationMs userMessagePreview finalResponsePreview kernelActionIds outboxEventIds langsmithRunId langsmithUrl"
        )
        .lean(),
      ExecutionTraceRecordModel.countDocuments(filter),
    ]);

    const traceIds = traces.map((t: any) => t.traceId);
    const stepCountDocs = traceIds.length
      ? await ExecutionTraceRecordModel.aggregate([
          { $match: { traceId: { $in: traceIds } } },
          {
            $project: {
              traceId: 1,
              stepCount: { $size: { $ifNull: ["$steps", []] } },
              llmCallCount: { $size: { $ifNull: ["$llmCalls", []] } },
              failedStepCount: {
                $size: {
                  $filter: {
                    input: { $ifNull: ["$steps", []] },
                    as: "s",
                    cond: { $eq: ["$$s.status", "FAILED"] },
                  },
                },
              },
            },
          },
        ])
      : [];
    const countsByTrace = new Map(stepCountDocs.map((d: any) => [d.traceId, d]));

    return NextResponse.json({
      traces: traces.map((t: any) => ({
        ...t,
        stepCount: countsByTrace.get(t.traceId)?.stepCount ?? 0,
        llmCallCount: countsByTrace.get(t.traceId)?.llmCallCount ?? 0,
        failedStepCount: countsByTrace.get(t.traceId)?.failedStepCount ?? 0,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load observability traces" },
      { status: 500 }
    );
  }
}
