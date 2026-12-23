import mongoose, { Schema, model, models } from "mongoose";

export interface IReplaySnapshotDoc {
  snapshotId: string;
  sourceTraceId: string;
  executionId: string;
  requestId?: string;
  userId: string;
  environment: string;
  schemaVersion: number;
  softwareVersion?: string;
  seed?: number;
  capturedAt: Date;
  redacted: boolean;
  sanitizedInput: Record<string, any>;
  contextSummary: Record<string, any>;
  routingDecision?: Record<string, any>;
  plan?: Record<string, any>;
  proposals?: Array<Record<string, any>>;
  approvalDecisions?: Array<{ approvalId: string; status: string; decision?: string }>;
  outboxEventIds?: string[];
  stateRevisions?: Record<string, number>;
  executionOrder?: string[];
  worldModelSummary?: Record<string, any>;
  memorySummary?: Record<string, any>;
  missingEvidenceFlags?: string[];
  llmExchanges: Array<{
    key: string;
    promptHash: string;
    messages?: Array<{ role: string; content: string }>;
    model?: string;
    provider?: string;
    parameters?: Record<string, any>;
    response: string;
  }>;
  toolResults: Array<{
    stepId?: string;
    idempotencyKey: string;
    capabilityURN: string;
    actionType?: string;
    providerId?: string;
    input?: Record<string, any>;
    result: any;
    status: string;
  }>;
  expectedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
    executionOrder?: string[];
    errorCode?: string;
  };
  policySnapshot?: Record<string, any>;
  metadata?: Record<string, any>;
}

const ReplaySnapshotSchema = new Schema<IReplaySnapshotDoc>(
  {
    snapshotId: { type: String, required: true, unique: true, index: true },
    sourceTraceId: { type: String, required: true, index: true },
    executionId: { type: String, required: true, index: true },
    requestId: { type: String, index: true },
    userId: { type: String, required: true, index: true },
    environment: { type: String, required: true, default: "production", index: true },
    schemaVersion: { type: Number, required: true, default: 2 },
    softwareVersion: { type: String },
    seed: { type: Number },
    capturedAt: { type: Date, required: true, default: Date.now, index: true },
    redacted: { type: Boolean, required: true, default: true },
    sanitizedInput: { type: Schema.Types.Mixed, default: {} },
    contextSummary: { type: Schema.Types.Mixed, default: {} },
    routingDecision: { type: Schema.Types.Mixed },
    plan: { type: Schema.Types.Mixed },
    proposals: { type: Schema.Types.Mixed, default: [] },
    approvalDecisions: { type: Schema.Types.Mixed, default: [] },
    outboxEventIds: { type: [String], default: [] },
    stateRevisions: { type: Schema.Types.Mixed },
    executionOrder: { type: [String], default: [] },
    worldModelSummary: { type: Schema.Types.Mixed },
    memorySummary: { type: Schema.Types.Mixed },
    missingEvidenceFlags: { type: [String], default: [] },
    llmExchanges: {
      type: [
        {
          key: { type: String, required: true },
          promptHash: { type: String, required: true },
          messages: { type: Schema.Types.Mixed },
          model: { type: String },
          provider: { type: String },
          parameters: { type: Schema.Types.Mixed },
          response: { type: String, required: true },
        },
      ],
      default: [],
    },
    toolResults: {
      type: [
        {
          stepId: { type: String },
          idempotencyKey: { type: String, required: true },
          capabilityURN: { type: String, required: true },
          actionType: { type: String },
          providerId: { type: String },
          input: { type: Schema.Types.Mixed },
          result: { type: Schema.Types.Mixed },
          status: { type: String, required: true },
        },
      ],
      default: [],
    },
    expectedOutcome: {
      status: { type: String, required: true },
      routingStrategy: { type: String },
      stepCount: { type: Number, required: true, default: 0 },
      executionOrder: { type: [String], default: [] },
      errorCode: { type: String },
    },
    policySnapshot: { type: Schema.Types.Mixed },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: true,
    collection: "replay_snapshots",
  }
);

ReplaySnapshotSchema.index({ userId: 1, capturedAt: -1 });
ReplaySnapshotSchema.index({ sourceTraceId: 1, capturedAt: -1 });

export const ReplaySnapshotModel: mongoose.Model<IReplaySnapshotDoc> =
  models.ReplaySnapshot || model<IReplaySnapshotDoc>("ReplaySnapshot", ReplaySnapshotSchema);
