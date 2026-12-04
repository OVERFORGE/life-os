import mongoose, { Schema, model, models } from "mongoose";

const SimulationDaySnapshotSchema = new Schema(
  {
    runUid: { type: String, required: true, index: true },
    personaUid: { type: String, required: true, index: true },
    virtualUserId: { type: String, required: true, index: true },
    dayIndex: { type: Number, required: true },
    date: { type: String, required: true },
    mode: {
      type: String,
      enum: ["full_pipeline", "fast_in_memory", "fast_memory"],
      required: true,
    },
    inputs: { type: Schema.Types.Mixed, default: {} },
    calculatedState: { type: Schema.Types.Mixed, default: {} },
    events: { type: [Schema.Types.Mixed], default: [] },
    canonicalProjection: { type: Schema.Types.Mixed, default: null },
    canonicalDayHash: { type: String, required: true },
    cumulativeHash: { type: String, default: null },
    anomalies: { type: [Schema.Types.Mixed], default: [] },
    outboxStats: { type: Schema.Types.Mixed, default: null },
    durationMs: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    collection: "simulation_day_snapshots",
  }
);

SimulationDaySnapshotSchema.index({ runUid: 1, dayIndex: 1 }, { unique: true });
SimulationDaySnapshotSchema.index({ virtualUserId: 1, date: 1 });

export const SimulationDaySnapshotModel =
  models.SimulationDaySnapshot ||
  model("SimulationDaySnapshot", SimulationDaySnapshotSchema);
