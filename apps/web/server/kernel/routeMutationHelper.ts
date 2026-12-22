import {
  ActionAdapterRegistry,
  KernelCapabilityService,
  computeRequestFingerprint,
  registerDefaultActionAdapters,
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
 * so every domain write receives deterministic idempotency, L2 ActionAuditRecord,
 * preconditions, incident checks, and Outbox guarantees.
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

  return KernelCapabilityService.getInstance().executeAction(opts.userId, proposal);
}
