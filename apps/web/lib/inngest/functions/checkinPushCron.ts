import { inngest } from "../client";
import { connectDB } from "@/server/db/connect";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { sendDataPushToUser } from "@/server/services/fcmPushService";

/**
 * High-priority FCM push fallback for due check-in slots.
 * Wakes Android even when the app hasn't been opened all day or Doze delayed local alarms.
 */
export const checkinPushCronFunction = inngest.createFunction(
  {
    id: "checkin-push-cron",
    name: "Check-In High-Priority Push Fallback",
    retries: 1,
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }: { step: any }) => {
    return await step.run("dispatch-due-checkin-pushes", async () => {
      await connectDB();
      const now = Date.now();
      const windowStart = now - 20 * 60_000;
      const windowEnd = now + 2 * 60_000;

      const schedules: any[] = await DailyCheckinScheduleModel.find({
        "slots.status": "PENDING",
        "slots.scheduledAtUtc": { $gte: windowStart, $lte: windowEnd },
      })
        .limit(100)
        .lean();

      let pushed = 0;
      for (const doc of schedules) {
        const slots: any[] = Array.isArray(doc.slots) ? doc.slots : [];
        let changed = false;
        const nextSlots = [...slots];

        for (let i = 0; i < nextSlots.length; i++) {
          const s = nextSlots[i];
          if (
            s.status === "PENDING" &&
            typeof s.scheduledAtUtc === "number" &&
            s.scheduledAtUtc >= windowStart &&
            s.scheduledAtUtc <= windowEnd &&
            !s.pushNotifiedAtUtc
          ) {
            const isWake = s.slotIndex === 0;
            const title = isWake ? "Morning Check-In" : "Energy & Stress Pulse";
            const body = isWake
              ? "How did you sleep & feel this morning?"
              : "Quick 5-second pulse check";
            const promptId = isWake ? `wake_${doc.date}` : `slot_${doc.date}_${s.slotIndex}`;

            await sendDataPushToUser(
              String(doc.userId),
              {
                type: "CHECKIN_DUE",
                promptId,
                kind: isWake ? "MORNING_WAKE_CHECKIN" : "ENERGY_STRESS_PULSE",
                date: String(doc.date),
                slotIndex: String(s.slotIndex),
                title,
                subtitle: body,
              },
              { title, body }
            );
            nextSlots[i] = { ...s, pushNotifiedAtUtc: now };
            changed = true;
            pushed++;
          }
        }

        if (changed) {
          await DailyCheckinScheduleModel.updateOne(
            { _id: doc._id },
            { $set: { slots: nextSlots } }
          );
        }
      }

      return { scannedSchedules: schedules.length, pushed };
    });
  }
);
