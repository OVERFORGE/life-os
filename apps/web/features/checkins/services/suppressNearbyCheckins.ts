import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import {
  checkinSuppressionEngine,
  SchedulerCheckinScheduleDTO,
} from "@life-os/execution-kernel";

export async function suppressNearbyCheckinsForVoluntaryEnergy(
  userId: string,
  date: string,
  eventTimestampUtc: number,
  eventId: string
): Promise<void> {
  const scheduleDoc: any = await DailyCheckinScheduleModel.findOne({ userId, date });
  if (!scheduleDoc || !Array.isArray(scheduleDoc.slots) || scheduleDoc.slots.length === 0) {
    return;
  }

  const dto: SchedulerCheckinScheduleDTO = {
    userId: String(scheduleDoc.userId),
    date: scheduleDoc.date,
    wakeTimestampUtc: scheduleDoc.wakeTimestampUtc,
    targetSleepTimestampUtc: scheduleDoc.targetSleepTimestampUtc,
    wakingWindowMinutes: scheduleDoc.wakingWindowMinutes,
    intervalMinutes: scheduleDoc.intervalMinutes || 240,
    configuredCount: scheduleDoc.configuredCount,
    eodPromptAtUtc: scheduleDoc.eodPromptAtUtc,
    slots: scheduleDoc.slots.map((s: any) => ({
      slotIndex: s.slotIndex,
      kind: s.kind,
      scheduledAtUtc: s.scheduledAtUtc,
      expireAtUtc: s.expireAtUtc,
      status: s.status,
      snoozeCount: s.snoozeCount ?? 0,
      suppressedByEventId: s.suppressedByEventId,
      completedAtUtc: s.completedAtUtc,
      energyValue: s.energyValue,
      sleepQualityValue: s.sleepQualityValue,
    })),
  };

  const res = checkinSuppressionEngine.suppressForVoluntaryEnergy(
    dto,
    eventId,
    eventTimestampUtc,
    "DIRECT_USER",
    1.0
  );

  let changed = false;
  for (const updatedSlot of res.slots) {
    const target = scheduleDoc.slots.find(
      (s: any) => s.slotIndex === updatedSlot.slotIndex
    );
    if (target && target.status !== updatedSlot.status) {
      target.status = updatedSlot.status;
      target.suppressedByEventId = updatedSlot.suppressedByEventId;
      changed = true;
    }
  }
  if (changed) {
    await scheduleDoc.save();
  }
}
