import mongoose, { Schema, Document, Model } from "mongoose";

export interface IMemoryCausalCounterDoc extends Document {
  userId: string;
  scope: string;
  nextSeq: number;
  createdAt: Date;
  updatedAt: Date;
}

const MemoryCausalCounterSchema = new Schema<IMemoryCausalCounterDoc>(
  {
    userId: {
      type: String,
      required: true,
    },
    scope: {
      type: String,
      required: true,
      default: "memory_ledger",
    },
    nextSeq: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

MemoryCausalCounterSchema.index({ userId: 1, scope: 1 }, { unique: true });

export const MemoryCausalCounter: Model<IMemoryCausalCounterDoc> =
  (mongoose.models.MemoryCausalCounter as Model<IMemoryCausalCounterDoc>) ||
  mongoose.model<IMemoryCausalCounterDoc>("MemoryCausalCounter", MemoryCausalCounterSchema);
