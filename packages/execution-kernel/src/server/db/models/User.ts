import mongoose, { Schema, model, models } from "mongoose";
import bcrypt from "bcryptjs";

const UserSchema = new Schema(
  {
    name: String,
    email: { type: String, unique: true },
    password: { type: String, select: false }, // Don't return by default
    avatar: String,
    gender: String,
    age: Number,
    weight: Number, // Stored in unified KGs
    height: Number,
    heightUnit: { type: String, default: 'cm', enum: ['cm', 'ft'] },
    targetCalories: { type: Number, default: 2000 },
    maintenanceCalories: { type: Number, default: 2200 },
    dietMode: { 
      type: String, 
      enum: ['bulk', 'slight_bulk', 'recomp', 'slight_cut', 'cut'], 
      default: 'recomp' 
    },
    dietModeCalorieOffset: { type: Number, default: 0 }, // kcal above/below maintenance
    settings: {
      timezone: String,
      weekStartsOn: Number,
      units: {
        weight: String,
        calories: String,
      },
    },
    preferences: {
      weightReminderEnabled: { type: Boolean, default: true },
      weightReminderDay:     { type: Number, default: 0 },   // 0=Sun, 1=Mon...6=Sat
      weightReminderHour:    { type: Number, default: 9 },   // 9 = 9:00 AM local time
      dayRolloverHour:       { type: Number, default: 4 },   // 4 = 4:00 AM (hours before count as prev day)
      usualSleepTime:        { type: String, default: "23:30" }, // HH:MM 24h local
      usualWakeTime:         { type: String, default: "07:30" }, // HH:MM 24h local
      windDownTime:          { type: String, default: null }, // HH:MM 24h local (null = disabled until user sets one)
      energyCheckinCount:    { type: Number, default: 4, min: 1, max: 8 },
      checkinIntervalHours:  { type: Number, default: null }, // 1 | 2 | 3 | 4 hours between energy pulses
      checkinMode:           { type: String, enum: ["auto_waking_window", "manual"], default: "auto_waking_window" },
      ambientFocusEnabled:   { type: Boolean, default: false },
      savedLocations: [
        {
          name: String,
          lat: Number,
          lng: Number,
          radius: Number,
          voiceAssistantEnabled: Boolean,
        }
      ],
      phoneticName: { type: String, default: "" },
      pronunciationPreference: {
        mode: { type: String, enum: ["auto", "custom", "voice_sample"], default: "auto" },
        phoneticSpelling: { type: String, default: "" },
      },
      mobileShortcuts: { type: [String], default: undefined },
      ambientSpontaneousVoice: { type: Boolean, default: false },
      wakeWordEnabled: { type: Boolean, default: true },
      hudEnabled: { type: Boolean, default: true },
      localVoice: {
        type: String,
        enum: ["bm_george", "bm_daniel", "bm_lewis", "af_heart", "af_bella"],
        default: "bm_george",
      },
      preferLocalVoice: { type: Boolean, default: true },
    },
    isSynthetic: { type: Boolean, default: false },
    simulationRunId: { type: String, index: { sparse: true } },
    version: { type: Number, default: 0 },
    mutationEpoch: { type: Number, default: 0 },
    recentMutationReceipts: { type: [Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

// Pre-save hook to hash passwords automatically when they're modified
UserSchema.pre("save", async function () {
  if (!this.isModified("password") || !this.password) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

if (
  models.User &&
  (!models.User.schema.path("preferences.windDownTime") ||
    !models.User.schema.path("preferences.checkinIntervalHours") ||
    !models.User.schema.path("preferences.mobileShortcuts") ||
    !models.User.schema.path("preferences.ambientSpontaneousVoice") ||
    !models.User.schema.path("preferences.wakeWordEnabled") ||
    !models.User.schema.path("preferences.hudEnabled") ||
    !models.User.schema.path("preferences.localVoice") ||
    !models.User.schema.path("preferences.preferLocalVoice"))
) {
  try {
    mongoose.deleteModel("User");
  } catch {
    delete (models as Record<string, unknown>).User;
  }
}

export const User = models.User || model("User", UserSchema);
