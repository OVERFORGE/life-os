import crypto from "node:crypto";
import {
  ActionAdapterRegistry,
  KernelCapabilityService,
  computeRequestFingerprint,
  registerDefaultActionAdapters,
  createTraceContext,
  getActiveTraceContext,
  runWithTraceContext,
  withSpan,
  linkTraceAction,
  TracePersistenceService,
  type ActionProposal,
  type DomainActionType,
  type KernelExecutionResult,
} from "@life-os/execution-kernel";

let adaptersRegistered = false;

export function ensureKernelAdaptersRegistered(): void {
  if (!adaptersRegistered) {
    registerDefaultActionAdapters(ActionAdapterRegistry.getInstance());
    adaptersRegistered = true;
  }
}

export interface RouteMutationOptions {
  userId: string;
  domain: "productivity" | "health" | "wellness";
  actionType: DomainActionType;
  payload: Record<string, any>;
  targetEntityId?: string;
  rationale: string;
  reversibility?: ActionProposal["reversibility"];
  idempotencyKey?: string;
  req?: Request;
}

/**
 * Authoritative boundary helper for Next.js API mutation routes.
 * Routes UI CRUD mutations through KernelCapabilityService.executeAction()
 * AND guarantees a root TraceContext covering:
 * API route -> RequestContext -> KernelCapabilityService -> Action Adapter -> Receipt -> Outbox.
 */
export async function executeRouteMutation(
  opts: RouteMutationOptions
): Promise<KernelExecutionResult> {
  ensureKernelAdaptersRegistered();
  const headerKey = opts.req?.headers?.get("x-idempotency-key")?.trim();
  const payloadKey =
    typeof opts.payload?.clientMutationId === "string" && opts.payload.clientMutationId.trim()
      ? opts.payload.clientMutationId.trim()
      : undefined;
  const fingerprint = computeRequestFingerprint(opts.userId, opts.actionType, opts.payload);
  const idempotencyKey =
    opts.idempotencyKey || headerKey || payloadKey || `route_${opts.actionType}_${fingerprint.slice(0, 24)}`;

  const proposal: ActionProposal = {
    id: `route_${opts.actionType}_${fingerprint.slice(0, 12)}`,
    domain: opts.domain,
    actionType: opts.actionType,
    targetEntityId: opts.targetEntityId,
    payload: opts.payload,
    rationale: opts.rationale,
    reversibility: opts.reversibility || "reversible_with_compensation",
    idempotencyKey,
  };

  const existingTrace = getActiveTraceContext();
  if (existingTrace) {
    linkTraceAction(proposal.id);
    return withSpan(
      {
        layer: "kernel",
        component: "RouteMutationHelper",
        operation: opts.actionType,
        inputs: { domain: opts.domain, targetEntityId: opts.targetEntityId, idempotencyKey },
      },
      async (span) => {
        const res = await KernelCapabilityService.getInstance().executeAction(opts.userId, proposal);
        span.setOutput({ success: res.success, status: res.status, error: res.error });
        return res;
      }
    );
  }

  const executionId = `exec_route_${crypto.randomUUID()}`;
  const requestId =
    opts.req?.headers?.get("x-request-id")?.trim() || `req_route_${crypto.randomUUID()}`;
  const traceCtx = createTraceContext({
    requestId,
    executionId,
    userId: opts.userId,
    surface: "direct_api",
  });

  let finalStatus: "COMPLETED" | "FAILED" = "FAILED";
  let errorMsg: string | undefined;

  try {
    return await runWithTraceContext(traceCtx, async () => {
      linkTraceAction(proposal.id);
      const res = await withSpan(
        {
          layer: "kernel",
          component: "RouteMutationHelper",
          operation: opts.actionType,
          inputs: { domain: opts.domain, targetEntityId: opts.targetEntityId, idempotencyKey },
        },
        async (span) => {
          const r = await KernelCapabilityService.getInstance().executeAction(opts.userId, proposal);
          span.setOutput({ success: r.success, status: r.status, error: r.error });
          if (!r.success) {
            span.setErrorCode(r.status || "MUTATION_FAILED");
          }
          return r;
        }
      );
      finalStatus = res.success ? "COMPLETED" : "FAILED";
      if (!res.success) {
        traceCtx.errorCode = res.status || "MUTATION_FAILED";
        errorMsg = res.error;
      }
      return res;
    });
  } catch (err: any) {
    traceCtx.errorCode = err?.code || err?.name || "MUTATION_EXCEPTION";
    errorMsg = err?.message || String(err);
    throw err;
  } finally {
    await TracePersistenceService.getInstance()
      .persistTrace({
        ctx: traceCtx,
        status: finalStatus,
        routingStrategy: "DIRECT_KERNEL_MUTATION",
        terminationReason: errorMsg || `${opts.actionType}:${finalStatus}`,
        userMessage: opts.rationale,
      })
      .catch(() => { });
  }
}
