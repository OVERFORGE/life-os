import mongoose, { Schema, Document, Model } from "mongoose";

export type MemorySourceKind =
  | "conversation_turn"
  | "daily_log"
  | "life_era"
  | "goal_event"
  | "chronicle_event"
  | "explicit_api"
  | "legacy_migrated";

export type MemoryPrivacyTier = "normal" | "sensitive" | "private_local_only";

export interface IMemorySourceRecordDoc extends Document {
  sourceRecordId: string;
  userId: mongoose.Types.ObjectId;
  sourceKind: MemorySourceKind;
  sourceRefId: string;
  conversationId?: string;
  excerpt: string;
  occurredAt: Date;
  learnedAt: Date;
  privacyTier: MemoryPrivacyTier;
  contentHash: string;
  isRedacted: boolean;
  redactedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const MemorySourceRecordSchema = new Schema<IMemorySourceRecordDoc>(
  {
    sourceRecordId: {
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
    sourceKind: {
      type: String,
      enum: [
        "conversation_turn",
        "daily_log",
        "life_era",
        "goal_event",
        "chronicle_event",
        "explicit_api",
        "legacy_migrated",
      ],
      required: true,
    },
    sourceRefId: {
      type: String,
      required: true,
    },
    conversationId: {
      type: String,
    },
    excerpt: {
      type: String,
      required: true,
    },
    occurredAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    learnedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    privacyTier: {
      type: String,
      enum: ["normal", "sensitive", "private_local_only"],
      default: "normal",
    },
    contentHash: {
      type: String,
      required: true,
    },
    isRedacted: {
      type: Boolean,
      default: false,
    },
    redactedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

MemorySourceRecordSchema.index({ userId: 1, sourceKind: 1, sourceRefId: 1 });
MemorySourceRecordSchema.index({ userId: 1, contentHash: 1 });
MemorySourceRecordSchema.index({ userId: 1, occurredAt: -1 });

export const MemorySourceRecord: Model<IMemorySourceRecordDoc> =
  (mongoose.models.MemorySourceRecord as Model<IMemorySourceRecordDoc>) ||
  mongoose.model<IMemorySourceRecordDoc>("MemorySourceRecord", MemorySourceRecordSchema);
