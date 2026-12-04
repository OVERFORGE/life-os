import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { DailyLog } from "@/server/db/models/DailyLog";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import { dailyCheckinScheduler, CheckinSlotDTO } from "@life-os/execution-kernel";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const body: any = await req.json().catch(() => ({}));
  const { date, slotIndex, action, energy, sleepQuality, sleepHours, strain, snoozeMinutes } = body;

  if (typeof slotIndex !== "number" || !["complete", "snooze", "skip"].includes(action)) {
    return NextResponse.json(
      { error: "slotIndex (number) and action (complete|snooze|skip) are required" },
      { status: 400 }
    );
  }

  await connectDB();

  const doc: any = date
    ? await DailyCheckinScheduleModel.findOne({ userId, date })
    : await DailyCheckinScheduleModel.findOne({ userId }).sort({ date: -1 });

  if (!doc) {
    return NextResponse.json({ error: "Check-in schedule not found" }, { status: 404 });
  }

  const targetIdx = doc.slots.findIndex((s: any) => s.slotIndex === slotIndex);
  if (targetIdx === -1) {
    return NextResponse.json({ error: "Check-in slot not found" }, { status: 404 });
  }

  const currentSlot = doc.slots[targetIdx];
  const nowUtc = Date.now();

  if (action === "skip") {
    currentSlot.status = "SKIPPED";
    await doc.save();
    return NextResponse.json({ schedule: doc.toObject(), slot: currentSlot.toObject() });
  }

  if (action === "snooze") {
    const nextSlot = doc.slots
      .filter((s: any) => s.slotIndex > slotIndex && (s.status === "PENDING" || s.status === "SNOOZED"))
      .sort((a: any, b: any) => a.scheduledAtUtc - b.scheduledAtUtc)[0];

    const dtoSlot: CheckinSlotDTO = {
      slotIndex: currentSlot.slotIndex,
      kind: currentSlot.kind,
      scheduledAtUtc: currentSlot.scheduledAtUtc,
      expireAtUtc: currentSlot.expireAtUtc,
      status: currentSlot.status,
      snoozeCount: currentSlot.snoozeCount ?? 0,
    };

    const updated = dailyCheckinScheduler.applySnooze(
      dtoSlot,
      nowUtc,
      nextSlot ? nextSlot.scheduledAtUtc : null,
      typeof snoozeMinutes === "number" ? snoozeMinutes : undefined
    );

    currentSlot.scheduledAtUtc = updated.scheduledAtUtc;
    currentSlot.snoozeCount = updated.snoozeCount;
    currentSlot.status = updated.status;
    await doc.save();

    return NextResponse.json({ schedule: doc.toObject(), slot: currentSlot.toObject() });
  }

  // action === "complete"
  if (typeof energy !== "number" || energy < 1 || energy > 5) {
    return NextResponse.json({ error: "energy must be between 1 and 5" }, { status: 400 });
  }

  const clampedEnergy = Math.round(energy);
  const clampedSleepQuality =
    typeof sleepQuality === "number" && sleepQuality >= 1 && sleepQuality <= 5
      ? Math.round(sleepQuality)
      : undefined;
  const clampedStrain =
    typeof strain === "number" && strain >= 1 && strain <= 5
      ? Math.round(strain)
      : undefined;
  const validSleepHours =
    typeof sleepHours === "number" && sleepHours >= 1 && sleepHours <= 16
      ? Number(sleepHours.toFixed(2))
      : undefined;

  currentSlot.status = "COMPLETED";
  currentSlot.completedAtUtc = nowUtc;
  currentSlot.energyValue = clampedEnergy;
  if (clampedSleepQuality !== undefined) {
    currentSlot.sleepQualityValue = clampedSleepQuality;
  }
  await doc.save();

  // Append to DailyLog.mental.energyCheckins and update latest energy / sleep quality via Outbox
  const existingLog: any = await DailyLog.findOne({ userId, date: doc.date }).lean();
  const prevCheckins: any[] = Array.isArray(existingLog?.mental?.energyCheckins)
    ? existingLog.mental.energyCheckins
    : [];

  const updatedCheckins = [
    ...prevCheckins,
    {
      timestampUtc: nowUtc,
      energy: clampedEnergy,
      ...(clampedStrain !== undefined ? { strain: clampedStrain } : {}),
      source: `checkin_slot_${slotIndex}`,
    },
  ];

  const dotUpdates: Record<string, any> = {
    "mental.energy": clampedEnergy,
    "mental.scaleVersion": 5,
    "mental.energyCheckins": updatedCheckins,
  };

  if (clampedStrain !== undefined) {
    dotUpdates["mental.stress"] = clampedStrain;
  }

  if (clampedSleepQuality !== undefined) {
    dotUpdates["sleep.quality"] = clampedSleepQuality;
    dotUpdates["sleep.morningQualityScale"] = 5;
  }

  if (validSleepHours !== undefined) {
    dotUpdates["sleep.hours"] = validSleepHours;
  }

  await upsertDailyLogWithOutbox({
    userId,
    date: doc.date,
    dotUpdates,
    preserveSignals: true,
    options: {
      clientMutationId: `mut_checkin_${userId}_${doc.date}_${slotIndex}_${nowUtc}`,
      source: "web.checkins.respond",
    },
  });

  return NextResponse.json({
    schedule: doc.toObject(),
    slot: currentSlot.toObject(),
  });
}
