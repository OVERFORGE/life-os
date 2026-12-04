import mongoose, { Schema, Document, Model } from "mongoose";

export interface IPersonalMemoryDoc extends Document {
  memoryId?: string;
  userId: mongoose.Types.ObjectId;
  memoryType: string;
  domain: string;
  content: string;
  summary: string;
  source: string;
  confidence: number;
  importance: number;
  evidenceCount: number;
  firstObservedAt: Date;
  lastReinforcedAt: Date;
  validFrom?: Date;
  validTo?: Date | null;
  isArchived: boolean;
  provenance: {
    conversationId?: string;
    dailyLogDate?: string;
    observationIds?: string[];
    sourceActionId?: string;
    sourceContext?: string;
  };
  relatedEntityIds: string[];
  embedding: number[];
  embedding384?: number[];
  embeddingStatus?: "READY" | "PENDING_EMBEDDING" | "LEXICAL_ONLY" | "FAILED";
  embeddingModel: string;
  embeddingVersion: number;
  lifecycleStatus: string;
  epistemicKind?: string;
  privacyTier?: string;
  occurredStart?: Date;
  occurredEnd?: Date | null;
  timePrecision?: string;
  learnedAt?: Date;
  txFrom?: Date;
  txTo?: Date | null;
  sourceRecordId?: string;
  sourceQuote?: string;
  sourceStatus?: string;
  topicTags?: string[];
  entityIds?: string[];
  version?: number;
  schemaVersion?: number;
  sourceJobId?: string;
  contentHash?: string;
  slotKey?: string;
  supersededByMemoryId?: string;
  disputedWithMemoryIds?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const PersonalMemorySchema = new Schema<IPersonalMemoryDoc>(
  {
    memoryId: {
      type: String,
      required: false,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    memoryType: {
      type: String,
      required: true,
      enum: [
        "semantic_fact",
        "episodic_event",
        "behavioral_pattern",
        "goal_intelligence",
        "incident",
        "intervention",
      ],
      index: true,
    },
    domain: {
      type: String,
      required: true,
      enum: ["productivity", "health", "wellness", "identity", "general"],
      index: true,
    },
    content: {
      type: String,
      required: true,
    },
    summary: {
      type: String,
      required: true,
    },
    source: {
      type: String,
      required: true,
      enum: [
        "explicit_user_statement",
        "behavioral_telemetry",
        "system_inference",
        "user_reflection",
      ],
      default: "explicit_user_statement",
    },
    confidence: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 0.8,
    },
    importance: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 0.5,
    },
    evidenceCount: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    firstObservedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    lastReinforcedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    validFrom: {
      type: Date,
      default: Date.now,
    },
    validTo: {
      type: Date,
      default: null,
    },
    isArchived: {
      type: Boolean,
      required: true,
      default: false,
      index: true,
    },
    provenance: {
      conversationId: { type: String },
      turnId: { type: String },
      requestId: { type: String },
      observedAt: { type: Number },
      dailyLogDate: { type: String },
      observationIds: [{ type: String }],
      sourceActionId: { type: String },
      sourceContext: { type: String },
    },
    relatedEntityIds: [{ type: String }],
    embedding: {
      type: [Number],
      default: [],
    },
    embedding384: {
      type: [Number],
      default: undefined,
    },
    embeddingStatus: {
      type: String,
      enum: ["READY", "PENDING_EMBEDDING", "LEXICAL_ONLY", "FAILED"],
      default: "READY",
      index: true,
    },
    embeddingModel: {
      type: String,
      default: "sentence-transformers/all-MiniLM-L6-v2",
    },
    embeddingVersion: {
      type: Number,
      default: 1,
    },
    lifecycleStatus: {
      type: String,
      enum: ["provisional", "verified", "reinforced", "stale", "archived", "superseded", "disputed", "quarantined"],
      default: "verified",
      index: true,
    },
    epistemicKind: {
      type: String,
      enum: ["fact", "preference", "episode", "pattern", "decision", "constraint", "goal_context"],
      default: "fact",
    },
    privacyTier: {
      type: String,
      enum: ["normal", "sensitive", "private_local_only"],
      default: "normal",
    },
    occurredStart: {
      type: Date,
    },
    occurredEnd: {
      type: Date,
      default: null,
    },
    timePrecision: {
      type: String,
      enum: ["exact", "day", "month", "year", "approximate", "timeless"],
      default: "exact",
    },
    learnedAt: {
      type: Date,
      default: Date.now,
    },
    txFrom: {
      type: Date,
      default: Date.now,
    },
    txTo: {
      type: Date,
      default: null,
    },
    sourceRecordId: {
      type: String,
      required: false,
    },
    sourceQuote: {
      type: String,
      required: false,
    },
    sourceStatus: {
      type: String,
      enum: ["intact", "user_deleted_source"],
      default: "intact",
    },
    topicTags: [{ type: String }],
    entityIds: [{ type: String }],
    version: {
      type: Number,
      default: 1,
    },
    schemaVersion: {
      type: Number,
      default: 2,
    },
    sourceJobId: {
      type: String,
      required: false,
    },
    contentHash: {
      type: String,
      required: false,
    },
    slotKey: {
      type: String,
      required: false,
    },
    supersededByMemoryId: {
      type: String,
      required: false,
    },
    disputedWithMemoryIds: [{ type: String }],
  },
  {
    timestamps: true,
  }
);

// Canonical globally unique sparse identity index (avoids null collisions on legacy docs)
PersonalMemorySchema.index({ memoryId: 1 }, { unique: true, sparse: true });

// Non-unique compound indexes for tenant-isolated lookup, vector candidates, and metadata searches
PersonalMemorySchema.index({ userId: 1, memoryId: 1 });
PersonalMemorySchema.index({ userId: 1, isArchived: 1, domain: 1, memoryType: 1 });
PersonalMemorySchema.index({ userId: 1, isArchived: 1, lastReinforcedAt: -1 });
PersonalMemorySchema.index({ userId: 1, confidence: -1, lastReinforcedAt: -1 });
PersonalMemorySchema.index({ content: "text", summary: "text" });
PersonalMemorySchema.index(
  { userId: 1, sourceJobId: 1, contentHash: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sourceJobId: { $type: "string" },
      contentHash: { $type: "string" },
    },
  }
);

export const PersonalMemory: Model<IPersonalMemoryDoc> =
  (mongoose.models.PersonalMemory as Model<IPersonalMemoryDoc>) ||
  mongoose.model<IPersonalMemoryDoc>("PersonalMemory", PersonalMemorySchema);
