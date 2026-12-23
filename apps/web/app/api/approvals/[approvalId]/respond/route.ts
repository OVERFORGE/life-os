import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { ensureKernelAdaptersRegistered } from "@/server/kernel/routeMutationHelper";
import {
  KernelCapabilityService,
  PendingApprovalStore,
  createTraceContext,
  runWithTraceContext,
  withSpan,
  linkTraceAction,
  TracePersistenceService,
  type ActionProposal,
  type ApprovalDecision,
} from "@life-os/execution-kernel";

/**
 * POST /api/approvals/[approvalId]/respond
 *
 * Unified HMAC-signed Human-in-the-Loop approval endpoint.
 * Establishes a NEW executionId & resumedTraceId causally linked to originTraceId,
 * records explicit spans for claim/validation (including rejections/expiry),
 * decision, and resumed execution, and persists the trace fail-open.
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
  const resumedExecutionId = `exec_resumed_${crypto.randomUUID()}`;
  const requestId = req.headers.get("x-request-id")?.trim() || `req_apr_${crypto.randomUUID()}`;
  const traceCtx = createTraceContext({
    traceId: resumedTraceId,
    requestId,
    executionId: resumedExecutionId,
    userId: String(userId),
    surface: "approval_resume",
  });

  const store = PendingApprovalStore.getInstance();
  let traceStatus: "COMPLETED" | "FAILED" = "FAILED";
  let terminationReason = "APPROVAL_PENDING";

  try {
    return await runWithTraceContext(traceCtx, async () => {
      const claim = await withSpan(
        {
          layer: "routing",
          component: "PendingApprovalStore",
          operation: "claimApproval",
          inputs: { approvalId, decision },
        },
        async (span) => {
          const r = await store.claim({
            approvalId,
            userId: String(userId),
            resumedTraceId,
            providedSignature: typeof body?.signature === "string" ? body.signature : undefined,
          });
          if (!r.ok) {
            span.setErrorCode(r.code);
            span.setOutput({ ok: false, code: r.code, currentStatus: r.currentStatus });
          } else {
            traceCtx.parentTraceId = r.approval.originTraceId;
            span.setOutput({
              ok: true,
              originTraceId: r.approval.originTraceId,
              originExecutionId: r.approval.executionId,
            });
          }
          return r;
        }
      );

      if (!claim.ok) {
        traceCtx.errorCode = claim.code;
        terminationReason = `APPROVAL_${claim.code}`;
        return NextResponse.json(
          {
            ok: false,
            code: claim.code,
            error: claim.message,
            currentStatus: claim.currentStatus,
            resumedTraceId,
          },
          { status: claim.statusCode }
        );
      }

      const { approval, leaseToken } = claim;

      if (decision === "reject" || decision === "cancel") {
        const finalStatus = decision === "reject" ? "REJECTED" : "CANCELLED";
        await withSpan(
          {
            layer: "routing",
            component: "PendingApprovalStore",
            operation: `finalize:${finalStatus}`,
            inputs: { approvalId: approval.approvalId, decision },
          },
          () =>
            store.finalize({
              approvalId: approval.approvalId,
              leaseToken,
              status: finalStatus,
              reason: typeof body?.reason === "string" ? body.reason : undefined,
            })
        );
        traceStatus = "COMPLETED";
        terminationReason = `APPROVAL_${finalStatus}`;
        return NextResponse.json({
          ok: true,
          approvalId: approval.approvalId,
          status: finalStatus,
          executionId: resumedExecutionId,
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
      linkTraceAction(proposal.id);

      try {
        const execResult = await withSpan(
          {
            layer: "kernel",
            component: "KernelCapabilityService",
            operation: `approved:${approval.actionType}`,
            inputs: { approvalId: approval.approvalId, capabilityURN: approval.capabilityURN },
          },
          async (span) => {
            const r = await KernelCapabilityService.getInstance().executeAction(
              String(userId),
              proposal
            );
            span.setOutput({ success: r.success, status: r.status, error: r.error });
            return r;
          }
        );

        if (!execResult.success) {
          await store.finalize({
            approvalId: approval.approvalId,
            leaseToken,
            status: "FAILED",
            error: execResult.error || "Execution failed after approval",
          });
          traceCtx.errorCode = execResult.status || "POST_APPROVAL_FAILED";
          terminationReason = execResult.error || "POST_APPROVAL_FAILED";
          return NextResponse.json(
            {
              ok: false,
              approvalId: approval.approvalId,
              status: "FAILED",
              error: execResult.error || "Execution failed after approval",
              executionId: resumedExecutionId,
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

        traceStatus = "COMPLETED";
        terminationReason = "APPROVAL_EXECUTED";
        return NextResponse.json({
          ok: true,
          approvalId: approval.approvalId,
          status: "EXECUTED",
          executionId: resumedExecutionId,
          originExecutionId: approval.executionId,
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
        traceCtx.errorCode = err?.code || "POST_APPROVAL_EXCEPTION";
        terminationReason = err?.message || "POST_APPROVAL_EXCEPTION";
        return NextResponse.json(
          {
            ok: false,
            approvalId: approval.approvalId,
            status: "FAILED",
            error: err?.message || "Unexpected execution failure",
            executionId: resumedExecutionId,
            originTraceId: approval.originTraceId,
            resumedTraceId,
          },
          { status: 500 }
        );
      }
    });
  } finally {
    await TracePersistenceService.getInstance()
      .persistTrace({
        ctx: traceCtx,
        status: traceStatus,
        routingStrategy: "APPROVAL_RESUMPTION",
        terminationReason,
        userMessage: `approval:${approvalId}:${decision}`,
      })
      .catch(() => { });
  }
}
