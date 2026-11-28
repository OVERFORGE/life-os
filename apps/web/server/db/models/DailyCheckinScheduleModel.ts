import mongoose, { Schema, Document, Model } from "mongoose";

export interface ICheckinSlotSubdoc {
  slotIndex: number;
  kind: "MORNING_SLEEP_AND_ENERGY" | "ENERGY_PULSE" | "EOD_REFLECTION";
  scheduledAtUtc: number;
  expireAtUtc: number;
  status:
    | "PENDING"
    | "SNOOZED"
    | "COMPLETED"
    | "SKIPPED"
    | "MISSED"
    | "SUPPRESSED"
    | "CANCELLED_BY_RESCHEDULE";
  snoozeCount: number;
  suppressedByEventId?: string | null;
  completedAtUtc?: number | null;
  energyValue?: number | null;
  sleepQualityValue?: number | null;
}

export interface IDailyCheckinScheduleDoc extends Document {
  userId: string;
  date: string; // YYYY-MM-DD
  timezone: string;
  wakeTimestampUtc: number;
  targetSleepTimestampUtc: number;
  wakingWindowMinutes: number;
  intervalMinutes: number;
  configuredCount: number;
  eodPromptAtUtc: number;
  slots: ICheckinSlotSubdoc[];
  lastEventId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const CheckinSlotSubSchema = new Schema<ICheckinSlotSubdoc>(
  {
    slotIndex: { type: Number, required: true },
    kind: {
      type: String,
      enum: ["MORNING_SLEEP_AND_ENERGY", "ENERGY_PULSE", "EOD_REFLECTION"],
      required: true,
    },
    scheduledAtUtc: { type: Number, required: true },
    expireAtUtc: { type: Number, required: true },
    status: {
      type: String,
      enum: [
        "PENDING",
        "SNOOZED",
        "COMPLETED",
        "SKIPPED",
        "MISSED",
        "SUPPRESSED",
        "CANCELLED_BY_RESCHEDULE",
      ],
      default: "PENDING",
    },
    snoozeCount: { type: Number, default: 0 },
    suppressedByEventId: { type: String, default: null },
    completedAtUtc: { type: Number, default: null },
    energyValue: { type: Number, default: null },
    sleepQualityValue: { type: Number, default: null },
  },
  { _id: false }
);

const DailyCheckinScheduleSchema = new Schema<IDailyCheckinScheduleDoc>(
  {
    userId: { type: String, required: true, index: true },
    date: { type: String, required: true, index: true },
    timezone: { type: String, required: true, default: "UTC" },
    wakeTimestampUtc: { type: Number, required: true },
    targetSleepTimestampUtc: { type: Number, required: true },
    wakingWindowMinutes: { type: Number, required: true },
    intervalMinutes: { type: Number, required: true },
    configuredCount: { type: Number, required: true },
    eodPromptAtUtc: { type: Number, required: true },
    slots: { type: [CheckinSlotSubSchema], default: [] },
    lastEventId: { type: String, default: null },
  },
  { timestamps: true }
);

DailyCheckinScheduleSchema.index({ userId: 1, date: 1 }, { unique: true });

export const DailyCheckinScheduleModel: Model<IDailyCheckinScheduleDoc> =
  mongoose.models.DailyCheckinSchedule ||
  mongoose.model<IDailyCheckinScheduleDoc>(
    "DailyCheckinSchedule",
    DailyCheckinScheduleSchema
  );
