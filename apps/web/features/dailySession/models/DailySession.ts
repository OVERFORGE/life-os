import mongoose from "mongoose";

const DailySessionSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, required: true },
        date: { type: String, required: true },

        wakeTime: { type: String },
        sleepTime: { type: String },
        wakeTimestampUtc: { type: Number, default: null },
        sleepTimestampUtc: { type: Number, default: null },
        estimatedSleepWindowEndUtc: { type: Number, default: null },
        wakingWindowMinutes: { type: Number, default: null },
        configuredCheckinCount: { type: Number, default: null },
        autoClosed: { type: Boolean, default: false },

        isComplete: { type: Boolean, default: false },
        version: { type: Number, default: 0 },
        mutationEpoch: { type: Number, default: 0 },
        recentMutationReceipts: { type: [mongoose.Schema.Types.Mixed], default: [] },
    },
    { timestamps: true }
);

DailySessionSchema.index({ userId: 1, date: 1 }, { unique: true });

export const DailySession =
    mongoose.models.DailySession ||
    mongoose.model("DailySession", DailySessionSchema);