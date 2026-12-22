import mongoose, { Schema, Document, Model } from "mongoose";

export interface ICoreMemoryBlockDoc extends Document {
  userId: mongoose.Types.ObjectId;
  blockKey: string;
  title: string;
  content: string;
  supportingMemoryIds: string[];
  lastCuratedAt: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const CoreMemoryBlockSchema = new Schema<ICoreMemoryBlockDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    blockKey: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    supportingMemoryIds: {
      type: [String],
      default: [],
    },
    lastCuratedAt: {
      type: Date,
      default: Date.now,
    },
    version: {
      type: Number,
      default: 1,
    },
  },
  {
    timestamps: true,
  }
);

CoreMemoryBlockSchema.index({ userId: 1, blockKey: 1 }, { unique: true });

export const CoreMemoryBlockModel: Model<ICoreMemoryBlockDoc> =
  (mongoose.models.CoreMemoryBlock as Model<ICoreMemoryBlockDoc>) ||
  mongoose.model<ICoreMemoryBlockDoc>("CoreMemoryBlock", CoreMemoryBlockSchema);
