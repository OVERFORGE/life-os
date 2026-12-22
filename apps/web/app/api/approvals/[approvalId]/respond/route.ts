import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { ensureKernelAdaptersRegistered } from "@/server/kernel/routeMutationHelper";
import {
  KernelCapabilityService,
  PendingApprovalStore,
  type ActionProposal,
  type ApprovalDecision,
} from "@life-os/execution-kernel";

/**
 * POST /api/approvals/[approvalId]/respond
 *
 * Unified HMAC-signed Human-in-the-Loop approval endpoint.
 * Enforces user ownership, cryptographic signature verification, expiry,
 * atomic 2-phase claim with lease fencing, replay protection, and causal
 * originTraceId -> resumedTraceId linkage.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ approvalId: string }> }
) {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id;
  if (!userId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { approvalId } = await context.params;
  if (!approvalId || !approvalId.trim()) {
    return NextResponse.json({ ok: false, error: "approvalId is required" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const decision = (body?.decision || "approve") as ApprovalDecision;
  if (decision !== "approve" && decision !== "reject" && decision !== "cancel") {
    return NextResponse.json(
      { ok: false, error: "decision must be 'approve', 'reject', or 'cancel'" },
      { status: 400 }
    );
  }

  await connectDB();
  ensureKernelAdaptersRegistered();

  const resumedTraceId = `trc_resumed_${crypto.randomUUID()}`;
  const store = PendingApprovalStore.getInstance();

  const claim = await store.claim({
    approvalId,
    userId: String(userId),
    resumedTraceId,
    providedSignature: typeof body?.signature === "string" ? body.signature : undefined,
  });

  if (!claim.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: claim.code,
        error: claim.message,
        currentStatus: claim.currentStatus,
      },
      { status: claim.statusCode }
    );
  }

  const { approval, leaseToken } = claim;

  if (decision === "reject" || decision === "cancel") {
    const finalStatus = decision === "reject" ? "REJECTED" : "CANCELLED";
    await store.finalize({
      approvalId: approval.approvalId,
      leaseToken,
      status: finalStatus,
      reason: typeof body?.reason === "string" ? body.reason : undefined,
    });
    return NextResponse.json({
      ok: true,
      approvalId: approval.approvalId,
      status: finalStatus,
      originTraceId: approval.originTraceId,
      resumedTraceId,
    });
  }

  const proposal: ActionProposal = {
    id: `apr_exec_${approval.approvalId}`,
    domain: approval.domain,
    actionType: approval.actionType as any,
    payload: {
      ...approval.canonicalPayload,
      ...(approval.capabilityURN ? { capabilityURN: approval.capabilityURN } : {}),
      ...(approval.providerId ? { providerId: approval.providerId } : {}),
      approvalId: approval.approvalId,
      userExplicitlyConfirmedSchema: true,
    },
    rationale: `Approved via unified PendingApproval ${approval.approvalId}`,
    reversibility: "irreversible_external",
    idempotencyKey: `apr_${approval.approvalId}_${approval.canonicalPayloadHash.slice(0, 24)}`,
  };

  try {
    const execResult = await KernelCapabilityService.getInstance().executeAction(
      String(userId),
      proposal
    );

    if (!execResult.success) {
      await store.finalize({
        approvalId: approval.approvalId,
        leaseToken,
        status: "FAILED",
        error: execResult.error || "Execution failed after approval",
      });
      return NextResponse.json(
        {
          ok: false,
          approvalId: approval.approvalId,
          status: "FAILED",
          error: execResult.error || "Execution failed after approval",
          originTraceId: approval.originTraceId,
          resumedTraceId,
        },
        { status: 500 }
      );
    }

    await store.finalize({
      approvalId: approval.approvalId,
      leaseToken,
      status: "EXECUTED",
      result: execResult.data,
    });

    return NextResponse.json({
      ok: true,
      approvalId: approval.approvalId,
      status: "EXECUTED",
      executionId: approval.executionId,
      originTraceId: approval.originTraceId,
      resumedTraceId,
      data: execResult.data,
    });
  } catch (err: any) {
    await store.finalize({
      approvalId: approval.approvalId,
      leaseToken,
      status: "FAILED",
      error: err?.message || "Unexpected execution failure",
    });
    return NextResponse.json(
      {
        ok: false,
        approvalId: approval.approvalId,
        status: "FAILED",
        error: err?.message || "Unexpected execution failure",
        originTraceId: approval.originTraceId,
        resumedTraceId,
      },
      { status: 500 }
    );
  }
}
