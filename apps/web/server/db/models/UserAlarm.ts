import mongoose, { Schema, model, models } from "mongoose";

export type AlarmPurpose = "WAKE_UP" | "NAP_WAKE" | "REMINDER";
export type AlarmStatus =
  | "SCHEDULED"
  | "RINGING"
  | "SNOOZED"
  | "DISMISSED"
  | "CANCELLED"
  | "EXPIRED";

export interface IUserAlarm {
  userId: string;
  alarmId: string;
  groupId: string | null;
  label: string;
  purpose: AlarmPurpose;
  triggerAtUtc: number;
  timezone: string;
  localDate: string;
  localTime: string;
  linkedOccurrenceId: string | null;
  linkedEventTitle: string | null;
  offsetMinutes: number | null;
  recurrenceDays: number[];
  enabled: boolean;
  soundUri: string | null;
  soundTitle: string | null;
  vibrate: boolean;
  gradualVolume: boolean;
  routines: {
    morningBrief?: boolean;
    spotifyAutoPlay?: boolean;
  };
  status: AlarmStatus;
  snoozeCount: number;
  snoozeUntilUtc: number | null;
  lastRangAtUtc: number | null;
  dismissedAtUtc: number | null;
  wakeConfirmedAtUtc: number | null;
  syncedDeviceIds: string[];
  syncVersion: number;
  source: string;
}

const UserAlarmSchema = new Schema<IUserAlarm>(
  {
    userId: { type: String, required: true, index: true },
    alarmId: { type: String, required: true, unique: true },
    groupId: { type: String, default: null, index: true },
    label: { type: String, default: "Wake up" },
    purpose: {
      type: String,
      enum: ["WAKE_UP", "NAP_WAKE", "REMINDER"],
      default: "WAKE_UP",
    },
    triggerAtUtc: { type: Number, required: true, index: true },
    timezone: { type: String, default: "UTC" },
    localDate: { type: String, required: true },
    localTime: { type: String, required: true },
    linkedOccurrenceId: { type: String, default: null },
    linkedEventTitle: { type: String, default: null },
    offsetMinutes: { type: Number, default: null },
    recurrenceDays: { type: [Number], default: [] },
    enabled: { type: Boolean, default: true },
    soundUri: { type: String, default: null },
    soundTitle: { type: String, default: null },
    vibrate: { type: Boolean, default: true },
    gradualVolume: { type: Boolean, default: false },
    routines: {
      morningBrief: { type: Boolean, default: false },
      spotifyAutoPlay: { type: Boolean, default: false },
    },
    status: {
      type: String,
      enum: ["SCHEDULED", "RINGING", "SNOOZED", "DISMISSED", "CANCELLED", "EXPIRED"],
      default: "SCHEDULED",
      index: true,
    },
    snoozeCount: { type: Number, default: 0 },
    snoozeUntilUtc: { type: Number, default: null },
    lastRangAtUtc: { type: Number, default: null },
    dismissedAtUtc: { type: Number, default: null },
    wakeConfirmedAtUtc: { type: Number, default: null },
    syncedDeviceIds: { type: [String], default: [] },
    syncVersion: { type: Number, default: 1 },
    source: { type: String, default: "aven" },
  },
  { timestamps: true }
);

UserAlarmSchema.index({ userId: 1, status: 1, triggerAtUtc: 1 });

export const UserAlarm =
  models.UserAlarm || model<IUserAlarm>("UserAlarm", UserAlarmSchema);
