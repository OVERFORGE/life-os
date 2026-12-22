import mongoose, { Schema, model, models } from "mongoose";

export interface IReplaySnapshotDoc {
  snapshotId: string;
  sourceTraceId: string;
  executionId: string;
  requestId?: string;
  userId: string;
  environment: string;
  schemaVersion: number;
  capturedAt: Date;
  redacted: boolean;
  sanitizedInput: Record<string, any>;
  contextSummary: Record<string, any>;
  worldModelSummary?: Record<string, any>;
  memorySummary?: Record<string, any>;
  llmExchanges: Array<{
    key: string;
    promptHash: string;
    model?: string;
    provider?: string;
    response: string;
  }>;
  toolResults: Array<{
    idempotencyKey: string;
    capabilityURN: string;
    providerId?: string;
    result: any;
    status: string;
  }>;
  expectedOutcome: {
    status: string;
    routingStrategy?: string;
    stepCount: number;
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
    schemaVersion: { type: Number, required: true, default: 1 },
    capturedAt: { type: Date, required: true, default: Date.now, index: true },
    redacted: { type: Boolean, required: true, default: true },
    sanitizedInput: { type: Schema.Types.Mixed, default: {} },
    contextSummary: { type: Schema.Types.Mixed, default: {} },
    worldModelSummary: { type: Schema.Types.Mixed },
    memorySummary: { type: Schema.Types.Mixed },
    llmExchanges: {
      type: [
        {
          key: { type: String, required: true },
          promptHash: { type: String, required: true },
          model: { type: String },
          provider: { type: String },
          response: { type: String, required: true },
        },
      ],
      default: [],
    },
    toolResults: {
      type: [
        {
          idempotencyKey: { type: String, required: true },
          capabilityURN: { type: String, required: true },
          providerId: { type: String },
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
