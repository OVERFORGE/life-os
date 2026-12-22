import mongoose, { Schema, Document, Model } from "mongoose";

export interface IMemoryInferenceEventDoc {
  eventId: string;
  operation: "extract" | "classify_contradiction" | "consolidate";
  provider: string;
  modelId: string;
  promptVersion: string;
  temperature: number;
  schemaVersion: number;
  inputHash: string;
  rawStructuredOutput: unknown;
  invokedAt: Date;
  status: "COMPLETED" | "FAILED" | "REPLAYED";
}

export interface IMemoryJobDoc extends Document {
  jobId: string;
  userId: mongoose.Types.ObjectId;
  conversationId?: string;
  causalSeq?: number;
  occurredAt?: Date;
  completedAt?: Date;
  inferenceLog?: IMemoryInferenceEventDoc[];
  turn: {
    userId: string;
    userMessage: string;
    assistantResponse: string;
    conversationId?: string;
    turnId?: string;
    requestId?: string;
    semanticTurnMeta?: {
      primaryClassification?: string;
      operationsCount?: number;
      hasOperations?: boolean;
      memorySignals?: {
        containsPersonalContext: boolean;
        isTransientOnly: boolean;
        suggestedSensitivity?: "normal" | "sensitive";
      };
    };
    explicitMemory?: {
      content: string;
      summary?: string;
      domain?: string;
      memoryType?: string;
    };
  };
  workerId?: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "DEAD_LETTER";
  attempts: number;
  maxAttempts: number;
  nextRetryTimestamp?: Date;
  lastError?: string;
  result?: any;
  heartbeatAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MemoryJobSchema = new Schema<IMemoryJobDoc>(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    conversationId: {
      type: String,
      default: "default",
    },
    causalSeq: {
      type: Number,
    },
    occurredAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
    },
    inferenceLog: {
      type: [Schema.Types.Mixed],
      default: undefined,
    },
    turn: {
      userId: { type: String, required: true },
      userMessage: { type: String, required: true },
      assistantResponse: { type: String, default: "" },
      conversationId: { type: String },
      turnId: { type: String },
      requestId: { type: String },
      semanticTurnMeta: {
        primaryClassification: { type: String },
        operationsCount: { type: Number },
        hasOperations: { type: Boolean },
        memorySignals: {
          containsPersonalContext: { type: Boolean },
          isTransientOnly: { type: Boolean },
          suggestedSensitivity: { type: String, enum: ["normal", "sensitive"] },
        },
      },
      explicitMemory: {
        content: { type: String },
        summary: { type: String },
        domain: { type: String },
        memoryType: { type: String },
      },
    },
    workerId: {
      type: String,
    },
    status: {
      type: String,
      enum: ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "DEAD_LETTER"],
      default: "PENDING",
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    nextRetryTimestamp: {
      type: Date,
    },
    lastError: {
      type: String,
    },
    result: {
      type: Schema.Types.Mixed,
    },
    heartbeatAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

MemoryJobSchema.index({ status: 1, heartbeatAt: 1 });
MemoryJobSchema.index({ status: 1, nextRetryTimestamp: 1 });
MemoryJobSchema.index({ userId: 1, status: 1 });
MemoryJobSchema.index({ userId: 1, status: 1, causalSeq: 1, occurredAt: 1, jobId: 1 });
MemoryJobSchema.index(
  { completedAt: 1 },
  {
    expireAfterSeconds: 30 * 24 * 60 * 60,
    partialFilterExpression: {
      status: { $in: ["COMPLETED", "DEAD_LETTER"] },
      completedAt: { $type: "date" },
    },
  }
);

export const MemoryJob: Model<IMemoryJobDoc> =
  (mongoose.models.MemoryJob as Model<IMemoryJobDoc>) ||
  mongoose.model<IMemoryJobDoc>("MemoryJob", MemoryJobSchema);
