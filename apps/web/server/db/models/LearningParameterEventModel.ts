import mongoose, { Schema, Document, Model } from "mongoose";

export interface ILearningParameterEventDoc extends Document {
  userId: string;
  parameterKey: string;
  archetypeKey?: string | null;
  previousValue: number | null;
  newValue: number;
  delta: number;
  confidence: number;
  sampleCount: number;
  sourceEventId?: string | null;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const LearningParameterEventSchema = new Schema<ILearningParameterEventDoc>(
  {
    userId: { type: String, required: true, index: true },
    parameterKey: { type: String, required: true, index: true },
    archetypeKey: { type: String, default: null },
    previousValue: { type: Number, default: null },
    newValue: { type: Number, required: true },
    delta: { type: Number, required: true },
    confidence: { type: Number, required: true, default: 0.5 },
    sampleCount: { type: Number, required: true, default: 1 },
    sourceEventId: { type: String, default: null },
    occurredAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

LearningParameterEventSchema.index({ userId: 1, parameterKey: 1, occurredAt: -1 });

export const LearningParameterEventModel: Model<ILearningParameterEventDoc> =
  mongoose.models.LearningParameterEvent ||
  mongoose.model<ILearningParameterEventDoc>(
    "LearningParameterEvent",
    LearningParameterEventSchema
  );
