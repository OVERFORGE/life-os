import { Schema, model, models } from "mongoose";

const SessionSchema = new Schema(
  {
    userId:       { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sessionToken: { type: String, required: true, index: true }, // unique per-session token ID
    deviceId:     { type: String, default: null, index: true }, // persistent client/device installation ID
    deviceName:   { type: String, default: "" },
    deviceType:   { type: String, enum: ["mobile", "desktop", "tablet", "web"], default: "web" },
    platform:     { type: String, default: "Web Browser" }, // "Web Browser" | "Desktop App" | "Mobile App"
    browser:      { type: String, default: "Unknown" },
    os:           { type: String, default: "Unknown" },
    ipAddress:    { type: String, default: "" },
    lastActive:   { type: Date, default: Date.now },
    isRevoked:    { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

SessionSchema.index({ userId: 1, isRevoked: 1, lastActive: -1 });
SessionSchema.index({ userId: 1, deviceId: 1 });

// Reload schema on Next.js HMR if new deviceId/deviceName fields aren't registered yet
if (models.Session && (!models.Session.schema.path("deviceId") || !models.Session.schema.path("deviceName"))) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mongoose = require("mongoose");
    mongoose.deleteModel("Session");
  } catch {
    delete (models as Record<string, unknown>).Session;
  }
}

export const Session = models.Session || model("Session", SessionSchema);
