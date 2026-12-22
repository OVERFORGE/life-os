import mongoose, { Schema, Document, Model } from "mongoose";

export interface ILifeEraDoc extends Document {
  userId: string;
  eraId: string;
  fromDate: string;
  toDate: string | null;
  dominantState: string;
  direction: "up" | "down" | "flat" | "chaotic";
  volatility: number;
  stability: number;
  confidence: number;
  title: string;
  subtitle: string;
  theme: string;
  story: string;
  risks: string[];
  opportunities: string[];
  summaryVector: {
    avgCapacity: number | null;
    avgStrain: number | null;
    avgSleepRecovery: number | null;
    avgMood: number | null;
    avgExecutionVelocity: number | null;
  };
  lastEventId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const LifeEraSchema = new Schema<ILifeEraDoc>(
  {
    userId: { type: String, required: true, index: true },
    eraId: { type: String, required: true },
    fromDate: { type: String, required: true },
    toDate: { type: String, default: null },
    dominantState: { type: String, required: true },
    direction: {
      type: String,
      enum: ["up", "down", "flat", "chaotic"],
      required: true,
    },
    volatility: { type: Number, required: true, default: 0 },
    stability: { type: Number, required: true, default: 1 },
    confidence: { type: Number, required: true, default: 0.5 },
    title: { type: String, required: true },
    subtitle: { type: String, required: true },
    theme: { type: String, required: true },
    story: { type: String, required: true },
    risks: { type: [String], default: [] },
    opportunities: { type: [String], default: [] },
    summaryVector: {
      avgCapacity: { type: Number, default: null },
      avgStrain: { type: Number, default: null },
      avgSleepRecovery: { type: Number, default: null },
      avgMood: { type: Number, default: null },
      avgExecutionVelocity: { type: Number, default: null },
    },
    lastEventId: { type: String, default: null },
  },
  { timestamps: true }
);

LifeEraSchema.index({ userId: 1, eraId: 1 }, { unique: true });

export const LifeEraModel: Model<ILifeEraDoc> =
  mongoose.models.LifeEra || mongoose.model<ILifeEraDoc>("LifeEra", LifeEraSchema);
