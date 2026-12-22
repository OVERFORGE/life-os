import mongoose, { Schema, Document, Model } from "mongoose";

export interface IMemoryEdgeDoc extends Document {
  edgeId: string;
  userId: mongoose.Types.ObjectId;
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  label?: string;
  confidence: number;
  validFrom: Date;
  validTo: Date | null;
  txFrom: Date;
  txTo: Date | null;
  sourceMemoryIds: string[];
  sourceRecordId?: string;
  supersededByEdgeId?: string;
  lifecycleStatus: "active" | "superseded" | "quarantined";
  createdAt: Date;
  updatedAt: Date;
}

const MemoryEdgeSchema = new Schema<IMemoryEdgeDoc>(
  {
    edgeId: {
      type: String,
      required: true,
      unique: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    fromEntityId: {
      type: String,
      required: true,
    },
    toEntityId: {
      type: String,
      required: true,
    },
    relationType: {
      type: String,
      required: true,
    },
    label: {
      type: String,
    },
    confidence: {
      type: Number,
      default: 0.85,
    },
    validFrom: {
      type: Date,
      required: true,
      default: Date.now,
    },
    validTo: {
      type: Date,
      default: null,
    },
    txFrom: {
      type: Date,
      required: true,
      default: Date.now,
    },
    txTo: {
      type: Date,
      default: null,
    },
    sourceMemoryIds: {
      type: [String],
      default: [],
    },
    sourceRecordId: {
      type: String,
    },
    supersededByEdgeId: {
      type: String,
    },
    lifecycleStatus: {
      type: String,
      enum: ["active", "superseded", "quarantined"],
      default: "active",
    },
  },
  {
    timestamps: true,
  }
);

MemoryEdgeSchema.index({ userId: 1, fromEntityId: 1, validTo: 1 });
MemoryEdgeSchema.index({ userId: 1, toEntityId: 1, validTo: 1 });
MemoryEdgeSchema.index({ userId: 1, fromEntityId: 1, toEntityId: 1, relationType: 1 });

export const MemoryEdgeModel: Model<IMemoryEdgeDoc> =
  (mongoose.models.MemoryEdge as Model<IMemoryEdgeDoc>) ||
  mongoose.model<IMemoryEdgeDoc>("MemoryEdge", MemoryEdgeSchema);
