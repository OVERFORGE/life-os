import crypto from "node:crypto";
import mongoose from "mongoose";
import { PendingApprovalModel } from "../../server/db/models/PendingApprovalModel";
import { StepDataResolver } from "../workspace/StepDataResolver";
import type {
  ClaimApprovalError,
  ClaimApprovalResult,
  CreatePendingApprovalInput,
  PendingApprovalRecord,
  PendingApprovalStatus,
} from "./PendingApprovalContracts";

const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_LEASE_MS = 30 * 1000; // 30 seconds
const KEY_VERSION = "v1";

function getApprovalSecret(): string {
  const secret =
    process.env.APPROVAL_HMAC_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (secret && secret.trim().length > 0) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "[PENDING_APPROVAL] Missing APPROVAL_HMAC_SECRET / NEXTAUTH_SECRET in production environment."
    );
  }
  // Ephemeral deterministic dev/test secret when unset in non-production
  return "lifeos-dev-approval-hmac-key-not-for-prod";
}

function hashCanonicalPayload(canonicalJson: string): string {
  return crypto.createHash("sha256").update(canonicalJson).digest("hex");
}

function computeApprovalSignature(params: {
  approvalId: string;
  userId: string;
  actionType: string;
  capabilityURN?: string;
  canonicalPayloadHash: string;
  executionId: string;
  originTraceId: string;
  expiresAtIso: string;
  nonce: string;
}): string {
  const signingMaterial = [
    KEY_VERSION,
    params.approvalId,
    params.userId,
    params.actionType,
    params.capabilityURN || "",
    params.canonicalPayloadHash,
    params.executionId,
    params.originTraceId,
    params.expiresAtIso,
    params.nonce,
  ].join("|");
  return crypto
    .createHmac("sha256", getApprovalSecret())
    .update(signingMaterial)
    .digest("hex");
}

function safeTimingEqualHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, "hex");
    const bufB = Buffer.from(b, "hex");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

/**
 * Single authoritative store for unified HMAC-signed HITL approvals.
 * Supports atomic 2-phase claim, lease expiry, replay protection, and
 * causal originTraceId -> resumedTraceId linkage across DB and standalone tests.
 */
export class PendingApprovalStore {
  private static instance: PendingApprovalStore;
  private memoryStore = new Map<string, PendingApprovalRecord>();
  private readonly forceInMemory: boolean;
  private readonly clock: () => number;

  constructor(options?: { forceInMemory?: boolean; clock?: () => number }) {
    this.forceInMemory = Boolean(options?.forceInMemory);
    this.clock = options?.clock || (() => Date.now());
  }

  static getInstance(): PendingApprovalStore {
    if (!PendingApprovalStore.instance) {
      PendingApprovalStore.instance = new PendingApprovalStore();
    }
    return PendingApprovalStore.instance;
  }

  private useDb(): boolean {
    if (this.forceInMemory) return false;
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  async create(input: CreatePendingApprovalInput): Promise<PendingApprovalRecord> {
    const approvalId = input.approvalId || `apr_${crypto.randomUUID()}`;
    const nonce = crypto.randomBytes(16).toString("hex");
    const ttlMs = input.ttlMs ?? DEFAULT_APPROVAL_TTL_MS;
    const now = new Date(this.clock());
    const expiresAt = new Date(now.getTime() + ttlMs);
    const canonicalJson = StepDataResolver.canonicalize(input.payload || {});
    const canonicalPayload = JSON.parse(canonicalJson);
    const canonicalPayloadHash = hashCanonicalPayload(canonicalJson);

    const signature = computeApprovalSignature({
      approvalId,
      userId: input.userId,
      actionType: input.actionType,
      capabilityURN: input.capabilityURN,
      canonicalPayloadHash,
      executionId: input.executionId,
      originTraceId: input.originTraceId,
      expiresAtIso: expiresAt.toISOString(),
      nonce,
    });

    const record: PendingApprovalRecord = {
      approvalId,
      userId: input.userId,
      conversationId: input.conversationId,
      executionId: input.executionId,
      originTraceId: input.originTraceId,
      domain: input.domain,
      actionType: input.actionType,
      capabilityURN: input.capabilityURN,
      providerId: input.providerId,
      summary: input.summary,
      canonicalPayload,
      canonicalPayloadHash,
      signature,
      keyVersion: KEY_VERSION,
      nonce,
      status: "AWAITING_APPROVAL",
      leaseExpiresAt: null,
      expiresAt,
      respondedAt: null,
      continuationState: input.continuationState,
      createdAt: now,
      updatedAt: now,
    };

    if (this.useDb()) {
      await PendingApprovalModel.create(record);
    } else {
      this.memoryStore.set(approvalId, record);
    }
    return record;
  }

  verifySignature(record: PendingApprovalRecord, providedSignature?: string): boolean {
    const expected = computeApprovalSignature({
      approvalId: record.approvalId,
      userId: record.userId,
      actionType: record.actionType,
      capabilityURN: record.capabilityURN,
      canonicalPayloadHash: record.canonicalPayloadHash,
      executionId: record.executionId,
      originTraceId: record.originTraceId,
      expiresAtIso: new Date(record.expiresAt).toISOString(),
      nonce: record.nonce,
    });
    if (!safeTimingEqualHex(expected, record.signature)) {
      return false;
    }
    if (providedSignature !== undefined && !safeTimingEqualHex(expected, providedSignature)) {
      return false;
    }
    return true;
  }

  async findById(approvalId: string): Promise<PendingApprovalRecord | null> {
    if (this.useDb()) {
      const doc = await PendingApprovalModel.findOne({ approvalId }).lean();
      return doc ? (doc as unknown as PendingApprovalRecord) : null;
    }
    return this.memoryStore.get(approvalId) || null;
  }

  async findActiveForConversation(
    userId: string,
    conversationId: string
  ): Promise<PendingApprovalRecord | null> {
    const now = new Date();
    if (this.useDb()) {
      const doc = await PendingApprovalModel.findOne({
        userId,
        conversationId,
        status: "AWAITING_APPROVAL",
        expiresAt: { $gt: now },
      })
        .sort({ createdAt: -1 })
        .lean();
      return doc ? (doc as unknown as PendingApprovalRecord) : null;
    }
    const matches = Array.from(this.memoryStore.values())
      .filter(
        (r) =>
          r.userId === userId &&
          r.conversationId === conversationId &&
          r.status === "AWAITING_APPROVAL" &&
          r.expiresAt.getTime() > now.getTime()
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matches[0] || null;
  }

  /**
   * Two-phase atomic claim with ownership, HMAC verification, expiry, and lease fencing.
   */
  async claim(params: {
    approvalId: string;
    userId: string;
    resumedTraceId: string;
    providedSignature?: string;
    leaseDurationMs?: number;
    nowMs?: number;
  }): Promise<ClaimApprovalResult | ClaimApprovalError> {
    const existing = await this.findById(params.approvalId);
    if (!existing) {
      return {
        ok: false,
        code: "NOT_FOUND",
        message: "Approval record not found.",
        statusCode: 404,
      };
    }
    if (existing.userId !== params.userId) {
      return {
        ok: false,
        code: "UNAUTHORIZED",
        message: "You are not authorized to respond to this approval.",
        statusCode: 403,
      };
    }
    if (!this.verifySignature(existing, params.providedSignature)) {
      return {
        ok: false,
        code: "INVALID_SIGNATURE",
        message: "Approval signature verification failed.",
        statusCode: 403,
      };
    }
    const now = new Date(params.nowMs ?? this.clock());
    if (new Date(existing.expiresAt).getTime() <= now.getTime()) {
      if (this.useDb() && existing.status === "AWAITING_APPROVAL") {
        await PendingApprovalModel.updateOne(
          { approvalId: params.approvalId, status: "AWAITING_APPROVAL" },
          { $set: { status: "EXPIRED" } }
        );
      } else if (existing.status === "AWAITING_APPROVAL") {
        existing.status = "EXPIRED";
      }
      return {
        ok: false,
        code: "EXPIRED",
        message: "Approval request has expired.",
        statusCode: 410,
        currentStatus: "EXPIRED",
      };
    }

    if (
      existing.status === "EXECUTED" ||
      existing.status === "REJECTED" ||
      existing.status === "CANCELLED" ||
      existing.status === "FAILED"
    ) {
      return {
        ok: false,
        code: "ALREADY_RESOLVED",
        message: `Approval already resolved with status '${existing.status}'.`,
        statusCode: 409,
        currentStatus: existing.status,
      };
    }

    const leaseToken = `lease_${crypto.randomBytes(12).toString("hex")}`;
    const leaseExpiresAt = new Date(now.getTime() + (params.leaseDurationMs ?? DEFAULT_LEASE_MS));

    if (this.useDb()) {
      const claimed = await PendingApprovalModel.findOneAndUpdate(
        {
          approvalId: params.approvalId,
          userId: params.userId,
          expiresAt: { $gt: now },
          $or: [
            { status: "AWAITING_APPROVAL" },
            { status: "CLAIMED", leaseExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            status: "CLAIMED",
            leaseToken,
            leaseExpiresAt,
            resumedTraceId: params.resumedTraceId,
          },
        },
        { returnDocument: "after" }
      ).lean();

      if (!claimed) {
        return {
          ok: false,
          code: "LEASE_ACTIVE",
          message: "Approval is currently being processed by another request.",
          statusCode: 409,
          currentStatus: "CLAIMED",
        };
      }
      return {
        ok: true,
        approval: claimed as unknown as PendingApprovalRecord,
        leaseToken,
      };
    }

    if (
      existing.status === "CLAIMED" &&
      existing.leaseExpiresAt &&
      existing.leaseExpiresAt.getTime() > now.getTime()
    ) {
      return {
        ok: false,
        code: "LEASE_ACTIVE",
        message: "Approval is currently being processed.",
        statusCode: 409,
        currentStatus: "CLAIMED",
      };
    }
    existing.status = "CLAIMED";
    existing.leaseToken = leaseToken;
    existing.leaseExpiresAt = leaseExpiresAt;
    existing.resumedTraceId = params.resumedTraceId;
    existing.updatedAt = now;
    return { ok: true, approval: existing, leaseToken };
  }

  async finalize(params: {
    approvalId: string;
    leaseToken: string;
    status: Exclude<PendingApprovalStatus, "AWAITING_APPROVAL" | "CLAIMED">;
    reason?: string;
    result?: any;
    error?: string;
  }): Promise<boolean> {
    const now = new Date();
    if (this.useDb()) {
      const updated = await PendingApprovalModel.updateOne(
        {
          approvalId: params.approvalId,
          status: "CLAIMED",
          leaseToken: params.leaseToken,
        },
        {
          $set: {
            status: params.status,
            respondedAt: now,
            decisionReason: params.reason,
            executionResult: params.result,
            executionError: params.error,
            leaseExpiresAt: null,
          },
        }
      );
      return updated.modifiedCount > 0;
    }

    const existing = this.memoryStore.get(params.approvalId);
    if (!existing || existing.status !== "CLAIMED" || existing.leaseToken !== params.leaseToken) {
      return false;
    }
    existing.status = params.status;
    existing.respondedAt = now;
    existing.decisionReason = params.reason;
    existing.executionResult = params.result;
    existing.executionError = params.error;
    existing.leaseExpiresAt = null;
    existing.updatedAt = now;
    return true;
  }
}
