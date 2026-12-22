import mongoose, { Schema, Document, Model } from "mongoose";

export interface IStateHistoryDoc extends Document {
  userId: string;
  state: string;
  startDate: string; // YYYY-MM-DD
  endDate: string | null; // YYYY-MM-DD or null if ongoing
  durationDays: number;
  contextMode?: string | null;
  confidence: number;
  avgCapacity: number | null;
  avgStrain: number | null;
  avgSleepRecovery: number | null;
  avgExecutionVelocity: number | null;
  avgMood: number | null;
  pendingCandidateState?: string | null;
  pendingDays: number;
  lastCommittedScore: number;
  lastCommittedDate?: string | null;
  reason?: string | null;
  lastEventId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const StateHistorySchema = new Schema<IStateHistoryDoc>(
  {
    userId: { type: String, required: true, index: true },
    state: { type: String, required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, default: null },
    durationDays: { type: Number, required: true, default: 1 },
    contextMode: { type: String, default: null },
    confidence: { type: Number, required: true, default: 0.5 },
    avgCapacity: { type: Number, default: null },
    avgStrain: { type: Number, default: null },
    avgSleepRecovery: { type: Number, default: null },
    avgExecutionVelocity: { type: Number, default: null },
    avgMood: { type: Number, default: null },
    pendingCandidateState: { type: String, default: null },
    pendingDays: { type: Number, default: 0 },
    lastCommittedScore: { type: Number, default: 0 },
    lastCommittedDate: { type: String, default: null },
    reason: { type: String, default: null },
    lastEventId: { type: String, default: null },
  },
  { timestamps: true }
);

StateHistorySchema.index({ userId: 1, startDate: 1 });

export const StateHistoryModel: Model<IStateHistoryDoc> =
  mongoose.models.StateHistory ||
  mongoose.model<IStateHistoryDoc>("StateHistory", StateHistorySchema);
