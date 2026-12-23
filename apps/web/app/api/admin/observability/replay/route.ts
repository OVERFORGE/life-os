import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { requireAdminSession } from "@/lib/adminAuth";
import { ExecutionTraceRecordModel } from "@/server/db/models/ExecutionTraceRecordModel";
import { ActionAuditRecordModel } from "@/server/db/models/ActionAuditRecordModel";
import { OutboxEventModel } from "@/server/db/models/OutboxEventModel";
import { MutationReceiptModel } from "@/server/db/models/MutationReceiptModel";
import { ConsumerProcessingLedgerModel } from "@/server/db/models/ConsumerProcessingLedgerModel";
import { PendingApprovalModel } from "@/server/db/models/PendingApprovalModel";
import { ReplaySnapshotModel } from "@/server/db/models/ReplaySnapshotModel";
import {
  ReplayEngine,
  ReplayIsolationViolationError,
  CausalDiagnosticsEngine,
  type ReplayMode,
} from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

const ALLOWED_MODES = new Set<ReplayMode>([
  "PURE_RECORDED_REPLAY",
  "POLICY_RE_EVALUATION",
  "DRY_RUN_PLANNER",
  "COUNTERFACTUAL_SIMULATION",
]);

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  try {
    await connectDB();
    const body = await req.json();
    const traceId = String(body?.traceId || "").trim();
    const mode = (body?.mode || "PURE_RECORDED_REPLAY") as ReplayMode;

    if (!traceId) {
      return NextResponse.json({ error: "traceId is required" }, { status: 400 });
    }
    if (!ALLOWED_MODES.has(mode)) {
      return NextResponse.json({ error: `Unsupported replay mode: ${mode}` }, { status: 400 });
    }

    const trace = (await ExecutionTraceRecordModel.findOne({
      $or: [{ traceId }, { executionId: traceId }],
    }).lean()) as any;
    if (!trace) {
      return NextResponse.json({ error: "Trace not found" }, { status: 404 });
    }

    const [audits, outboxEvents, pendingApprovals] = await Promise.all([
      ActionAuditRecordModel.find({ executionId: trace.executionId }).lean(),
      OutboxEventModel.find({
        $or: [
          { "metadata.traceId": trace.traceId },
          { "metadata.executionId": trace.executionId },
        ],
      }).lean(),
      PendingApprovalModel.find({
        $or: [
          { executionId: trace.executionId },
          { originTraceId: trace.traceId },
        ],
      })
        .lean()
        .catch(() => []),
    ]);

    const eventIds = outboxEvents.map((e: any) => String(e.eventId)).filter(Boolean);
    const [mutationReceipts, consumerLedger] = await Promise.all([
      eventIds.length
        ? MutationReceiptModel.find({ eventId: { $in: eventIds } }).lean().catch(() => [])
        : Promise.resolve([]),
      eventIds.length
        ? ConsumerProcessingLedgerModel.find({ eventId: { $in: eventIds } }).lean().catch(() => [])
        : Promise.resolve([]),
    ]);

    const snapshot = ReplayEngine.captureFromTrace({
      trace,
      audits,
      outboxEvents,
      pendingApprovals,
      seed: typeof body?.seed === "number" ? body.seed : undefined,
    });

    if (body?.persistSnapshot !== false) {
      await ReplaySnapshotModel.findOneAndUpdate(
        { snapshotId: snapshot.snapshotId },
        {
          $set: {
            ...snapshot,
            capturedAt: new Date(snapshot.capturedAtMs),
          },
        },
        { upsert: true, returnDocument: "after" }
      ).catch(() => null);
    }

    const replayResult = await ReplayEngine.executeReplay(snapshot, {
      mode,
      seed: typeof body?.seed === "number" ? body.seed : undefined,
      overrideInput: body?.overrideInput,
      overridePolicy: body?.overridePolicy,
      counterfactualToolResults: body?.counterfactualToolResults,
      persistTrace: true,
    });

    const causalReport = CausalDiagnosticsEngine.reconstruct({
      trace,
      audits,
      outboxEvents,
      mutationReceipts,
      consumerLedger,
      pendingApprovals,
    });

    return NextResponse.json({
      snapshotId: snapshot.snapshotId,
      executionKind: replayResult.executionKind,
      evidenceCompleteness: replayResult.evidenceCompleteness,
      isolationViolations: replayResult.isolationViolations,
      coordinatorInvoked: replayResult.coordinatorInvoked,
      policyDecisionDiffs: replayResult.policyDecisionDiffs,
      sideEffectPolicy: replayResult.sideEffectPolicy,
      missingEvidence: replayResult.missingEvidence,
      replay: replayResult,
      causal: causalReport,
    });
  } catch (err: any) {
    if (err instanceof ReplayIsolationViolationError) {
      return NextResponse.json(
        {
          executionKind: "REPLAY_FAILED",
          isolationViolations: [err.message],
          error: err.message,
        },
        { status: 403 }
      );
    }
    return NextResponse.json(
      {
        executionKind: "REPLAY_FAILED",
        error: err?.message || "Replay execution failed",
      },
      { status: 500 }
    );
  }
}
