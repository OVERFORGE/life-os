/**
 * PendingApprovalContracts.ts
 *
 * Unified HMAC-SHA256-bound Human-in-the-Loop approval protocol.
 * Every approval cryptographically binds to a specific user, action/capability,
 * canonical payload hash, execution ID, origin trace ID, expiry, and replay nonce.
 */

export type PendingApprovalStatus =
  | "AWAITING_APPROVAL"
  | "CLAIMED"
  | "EXECUTED"
  | "REJECTED"
  | "CANCELLED"
  | "EXPIRED"
  | "FAILED";

export type ApprovalDecision = "approve" | "reject" | "cancel";

export interface PendingApprovalRecord {
  approvalId: string;
  userId: string;
  conversationId?: string;
  executionId: string;
  originTraceId: string;
  resumedTraceId?: string;
  domain: "productivity" | "health" | "wellness";
  actionType: string;
  capabilityURN?: string;
  providerId?: string;
  summary: string;
  canonicalPayload: Record<string, any>;
  canonicalPayloadHash: string;
  signature: string;
  keyVersion: string;
  nonce: string;
  status: PendingApprovalStatus;
  leaseToken?: string;
  leaseExpiresAt?: Date | null;
  expiresAt: Date;
  respondedAt?: Date | null;
  decisionReason?: string;
  executionResult?: any;
  executionError?: string;
  continuationState?: {
    plan: any;
    approvedStepId: string;
    priorCompletedOutputs: Record<string, any>;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePendingApprovalInput {
  approvalId?: string;
  userId: string;
  conversationId?: string;
  executionId: string;
  originTraceId: string;
  domain: "productivity" | "health" | "wellness";
  actionType: string;
  capabilityURN?: string;
  providerId?: string;
  summary: string;
  payload: Record<string, any>;
  continuationState?: {
    plan: any;
    approvedStepId: string;
    priorCompletedOutputs: Record<string, any>;
  };
  ttlMs?: number;
}

export interface ClaimApprovalResult {
  ok: true;
  approval: PendingApprovalRecord;
  leaseToken: string;
}

export interface ClaimApprovalError {
  ok: false;
  code:
    | "NOT_FOUND"
    | "UNAUTHORIZED"
    | "EXPIRED"
    | "INVALID_SIGNATURE"
    | "ALREADY_RESOLVED"
    | "LEASE_ACTIVE"
    | "REPLAY_DETECTED";
  message: string;
  statusCode: number;
  currentStatus?: PendingApprovalStatus;
}
