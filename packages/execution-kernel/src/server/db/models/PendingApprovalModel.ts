import mongoose, { Schema, Document, Model } from "mongoose";

export interface IPendingApprovalDoc extends Document {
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
  status:
    | "AWAITING_APPROVAL"
    | "CLAIMED"
    | "EXECUTED"
    | "REJECTED"
    | "CANCELLED"
    | "EXPIRED"
    | "FAILED";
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

const PendingApprovalSchema = new Schema<IPendingApprovalDoc>(
  {
    approvalId: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    conversationId: { type: String, index: true },
    executionId: { type: String, required: true, index: true },
    originTraceId: { type: String, required: true, index: true },
    resumedTraceId: { type: String },
    domain: {
      type: String,
      required: true,
      enum: ["productivity", "health", "wellness"],
      default: "productivity",
    },
    actionType: { type: String, required: true },
    capabilityURN: { type: String },
    providerId: { type: String },
    summary: { type: String, required: true },
    canonicalPayload: { type: Schema.Types.Mixed, required: true },
    canonicalPayloadHash: { type: String, required: true },
    signature: { type: String, required: true },
    keyVersion: { type: String, required: true, default: "v1" },
    nonce: { type: String, required: true, unique: true },
    status: {
      type: String,
      required: true,
      enum: [
        "AWAITING_APPROVAL",
        "CLAIMED",
        "EXECUTED",
        "REJECTED",
        "CANCELLED",
        "EXPIRED",
        "FAILED",
      ],
      default: "AWAITING_APPROVAL",
      index: true,
    },
    leaseToken: { type: String },
    leaseExpiresAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    respondedAt: { type: Date, default: null },
    decisionReason: { type: String },
    executionResult: { type: Schema.Types.Mixed },
    executionError: { type: String },
    continuationState: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

PendingApprovalSchema.index({ userId: 1, conversationId: 1, status: 1 });
PendingApprovalSchema.index({ expiresAt: 1 });

export const PendingApprovalModel: Model<IPendingApprovalDoc> =
  mongoose.models.PendingApproval ||
  mongoose.model<IPendingApprovalDoc>("PendingApproval", PendingApprovalSchema);
