import mongoose, { Schema, Document, Model } from "mongoose";

export interface IMemoryRetrievalSnapshotDoc extends Document {
  snapshotId: string;
  userId: string;
  query: string;
  retrievedMemoryIds: string[];
  retrievedMemories: any[];
  timestamp: number;
  policyVersion: string;
  projectionVersion: string;
  filterConfig?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const MemoryRetrievalSnapshotSchema = new Schema<IMemoryRetrievalSnapshotDoc>(
  {
    snapshotId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    query: {
      type: String,
      required: true,
    },
    retrievedMemoryIds: {
      type: [String],
      default: [],
    },
    retrievedMemories: {
      type: [Schema.Types.Mixed] as any,
      default: [],
    },
    timestamp: {
      type: Number,
      required: true,
    },
    policyVersion: {
      type: String,
      default: "v2.0",
    },
    projectionVersion: {
      type: String,
      default: "v2.0",
    },
    filterConfig: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  }
);

MemoryRetrievalSnapshotSchema.index({ userId: 1, timestamp: -1 });
MemoryRetrievalSnapshotSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const MemoryRetrievalSnapshotModel: Model<IMemoryRetrievalSnapshotDoc> =
  (mongoose.models.MemoryRetrievalSnapshot as Model<IMemoryRetrievalSnapshotDoc>) ||
  mongoose.model<IMemoryRetrievalSnapshotDoc>(
    "MemoryRetrievalSnapshot",
    MemoryRetrievalSnapshotSchema
  );
