import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDiurnalEnergyCurve,
  formatMinuteOfDayLabel,
  toAwakeMinuteOfDay,
} from "../../../../apps/web/lib/telemetry/energyRhythmCurve";
import {
  getPhaseMeta,
  getPlainPhaseSummary,
  formatDirectionPlain,
} from "../../../../apps/web/features/insights/humanizePhases";

function istTs(isoLocal: string): number {
  return Date.parse(`${isoLocal}+05:30`);
}

test("toAwakeMinuteOfDay wraps post-midnight hours cleanly after evening when rolloverHour=4", () => {
  const m830 = toAwakeMinuteOfDay(istTs("2026-12-01T08:30:00"), "Asia/Calcutta", 4);
  const m2300 = toAwakeMinuteOfDay(istTs("2026-12-01T23:00:00"), "Asia/Calcutta", 4);
  const m0200 = toAwakeMinuteOfDay(istTs("2026-12-02T02:00:00"), "Asia/Calcutta", 4);

  assert.equal(m830, 8 * 60 + 30);
  assert.equal(m2300, 23 * 60);
  assert.equal(m0200, 26 * 60);
  assert.ok(m0200 > m2300 && m2300 > m830);
  assert.equal(formatMinuteOfDayLabel(m830), "8:30 AM");
  assert.equal(formatMinuteOfDayLabel(m0200), "2:00 AM");
});

test("14d diurnal curve anchors X-axis to median wake time and median sleep/last check-in past midnight", () => {
  const dailyLogs = [];
  const dailySessions = [];

  for (let d = 1; d <= 14; d++) {
    const dayStr = `2026-12-${String(d).padStart(2, "0")}`;
    const nextStr = `2026-12-${String(d + 1).padStart(2, "0")}`;
    // Outlier on day 14 shouldn't shift median wake (8:30 AM) or median sleep (2:00 AM)
    const wakeHour = d === 14 ? "11:00" : d % 2 === 0 ? "08:30" : "08:30";
    dailyLogs.push({
      date: dayStr,
      mental: {
        energyCheckins: [
          { timestampUtc: istTs(`${dayStr}T${wakeHour}:00`), energy: 3, strain: 2 },
          { timestampUtc: istTs(`${dayStr}T13:00:00`), energy: 5, strain: 2 },
          { timestampUtc: istTs(`${dayStr}T18:30:00`), energy: 4, strain: 3 },
          { timestampUtc: istTs(`${dayStr}T23:00:00`), energy: 2, strain: 3 },
        ],
      },
    });
    // Checkout happened at 02:00 AM after midnight (last energy was 11 PM)
    dailySessions.push({
      date: dayStr,
      wakeTimestampUtc: istTs(`${dayStr}T${wakeHour}:00`),
      sleepTimestampUtc: d === 14 ? null : istTs(`${nextStr}T02:00:00`),
    });
  }

  const curve14 = buildDiurnalEnergyCurve({
    range: "14d",
    timezone: "Asia/Calcutta",
    rolloverHour: 4,
    endDate: "2026-12-14",
    dailyLogs,
    dailySessions,
  });

  assert.ok(curve14.window);
  assert.equal(curve14.window.startLabel, "8:30 AM");
  assert.equal(curve14.window.endLabel, "2:00 AM");
  assert.equal(curve14.daysWithData, 14);
  assert.ok(curve14.points.length >= 4);

  // Points must be ordered strictly by time-of-day (not calendar dates)
  for (let i = 1; i < curve14.points.length; i++) {
    assert.ok(curve14.points[i].minuteOfDay >= curve14.points[i - 1].minuteOfDay);
    assert.ok(curve14.points[i].xRatio >= curve14.points[i - 1].xRatio);
  }
  assert.equal(curve14.peakPoint?.energyPct, 100);
});

test("7d, 2d, and 1d all produce time-of-day rhythm curves with consistent latestObservedEnergyPct", () => {
  const dailyLogs = [
    {
      date: "2026-12-08",
      mental: {
        energyCheckins: [
          { timestampUtc: istTs("2026-12-08T09:00:00"), energy: 3 },
          { timestampUtc: istTs("2026-12-08T21:00:00"), energy: 2 },
        ],
      },
    },
    {
      date: "2026-12-13",
      mental: {
        energyCheckins: [
          { timestampUtc: istTs("2026-12-13T09:00:00"), energy: 4 },
          { timestampUtc: istTs("2026-12-13T15:00:00"), energy: 5 },
          { timestampUtc: istTs("2026-12-13T21:00:00"), energy: 3 },
        ],
      },
    },
    {
      date: "2026-12-14",
      mental: {
        energyCheckins: [
          { timestampUtc: istTs("2026-12-14T09:00:00"), energy: 4 },
          { timestampUtc: istTs("2026-12-14T10:00:00"), energy: 5 },
          { timestampUtc: istTs("2026-12-14T21:00:00"), energy: 2 }, // 2/5 -> 25%
        ],
      },
    },
  ];

  const c1 = buildDiurnalEnergyCurve({
    range: "1d",
    timezone: "Asia/Calcutta",
    rolloverHour: 4,
    endDate: "2026-12-14",
    dailyLogs: [dailyLogs[2]],
    dailySessions: [],
  });
  const c2 = buildDiurnalEnergyCurve({
    range: "2d",
    timezone: "Asia/Calcutta",
    rolloverHour: 4,
    endDate: "2026-12-14",
    dailyLogs: dailyLogs.slice(1),
    dailySessions: [],
  });
  const c7 = buildDiurnalEnergyCurve({
    range: "7d",
    timezone: "Asia/Calcutta",
    rolloverHour: 4,
    endDate: "2026-12-14",
    dailyLogs,
    dailySessions: [],
  });

  // 1d points must reflect proportional time spacing (10:00 AM is much closer to 9 AM than 9 PM)
  assert.equal(c1.points.length, 3);
  assert.ok(c1.points[1].xRatio < 0.2);
  assert.equal(c1.window?.startLabel, "9:00 AM");
  assert.equal(c1.window?.endLabel, "9:00 PM");

  // 2d & 7d also use time-of-day on X-axis and preserve latestObservedEnergyPct (25%)
  assert.equal(c2.window?.startLabel, "9:00 AM");
  assert.equal(c2.window?.endLabel, "9:00 PM");
  assert.equal(c7.window?.startLabel, "9:00 AM");
  assert.equal(c7.window?.endLabel, "9:00 PM");
  assert.equal(c1.latestObservedEnergyPct, 25);
  assert.equal(c2.latestObservedEnergyPct, 25);
  assert.equal(c7.latestObservedEnergyPct, 25);
});

test("single-entry incomplete days do not collapse multi-day end-of-day window", () => {
  const dailyLogs = [];
  for (let d = 1; d <= 10; d++) {
    const dayStr = `2026-12-${String(d).padStart(2, "0")}`;
    // 6 days only have a morning entry; 4 days have morning + evening (10 PM)
    const checkins =
      d <= 6
        ? [{ timestampUtc: istTs(`${dayStr}T09:00:00`), energy: 4 }]
        : [
            { timestampUtc: istTs(`${dayStr}T09:00:00`), energy: 4 },
            { timestampUtc: istTs(`${dayStr}T22:00:00`), energy: 2 },
          ];
    dailyLogs.push({ date: dayStr, mental: { energyCheckins: checkins } });
  }

  const curve = buildDiurnalEnergyCurve({
    range: "14d",
    timezone: "Asia/Calcutta",
    rolloverHour: 4,
    endDate: "2026-12-10",
    dailyLogs,
    dailySessions: [],
  });

  assert.equal(curve.window?.startLabel, "9:00 AM");
  assert.equal(curve.window?.endLabel, "10:00 PM");
});

test("humanizePhases strips internal system boilerplate into plain user language", () => {
  assert.equal(getPhaseMeta("FocusedExecution").label, "Deep Focus");
  assert.equal(getPhaseMeta("Burnout").label, "Burnt Out");
  assert.equal(formatDirectionPlain("up"), "Improving");

  const plainFromSystem = getPlainPhaseSummary({
    state: "FocusedExecution",
    durationDays: 5,
    reason: "Canonical FocusedExecution block",
  });
  assert.ok(!plainFromSystem.includes("Canonical"));
  assert.ok(!plainFromSystem.includes("block"));
  assert.ok(plainFromSystem.includes("5 days"));

  const plainFromReplay = getPlainPhaseSummary({
    state: "Recovery",
    durationDays: 3,
    intelligence: { summary: "Replayed from DailyLog (2026-12-01)" },
  });
  assert.ok(!plainFromReplay.includes("Replayed"));
  assert.ok(plainFromReplay.includes("3 days"));
});
