// server/db/models/DailyLog.ts

import mongoose, { Schema, model, models } from "mongoose";

/**
 * DailyLog
 *
 * Existing structure stays
 * We only add `signals` map for dynamic user-defined signals.
 */

const DailyLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },

    date: { type: String, required: true }, // yyyy-mm-dd

    mental: {
      mood: Number,
      energy: Number,
      stress: Number,
      anxiety: Number,
      focus: Number,
      notes: String,
      scaleVersion: { type: Number, enum: [5, 10], default: undefined },
      energyCheckins: [
        {
          timestampUtc: { type: Number, required: true },
          energy: { type: Number, required: true },
          mood: Number,
          strain: Number,
          source: String,
        },
      ],
      eodMood: Number,
      eodStrain: Number,
    },

    sleep: {
      hours: Number,
      quality: Number,
      morningQualityScale: { type: Number, enum: [5, 10], default: undefined },
      regularityDeltaMin: Number,
      sleepTime: String,
      wakeTime: String,
      sleepStartUtc: Number,
      wakeEndUtc: Number,
      source: {
        type: String,
        enum: [
          "MANUAL_EDIT",
          "EXPLICIT_SLEEP_ALARM",
          "WEARABLE",
          "ANDROID_SLEEP_API",
          "PASSIVE_SCREEN_HEURISTIC",
        ],
        default: undefined,
      },
      confidence: Number,
      naps: [
        {
          napId: String,
          startUtc: Number,
          endUtc: Number,
          durationMinutes: Number,
          refreshedScore: Number,
          alarmId: String,
          promotedToMainSleep: Boolean,
        },
      ],
    },

    physical: {
      gym: Boolean,
      workoutType: String,
      calories: Number,
      meals: Number,
      dietNote: String,
      steps: Number,
      bodyFeeling: String,
      painNote: String,
    },

    work: {
      deepWorkHours: Number,
      coded: Boolean,
      executioners: Boolean,
      studied: Boolean,
      mainWork: String,
    },

    habits: {
      gym: Boolean,
      reading: Boolean,
      meditation: Boolean,
      coding: Boolean,
      content: Boolean,
      learning: Boolean,
      noFap: Boolean,
      socialMediaOveruse: Boolean,
    },

    planning: {
      plannedTasks: Number,
      completedTasks: Number,
      reasonNotCompleted: String,
    },

    reflection: {
      win: String,
      mistake: String,
      learned: String,
      bothering: String,
    },

    /**
     * ✅ NEW: Dynamic Signals
     *
     * Example:
     * signals: {
     *   water: 2.7,
     *   sunlight: 30,
     *   protein: 120
     * }
     */
    signals: {
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Optimistic Concurrency & Outbox Fencing
    version: { type: Number, default: 0 },
    mutationEpoch: { type: Number, default: 0 },
    recentMutationReceipts: { type: [Object], default: [] },
  },
  { timestamps: true }
);

DailyLogSchema.index({ userId: 1, date: 1 }, { unique: true });

export const DailyLog =
  models.DailyLog || model("DailyLog", DailyLogSchema);
