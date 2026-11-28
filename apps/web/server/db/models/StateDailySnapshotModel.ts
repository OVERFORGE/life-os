import mongoose, { Schema, Document, Model } from "mongoose";

export interface IStateDailySnapshotDoc extends Document {
  userId: string;
  date: string; // YYYY-MM-DD
  candidateState: string;
  committedState: string;
  candidateScore: number;
  confidence: number;
  skipStateHistoryCommit: boolean;
  capacityScore: number | null;
  demandScore: number | null;
  globalPressureScore: number | null;
  sleepRecoveryScore: number | null;
  strainScore: number | null;
  moodScore: number | null;
  executionVelocity: number | null;
  contextMode?: string | null;
  evidence: string[];
  lastEventId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const StateDailySnapshotSchema = new Schema<IStateDailySnapshotDoc>(
  {
    userId: { type: String, required: true, index: true },
    date: { type: String, required: true, index: true },
    candidateState: { type: String, required: true },
    committedState: { type: String, required: true },
    candidateScore: { type: Number, required: true, default: 0 },
    confidence: { type: Number, required: true, default: 0 },
    skipStateHistoryCommit: { type: Boolean, default: false },
    capacityScore: { type: Number, default: null },
    demandScore: { type: Number, default: null },
    globalPressureScore: { type: Number, default: null },
    sleepRecoveryScore: { type: Number, default: null },
    strainScore: { type: Number, default: null },
    moodScore: { type: Number, default: null },
    executionVelocity: { type: Number, default: null },
    contextMode: { type: String, default: null },
    evidence: { type: [String], default: [] },
    lastEventId: { type: String, default: null },
  },
  { timestamps: true }
);

StateDailySnapshotSchema.index({ userId: 1, date: 1 }, { unique: true });

export const StateDailySnapshotModel: Model<IStateDailySnapshotDoc> =
  mongoose.models.StateDailySnapshot ||
  mongoose.model<IStateDailySnapshotDoc>("StateDailySnapshot", StateDailySnapshotSchema);
