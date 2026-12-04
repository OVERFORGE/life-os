import mongoose, { Schema, Document, Model } from "mongoose";

export type MemoryEntityKind =
  | "person"
  | "project"
  | "goal"
  | "place"
  | "topic"
  | "skill"
  | "org";

export interface IMemoryEntityDoc extends Document {
  userId: mongoose.Types.ObjectId;
  entityId: string;
  kind: MemoryEntityKind;
  displayName: string;
  normalizedName: string;
  aliases: string[];
  summary?: string;
  redirectToEntityId: string | null;
  pendingReview: boolean;
  candidateMergeIds: string[];
  firstSeenAt: Date;
  lastSeenAt: Date;
  mentionCount: number;
  privacyTier: "normal" | "sensitive" | "private_local_only";
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const MemoryEntitySchema = new Schema<IMemoryEntityDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    entityId: {
      type: String,
      required: true,
    },
    kind: {
      type: String,
      enum: ["person", "project", "goal", "place", "topic", "skill", "org"],
      required: true,
    },
    displayName: {
      type: String,
      required: true,
    },
    normalizedName: {
      type: String,
      required: true,
    },
    aliases: {
      type: [String],
      default: [],
    },
    summary: {
      type: String,
    },
    redirectToEntityId: {
      type: String,
      default: null,
    },
    pendingReview: {
      type: Boolean,
      default: false,
    },
    candidateMergeIds: {
      type: [String],
      default: [],
    },
    firstSeenAt: {
      type: Date,
      default: Date.now,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
    mentionCount: {
      type: Number,
      default: 1,
    },
    privacyTier: {
      type: String,
      enum: ["normal", "sensitive", "private_local_only"],
      default: "normal",
    },
    schemaVersion: {
      type: Number,
      default: 2,
    },
  },
  {
    timestamps: true,
  }
);

MemoryEntitySchema.index({ userId: 1, entityId: 1 }, { unique: true });
MemoryEntitySchema.index({ userId: 1, normalizedName: 1, kind: 1 });
MemoryEntitySchema.index({ userId: 1, aliases: 1 });

export const MemoryEntityModel: Model<IMemoryEntityDoc> =
  (mongoose.models.MemoryEntity as Model<IMemoryEntityDoc>) ||
  mongoose.model<IMemoryEntityDoc>("MemoryEntity", MemoryEntitySchema);
