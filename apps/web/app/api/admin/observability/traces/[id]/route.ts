import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { requireAdminSession } from "@/lib/adminAuth";
import { ExecutionTraceRecordModel } from "@/server/db/models/ExecutionTraceRecordModel";
import { ExecutionWorkspaceModel } from "@/server/db/models/ExecutionWorkspaceModel";
import { ActionAuditRecordModel } from "@/server/db/models/ActionAuditRecordModel";
import { ExecutionEventRecordModel } from "@/server/db/models/ExecutionEventRecordModel";
import { ExecutionEvidenceRecordModel } from "@/server/db/models/ExecutionEvidenceRecordModel";
import { OutboxEventModel } from "@/server/db/models/OutboxEventModel";
import { MutationReceiptModel } from "@/server/db/models/MutationReceiptModel";
import { ConsumerProcessingLedgerModel } from "@/server/db/models/ConsumerProcessingLedgerModel";
import { PendingApprovalModel } from "@/server/db/models/PendingApprovalModel";
import { PersonalMemory } from "@/server/db/models/PersonalMemory";
import {
  buildDeterministicRca,
  sanitizeTracePayload,
} from "@/features/admin/observability/traceSanitizer";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, props: RouteParams) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  try {
    await connectDB();
    const { id } = await props.params;

    const trace = (await ExecutionTraceRecordModel.findOne({
      $or: [{ traceId: id }, { executionId: id }, { requestId: id }],
    }).lean()) as any;

    if (!trace) {
      return NextResponse.json({ error: "Trace not found" }, { status: 404 });
    }

    const outboxQuery = {
      $or: [
        { "metadata.traceId": trace.traceId },
        { "metadata.executionId": trace.executionId },
        ...(trace.outboxEventIds?.length ? [{ eventId: { $in: trace.outboxEventIds } }] : []),
      ],
    };

    const [
      workspace,
      audits,
      events,
      evidence,
      outboxEvents,
      linkedTraces,
      pendingApprovals,
      memorySnapshots,
    ] = await Promise.all([
      ExecutionWorkspaceModel.findOne({ executionId: trace.executionId }).lean(),
      ActionAuditRecordModel.find({
        $or: [
          { executionId: trace.executionId },
          ...(trace.kernelActionIds?.length ? [{ actionId: { $in: trace.kernelActionIds } }] : []),
        ],
      })
        .sort({ timestamp: 1 })
        .limit(100)
        .lean(),
      ExecutionEventRecordModel.find({ executionId: trace.executionId })
        .sort({ seq: 1 })
        .limit(200)
        .lean(),
      ExecutionEvidenceRecordModel.find({ executionId: trace.executionId })
        .sort({ observedAt: 1 })
        .limit(100)
        .lean(),
      OutboxEventModel.find(outboxQuery)
        .sort({ recordedAt: 1 })
        .limit(100)
        .lean(),
      ExecutionTraceRecordModel.find({ parentTraceId: trace.traceId })
        .sort({ startedAt: 1 })
        .limit(50)
        .select("traceId surface status terminationReason errorCode startedAt durationMs steps")
        .lean(),
      PendingApprovalModel.find({
        $or: [
          { executionId: trace.executionId },
          { originalTraceId: trace.traceId },
          { resumedTraceId: trace.traceId },
        ],
      })
        .sort({ createdAt: 1 })
        .limit(30)
        .lean()
        .catch(() => []),
      PersonalMemory.find({
        "provenance.sourceActionId": {
          $in: [
            ...(trace.outboxEventIds || []),
            ...(trace.kernelActionIds || []),
            trace.executionId,
          ],
        },
      })
        .limit(30)
        .select("memoryId summary memoryType domain confidence createdAt provenance")
        .lean()
        .catch(() => []),
    ]);

    const eventIds = Array.from(
      new Set([
        ...(trace.outboxEventIds || []),
        ...outboxEvents.map((e: any) => String(e.eventId)).filter(Boolean),
      ])
    );

    const [mutationReceipts, consumerLedger] = await Promise.all([
      MutationReceiptModel.find({
        $or: [
          ...(eventIds.length ? [{ eventId: { $in: eventIds } }] : []),
          { receiptId: { $regex: trace.executionId } },
        ],
      })
        .sort({ appliedAt: 1 })
        .limit(100)
        .lean()
        .catch(() => []),
      eventIds.length
        ? ConsumerProcessingLedgerModel.find({ eventId: { $in: eventIds } })
            .sort({ updatedAt: -1 })
            .limit(100)
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const rca = buildDeterministicRca({
      trace,
      audits,
      outboxEvents,
      mutationReceipts,
      consumerLedger,
      pendingApprovals,
    });

    return NextResponse.json({
      trace: sanitizeTracePayload(trace),
      correlated: sanitizeTracePayload({
        workspace: workspace || null,
        audits,
        executionEvents: events,
        evidence,
        outboxEvents,
        mutationReceipts,
        consumerLedger,
        memorySnapshots,
        pendingApprovals,
        linkedWorkerTraces: linkedTraces,
      }),
      rca,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load trace detail" },
      { status: 500 }
    );
  }
}
