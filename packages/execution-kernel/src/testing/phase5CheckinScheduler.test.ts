import test from "node:test";
import assert from "node:assert/strict";
import { dailyCheckinScheduler } from "../worldv2/DailyCheckinScheduler";
import { checkinSuppressionEngine } from "../worldv2/CheckinSuppressionEngine";
import { parseLocalToUTC } from "../automation/timeUtils";

function hmUtc(epochMs: number, timezone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(epochMs));
}

test("Phase 5: DailyCheckinScheduler & CheckinSuppressionEngine", async (t) => {
  await t.test("Example 1: Wake 08:00, Usual Sleep 02:00 (+1d), N=4", () => {
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    const sched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    assert.equal(sched.wakingWindowMinutes, 1080);
    assert.equal(sched.intervalMinutes, 270);
    assert.equal(sched.slots.length, 4);
    assert.equal(hmUtc(sched.slots[0].scheduledAtUtc), "08:08");
    assert.equal(sched.slots[0].kind, "MORNING_SLEEP_AND_ENERGY");
    assert.equal(hmUtc(sched.slots[1].scheduledAtUtc), "12:30");
    assert.equal(hmUtc(sched.slots[2].scheduledAtUtc), "17:00");
    assert.equal(hmUtc(sched.slots[3].scheduledAtUtc), "21:30");
    assert.equal(hmUtc(sched.eodPromptAtUtc), "01:30");
  });

  await t.test("Example 2: Wake 10:00, Usual Sleep 00:00 (+1d), N=3", () => {
    const wake = parseLocalToUTC("2026-11-20", "10:00", "UTC").getTime();
    const sched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "00:00",
      timezone: "UTC",
      energyCheckinCount: 3,
    });
    assert.equal(sched.wakingWindowMinutes, 840);
    assert.equal(sched.intervalMinutes, 280);
    assert.equal(hmUtc(sched.slots[0].scheduledAtUtc), "10:08");
    assert.equal(hmUtc(sched.slots[1].scheduledAtUtc), "14:40");
    assert.equal(hmUtc(sched.slots[2].scheduledAtUtc), "19:20");
  });

  await t.test("Example 3: Wake 06:00, Usual Sleep 23:00 (same day), N=5", () => {
    const wake = parseLocalToUTC("2026-11-20", "06:00", "UTC").getTime();
    const sched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "23:00",
      timezone: "UTC",
      energyCheckinCount: 5,
    });
    assert.equal(sched.wakingWindowMinutes, 1020);
    assert.equal(sched.intervalMinutes, 204);
    assert.equal(hmUtc(sched.slots[0].scheduledAtUtc), "06:08");
    assert.equal(hmUtc(sched.slots[1].scheduledAtUtc), "09:24");
    assert.equal(hmUtc(sched.slots[2].scheduledAtUtc), "12:48");
    assert.equal(hmUtc(sched.slots[3].scheduledAtUtc), "16:12");
    assert.equal(hmUtc(sched.slots[4].scheduledAtUtc), "19:36");
  });

  await t.test("Example 4: Wake 12:00, Usual Sleep 03:00 (+1d), N=4", () => {
    const wake = parseLocalToUTC("2026-11-20", "12:00", "UTC").getTime();
    const sched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "03:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    assert.equal(sched.wakingWindowMinutes, 900);
    assert.equal(sched.intervalMinutes, 225);
    assert.equal(hmUtc(sched.slots[0].scheduledAtUtc), "12:08");
    assert.equal(hmUtc(sched.slots[1].scheduledAtUtc), "15:45");
    assert.equal(hmUtc(sched.slots[2].scheduledAtUtc), "19:30");
    assert.equal(hmUtc(sched.slots[3].scheduledAtUtc), "23:15");
  });

  await t.test("Example 5: Missed slots transition PENDING -> MISSED after 90m grace", () => {
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    let sched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    sched.slots[0] = { ...sched.slots[0], status: "COMPLETED", completedAtUtc: wake + 10 * 60_000 };

    const at1401 = parseLocalToUTC("2026-11-20", "14:01", "UTC").getTime();
    sched = dailyCheckinScheduler.sweepExpiredSlots(sched, at1401) as typeof sched;
    assert.equal(sched.slots[1].status, "MISSED");
    assert.equal(sched.slots[2].status, "PENDING");

    const at1831 = parseLocalToUTC("2026-11-20", "18:31", "UTC").getTime();
    sched = dailyCheckinScheduler.sweepExpiredSlots(sched, at1831) as typeof sched;
    assert.equal(sched.slots[2].status, "MISSED");
    assert.equal(sched.slots[3].status, "PENDING");
  });

  await t.test("Example 6: Task feedback suppression vs passive telemetry non-suppression", () => {
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    const base = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });

    // Without currentEnergy -> zero suppression
    const noEnergy = checkinSuppressionEngine.suppressForTaskFeedback(
      base,
      "evt-0",
      parseLocalToUTC("2026-11-20", "16:30", "UTC").getTime(),
      false
    );
    assert.equal(noEnergy.slots[2].status, "PENDING");

    // With currentEnergy at 16:30 (30m before 17:00 <= 45m) -> suppresses Slot 2 only
    const withEnergy = checkinSuppressionEngine.suppressForTaskFeedback(
      base,
      "evt-1",
      parseLocalToUTC("2026-11-20", "16:30", "UTC").getTime(),
      true
    );
    assert.equal(withEnergy.slots[2].status, "SUPPRESSED");
    assert.equal(withEnergy.slots[2].suppressedByEventId, "evt-1");
    assert.equal(withEnergy.slots[3].status, "PENDING");

    // Passive telemetry provenance NEVER suppresses
    const passive = checkinSuppressionEngine.suppressForVoluntaryEnergy(
      base,
      "evt-passive",
      parseLocalToUTC("2026-11-20", "16:55", "UTC").getTime(),
      "PASSIVE_INFERENCE",
      0.95
    );
    assert.equal(passive.slots[2].status, "PENDING");

    // Voluntary DIRECT_USER at 16:40 (20m before 17:00 <= 60m) suppresses Slot 2
    const direct = checkinSuppressionEngine.suppressForVoluntaryEnergy(
      base,
      "evt-direct",
      parseLocalToUTC("2026-11-20", "16:40", "UTC").getTime(),
      "DIRECT_USER",
      0.95
    );
    assert.equal(direct.slots[2].status, "SUPPRESSED");
    assert.equal(direct.slots[3].status, "PENDING");
  });

  await t.test("Example 7: Mid-day usualSleepTime change 02:00 -> 23:00 at 17:00 preserves completed slots", () => {
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    const base = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    base.slots[0] = { ...base.slots[0], status: "COMPLETED", completedAtUtc: base.slots[0].scheduledAtUtc };
    base.slots[1] = { ...base.slots[1], status: "COMPLETED", completedAtUtc: base.slots[1].scheduledAtUtc };
    base.slots[2] = { ...base.slots[2], status: "COMPLETED", completedAtUtc: base.slots[2].scheduledAtUtc };

    const changeAt1700 = parseLocalToUTC("2026-11-20", "17:00", "UTC").getTime();
    const resched = dailyCheckinScheduler.rescheduleMidDay(base, changeAt1700, "23:00", 4, "UTC");
    assert.equal(resched.slots[0].status, "COMPLETED");
    assert.equal(resched.slots[1].status, "COMPLETED");
    assert.equal(resched.slots[2].status, "COMPLETED");
    assert.equal(resched.slots[3].status, "PENDING");
    assert.equal(hmUtc(resched.slots[3].scheduledAtUtc), "19:15");

    // If changed to 18:00 instead -> Slot 3 cancelled
    const cancelled = dailyCheckinScheduler.rescheduleMidDay(base, changeAt1700, "18:00", 4, "UTC");
    assert.equal(cancelled.slots[3].status, "CANCELLED_BY_RESCHEDULE");
  });

  await t.test("Snooze limits (max 2 per slot, 3rd -> SKIPPED) and DST boundary (America/New_York)", () => {
    const wake = parseLocalToUTC("2026-11-20", "08:00", "UTC").getTime();
    const base = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: wake,
      usualSleepTime: "02:00",
      timezone: "UTC",
      energyCheckinCount: 4,
    });
    const slot1 = base.slots[1];
    const nextUtc = base.slots[2].scheduledAtUtc;

    const s1 = dailyCheckinScheduler.applySnooze(slot1, slot1.scheduledAtUtc, nextUtc, 30);
    assert.equal(s1.status, "SNOOZED");
    assert.equal(s1.snoozeCount, 1);

    const s2 = dailyCheckinScheduler.applySnooze(s1, s1.scheduledAtUtc, nextUtc, 30);
    assert.equal(s2.status, "SNOOZED");
    assert.equal(s2.snoozeCount, 2);

    const s3 = dailyCheckinScheduler.applySnooze(s2, s2.scheduledAtUtc, nextUtc, 30);
    assert.equal(s3.status, "SKIPPED");

    // DST Spring-Forward in America/New_York (2026-03-08: 02:00 jumps to 03:00 -> 23h day)
    const dstWake = parseLocalToUTC("2026-03-07", "08:00", "America/New_York").getTime();
    const dstSched = dailyCheckinScheduler.computeSchedule({
      userId: "u1",
      wakeTimestampUtc: dstWake,
      usualSleepTime: "02:00",
      timezone: "America/New_York",
      energyCheckinCount: 4,
    });
    // 08:00 EST to 03:00 EDT? 02:00 doesn't exist on 2026-03-08, parseLocalToUTC resolves cleanly
    assert.ok(dstSched.wakingWindowMinutes >= 240 && dstSched.wakingWindowMinutes <= 1140);
    assert.equal(dstSched.slots.length, 4);
  });
});
