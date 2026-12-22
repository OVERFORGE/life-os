import mongoose, { Schema, Document, Model } from "mongoose";

export interface IMemorySuppressionTombstoneDoc extends Document {
  userId: mongoose.Types.ObjectId;
  sourceRefId?: string;
  contentHash: string;
  slotKey?: string;
  suppressedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MemorySuppressionTombstoneSchema = new Schema<IMemorySuppressionTombstoneDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sourceRefId: {
      type: String,
    },
    contentHash: {
      type: String,
      required: true,
    },
    slotKey: {
      type: String,
    },
    suppressedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

MemorySuppressionTombstoneSchema.index({ userId: 1, contentHash: 1 }, { unique: true });
MemorySuppressionTombstoneSchema.index({ userId: 1, sourceRefId: 1, contentHash: 1 });

export const MemorySuppressionTombstone: Model<IMemorySuppressionTombstoneDoc> =
  (mongoose.models.MemorySuppressionTombstone as Model<IMemorySuppressionTombstoneDoc>) ||
  mongoose.model<IMemorySuppressionTombstoneDoc>(
    "MemorySuppressionTombstone",
    MemorySuppressionTombstoneSchema
  );
