import crypto from "node:crypto";
import {
  dailyCheckinScheduler,
  getActiveDate,
} from "@life-os/execution-kernel";
import { TemporalOccurrence } from "@/server/db/models/TemporalOccurrence";
import { UserAlarm, type AlarmPurpose, type IUserAlarm } from "@/server/db/models/UserAlarm";
import { User } from "@/server/db/models/User";
import { Task } from "@/server/db/models/Task";
import { DailyLog } from "@/server/db/models/DailyLog";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import {
  autoClosePriorSessionsWithOutbox,
  upsertDailySessionWithOutbox,
} from "@/features/dailySession/services/dailySessionEngine";
import { SSEConnectionManager } from "@/server/services/SSEConnectionManager";
import { sendAlarmSyncPushToUser } from "@/server/services/fcmPushService";

export interface ScheduleAlarmInput {
  times?: string[];
  range?: {
    start: string;
    end: string;
    intervalMinutes: number;
  };
  date?: string;
  relativeMinutesFromNow?: number;
  relativeToEventTitle?: string;
  linkedOccurrenceId?: string;
  offsetMinutes?: number;
  count?: number;
  intervalMinutes?: number;
  label?: string;
  purpose?: AlarmPurpose;
  recurrenceDays?: number[];
  enabled?: boolean;
  soundUri?: string | null;
  soundTitle?: string | null;
  vibrate?: boolean;
  gradualVolume?: boolean;
  routines?: {
    morningBrief?: boolean;
    spotifyAutoPlay?: boolean;
  };
  timezone?: string;
  source?: string;
}

export interface UpdateAlarmInput {
  localTime?: string;
  localDate?: string;
  label?: string;
  purpose?: AlarmPurpose;
  enabled?: boolean;
  recurrenceDays?: number[];
  soundUri?: string | null;
  soundTitle?: string | null;
  vibrate?: boolean;
  gradualVolume?: boolean;
  routines?: {
    morningBrief?: boolean;
    spotifyAutoPlay?: boolean;
  };
  timezone?: string;
}

export interface CancelAlarmFilter {
  alarmId?: string;
  groupId?: string;
  purpose?: AlarmPurpose;
  localDate?: string;
  cancelAllUpcoming?: boolean;
}

export interface SleepTransitionInput {
  sleepKind?: "MAIN_SLEEP" | "NAP" | "AUTO";
  sleepTimestampUtc?: number;
  durationHintMinutes?: number;
  alarmTriggerAtUtc?: number;
  eodMood?: number;
  eodStrain?: number;
  eodEnergy?: number;
  timezone?: string;
  source?: string;
}

export interface MorningCheckinInput {
  wakeKind?: "MAIN_WAKE" | "NAP_WAKE";
  alarmId?: string;
  wakeTimestampUtc?: number;
  sleepQuality?: number;
  morningEnergy?: number;
  refreshedScore?: number;
  timezone?: string;
  source?: string;
}

function parseHourMinute(raw: string): { hour: number; minute: number } | null {
  if (typeof raw !== "string") return null;
  const parts = raw.trim().split(":");
  if (parts.length !== 2) return null;
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  return { hour, minute };
}

function formatHourMinute(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export async function resolveUserTimezone(userId: string, hint?: string): Promise<string> {
  if (hint && hint.trim() && hint.trim() !== "UTC") {
    return hint.trim();
  }
  const user: any = await User.findById(userId).select("settings.timezone").lean();
  const saved = user?.settings?.timezone;
  if (typeof saved === "string" && saved.trim()) {
    return saved.trim();
  }
  return hint?.trim() || "UTC";
}

function getLocalDateAndTimeInTz(utcMs: number, timeZone: string): { localDate: string; localTime: string; hour: number; minute: number } {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(utcMs));
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const year = map.year || "1970";
    const month = map.month || "01";
    const day = map.day || "01";
    let hour = Number(map.hour ?? 0);
    if (hour === 24) hour = 0;
    const minute = Number(map.minute ?? 0);
    return {
      localDate: `${year}-${month}-${day}`,
      localTime: formatHourMinute(hour, minute),
      hour,
      minute,
    };
  } catch {
    const d = new Date(utcMs);
    return {
      localDate: d.toISOString().slice(0, 10),
      localTime: formatHourMinute(d.getUTCHours(), d.getUTCMinutes()),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
    };
  }
}

export function localDateTimeToUtcMs(
  localDate: string,
  localTime: string,
  timeZone: string
): number {
  const parsedTime = parseHourMinute(localTime);
  const dateParts = localDate.split("-").map(Number);
  if (!parsedTime || dateParts.length !== 3 || dateParts.some((n) => !Number.isFinite(n))) {
    return Date.now();
  }
  const [y, m, d] = dateParts;
  // Initial UTC guess, then refine twice using Intl offset in target timezone
  let guess = Date.UTC(y, m - 1, d, parsedTime.hour, parsedTime.minute, 0, 0);
  for (let i = 0; i < 2; i++) {
    const actual = getLocalDateAndTimeInTz(guess, timeZone);
    const actualParts = actual.localDate.split("-").map(Number);
    const actualDayMs = Date.UTC(actualParts[0], actualParts[1] - 1, actualParts[2], actual.hour, actual.minute, 0, 0);
    const targetDayMs = Date.UTC(y, m - 1, d, parsedTime.hour, parsedTime.minute, 0, 0);
    const diff = targetDayMs - actualDayMs;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function addDaysToLocalDate(localDate: string, days: number): string {
  const parts = localDate.split("-").map(Number);
  if (parts.length !== 3) return localDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return d.toISOString().slice(0, 10);
}

function notifyAlarmsChanged(userId: string): void {
  try {
    SSEConnectionManager.getInstance().broadcastToUser(userId, {
      eventId: `evt_alarm_${Date.now()}`,
      eventType: "domain.settings.updated",
      aggregateId: userId,
      aggregateType: "settings",
      deliverySeq: Date.now(),
      seqConn: 0,
      occurredAt: Date.now(),
      invalidationTags: ["surface", "dashboard"],
    });
  } catch {
    // Non-fatal SSE notify
  }
  void sendAlarmSyncPushToUser(userId);
}

function clampScale5(val: unknown): number | undefined {
  if (typeof val !== "number" || !Number.isFinite(val)) return undefined;
  return Math.max(1, Math.min(5, Math.round(val)));
}

export async function scheduleAlarmsForUser(
  userId: string,
  input: ScheduleAlarmInput
): Promise<{
  alarms: IUserAlarm[];
  groupId: string | null;
  linkedEventTitle?: string | null;
}> {
  const timezone = await resolveUserTimezone(userId, input.timezone);
  const nowUtc = Date.now();
  const todayLocal = getLocalDateAndTimeInTz(nowUtc, timezone).localDate;
  let purpose: AlarmPurpose = input.purpose || "WAKE_UP";
  const source = input.source || "aven";

  const triggerPoints: Array<{
    triggerAtUtc: number;
    localDate: string;
    localTime: string;
  }> = [];

  let linkedOccurrenceId: string | null = input.linkedOccurrenceId || null;
  let linkedEventTitle: string | null = input.relativeToEventTitle || null;
  const offsetMinutes: number | null =
    typeof input.offsetMinutes === "number" && Number.isFinite(input.offsetMinutes)
      ? Math.round(input.offsetMinutes)
      : null;

  // 1. Relative to calendar occurrence / task
  if (linkedOccurrenceId || input.relativeToEventTitle) {
    let eventStartUtc: number | null = null;
    if (linkedOccurrenceId) {
      const occ: any = await TemporalOccurrence.findOne({
        _id: linkedOccurrenceId,
        userId,
      }).lean();
      if (occ?.plannedInterval?.startUtc) {
        eventStartUtc = Number(occ.plannedInterval.startUtc);
        linkedEventTitle = occ.title || linkedEventTitle;
      }
    }

    if (eventStartUtc === null && input.relativeToEventTitle) {
      const searchLower = input.relativeToEventTitle.trim().toLowerCase();
      const upcomingOccs: any[] = await TemporalOccurrence.find({
        userId,
        status: { $in: ["SCHEDULED", "IN_PROGRESS"] },
        "plannedInterval.startUtc": { $gte: nowUtc - 15 * 60_000 },
      })
        .sort({ "plannedInterval.startUtc": 1 })
        .limit(40)
        .lean();

      const matchedOcc = upcomingOccs.find((o) =>
        String(o.title || "").toLowerCase().includes(searchLower)
      );
      if (matchedOcc?.plannedInterval?.startUtc) {
        eventStartUtc = Number(matchedOcc.plannedInterval.startUtc);
        linkedOccurrenceId = String(matchedOcc._id);
        linkedEventTitle = matchedOcc.title || linkedEventTitle;
      } else {
        const upcomingTasks: any[] = await Task.find({
          userId,
          status: { $in: ["pending", "in_progress"] },
          dueDate: { $gte: todayLocal },
        })
          .sort({ dueDate: 1 })
          .limit(30)
          .lean();
        const matchedTask = upcomingTasks.find(
          (t) =>
            String(t.title || "").toLowerCase().includes(searchLower) &&
            typeof t.dueTime === "string" &&
            parseHourMinute(t.dueTime) !== null
        );
        if (matchedTask) {
          eventStartUtc = localDateTimeToUtcMs(
            matchedTask.dueDate,
            matchedTask.dueTime,
            timezone
          );
          linkedEventTitle = matchedTask.title || linkedEventTitle;
        }
      }
    }

    if (eventStartUtc !== null) {
      const baseTrigger = eventStartUtc + (offsetMinutes ?? -60) * 60_000;
      const count = Math.max(1, Math.min(12, Math.round(input.count || 1)));
      const stepMs = Math.max(1, Math.round(input.intervalMinutes || 10)) * 60_000;
      for (let i = 0; i < count; i++) {
        const ts = baseTrigger + i * stepMs;
        if (ts > nowUtc - 60_000) {
          const dt = getLocalDateAndTimeInTz(ts, timezone);
          triggerPoints.push({ triggerAtUtc: ts, localDate: dt.localDate, localTime: dt.localTime });
        }
      }
    }
  }

  // 2. Relative minutes from now (e.g., 1h nap)
  if (
    triggerPoints.length === 0 &&
    typeof input.relativeMinutesFromNow === "number" &&
    Number.isFinite(input.relativeMinutesFromNow) &&
    input.relativeMinutesFromNow > 0
  ) {
    const baseTrigger = nowUtc + Math.round(input.relativeMinutesFromNow) * 60_000;
    const count = Math.max(1, Math.min(12, Math.round(input.count || 1)));
    const stepMs = Math.max(1, Math.round(input.intervalMinutes || 10)) * 60_000;
    for (let i = 0; i < count; i++) {
      const ts = baseTrigger + i * stepMs;
      const dt = getLocalDateAndTimeInTz(ts, timezone);
      triggerPoints.push({ triggerAtUtc: ts, localDate: dt.localDate, localTime: dt.localTime });
    }
  }

  // 3. Range + interval cascade (e.g. 10:00 to 10:30 every 10m)
  if (triggerPoints.length === 0 && input.range) {
    const startParsed = parseHourMinute(input.range.start);
    const endParsed = parseHourMinute(input.range.end);
    const interval = Math.max(1, Math.min(120, Math.round(input.range.intervalMinutes || 10)));
    if (startParsed && endParsed) {
      const startMin = startParsed.hour * 60 + startParsed.minute;
      let endMin = endParsed.hour * 60 + endParsed.minute;
      if (endMin < startMin) endMin += 24 * 60;
      const targetDate = input.date || todayLocal;
      let firstUtc = localDateTimeToUtcMs(
        targetDate,
        formatHourMinute(startParsed.hour, startParsed.minute),
        timezone
      );
      if (!input.date && firstUtc <= nowUtc + 30_000) {
        firstUtc = localDateTimeToUtcMs(
          addDaysToLocalDate(todayLocal, 1),
          formatHourMinute(startParsed.hour, startParsed.minute),
          timezone
        );
      }
      const totalSpanMin = endMin - startMin;
      const steps = Math.min(11, Math.floor(totalSpanMin / interval));
      for (let i = 0; i <= steps; i++) {
        const ts = firstUtc + i * interval * 60_000;
        const dt = getLocalDateAndTimeInTz(ts, timezone);
        triggerPoints.push({ triggerAtUtc: ts, localDate: dt.localDate, localTime: dt.localTime });
      }
    }
  }

  // 4. Explicit times list (e.g. ["07:00", "10:00", "11:00"])
  if (triggerPoints.length === 0 && Array.isArray(input.times) && input.times.length > 0) {
    const recDays = Array.isArray(input.recurrenceDays) ? input.recurrenceDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
    const parsedTimes = input.times
      .slice(0, 12)
      .map((rawTime) => parseHourMinute(rawTime))
      .filter((p): p is { hour: number; minute: number } => Boolean(p));

    // Anchor grouped one-off alarms consistently to the earliest valid wake date so
    // a cluster like 12:00 / 12:10 / 12:20 never splits across two different days.
    let anchorDate = input.date || todayLocal;
    if (!input.date && recDays.length === 0 && parsedTimes.length > 0) {
      const sortedMinutes = parsedTimes.map((p) => p.hour * 60 + p.minute).sort((a, b) => a - b);
      const firstHm = formatHourMinute(Math.floor(sortedMinutes[0] / 60), sortedMinutes[0] % 60);
      const firstTs = localDateTimeToUtcMs(todayLocal, firstHm, timezone);
      if (firstTs <= nowUtc + 30_000) {
        // If all times are already past today, shift the entire group to tomorrow.
        // If the group spans "now" (e.g. earliest just passed, later times still ahead), keep today only for future times.
        const lastHm = formatHourMinute(
          Math.floor(sortedMinutes[sortedMinutes.length - 1] / 60),
          sortedMinutes[sortedMinutes.length - 1] % 60
        );
        const lastTs = localDateTimeToUtcMs(todayLocal, lastHm, timezone);
        if (lastTs <= nowUtc + 30_000) {
          anchorDate = addDaysToLocalDate(todayLocal, 1);
        }
      }
    }

    for (const parsed of parsedTimes) {
      const hm = formatHourMinute(parsed.hour, parsed.minute);
      let ts = localDateTimeToUtcMs(anchorDate, hm, timezone);
      if (!input.date && recDays.length > 0) {
        for (let offset = 0; offset <= 7; offset++) {
          const candDate = addDaysToLocalDate(todayLocal, offset);
          const candTs = localDateTimeToUtcMs(candDate, hm, timezone);
          const [cy, cm, cd] = candDate.split("-").map(Number);
          const dow = new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay();
          if (recDays.includes(dow) && candTs > nowUtc + 15_000) {
            ts = candTs;
            break;
          }
        }
      } else if (!input.date && ts <= nowUtc + 30_000) {
        ts = localDateTimeToUtcMs(addDaysToLocalDate(anchorDate, 1), hm, timezone);
      }
      const dt = getLocalDateAndTimeInTz(ts, timezone);
      triggerPoints.push({ triggerAtUtc: ts, localDate: dt.localDate, localTime: dt.localTime });
    }
  }

  if (triggerPoints.length === 0) {
    throw new Error("No valid alarm time or event anchor could be resolved.");
  }

  // Physiological guard: any sleep window >= 4 hours (240 min) is MAIN_SLEEP / WAKE_UP,
  // and re-setting an alarm within 90 min of dismissing a WAKE_UP alarm stays in the same wake episode.
  if (purpose === "NAP_WAKE") {
    const earliestTrigger = Math.min(...triggerPoints.map((pt) => pt.triggerAtUtc));
    const horizonMin = (earliestTrigger - nowUtc) / 60_000;
    const recentWakeDismissed = await UserAlarm.findOne({
      userId,
      purpose: "WAKE_UP",
      status: "DISMISSED",
      dismissedAtUtc: { $gte: nowUtc - 90 * 60_000 },
    })
      .select("alarmId")
      .lean();
    if (horizonMin >= 240 || (recentWakeDismissed && horizonMin <= 90)) {
      purpose = "WAKE_UP";
    }
  }

  const groupId =
    triggerPoints.length > 1 ? `grp_${crypto.randomUUID().slice(0, 12)}` : null;
  const label =
    input.label?.trim() ||
    (linkedEventTitle
      ? `Before ${linkedEventTitle}`
      : purpose === "NAP_WAKE"
        ? "Nap wake-up"
        : "Wake up");

  const docsToCreate: IUserAlarm[] = triggerPoints.map((pt) => ({
    userId,
    alarmId: `alm_${crypto.randomUUID().slice(0, 12)}`,
    groupId,
    label,
    purpose,
    triggerAtUtc: pt.triggerAtUtc,
    timezone,
    localDate: pt.localDate,
    localTime: pt.localTime,
    linkedOccurrenceId,
    linkedEventTitle,
    offsetMinutes,
    recurrenceDays: Array.isArray(input.recurrenceDays) ? input.recurrenceDays : [],
    enabled: input.enabled !== false,
    soundUri: typeof input.soundUri === "string" && input.soundUri.trim() ? input.soundUri.trim() : null,
    soundTitle: typeof input.soundTitle === "string" && input.soundTitle.trim() ? input.soundTitle.trim() : null,
    vibrate: input.vibrate !== false,
    gradualVolume: Boolean(input.gradualVolume),
    routines: {
      morningBrief: Boolean(input.routines?.morningBrief),
      spotifyAutoPlay: Boolean(input.routines?.spotifyAutoPlay),
    },
    status: "SCHEDULED",
    snoozeCount: 0,
    snoozeUntilUtc: null,
    lastRangAtUtc: null,
    dismissedAtUtc: null,
    wakeConfirmedAtUtc: null,
    syncedDeviceIds: [],
    syncVersion: 1,
    source,
  }));

  await UserAlarm.insertMany(docsToCreate);
  notifyAlarmsChanged(userId);

  // When scheduling a nap wake-up alarm, also open a nap entry on today's DailyLog
  // so that nap duration & waking up later are reliably visible in Vitals.
  if (purpose === "NAP_WAKE" && docsToCreate.length > 0) {
    try {
      const userDoc: any = await User.findById(userId).select("preferences.dayRolloverHour").lean();
      const dayRolloverHour = userDoc?.preferences?.dayRolloverHour ?? 4;
      const activeDate = getActiveDate(timezone, dayRolloverHour, new Date(nowUtc));
      const existingLog: any = await DailyLog.findOne({ userId, date: activeDate }).lean();
      const prevNaps: any[] = Array.isArray(existingLog?.sleep?.naps) ? existingLog.sleep.naps : [];
      const hasRecentOpenNap = prevNaps.some(
        (n: any) => !n?.endUtc && typeof n?.startUtc === "number" && nowUtc - n.startUtc < 30 * 60_000
      );
      if (!hasRecentOpenNap) {
        const firstAlarm = docsToCreate[0];
        const estDuration =
          typeof firstAlarm.triggerAtUtc === "number" && firstAlarm.triggerAtUtc > nowUtc
            ? Math.max(5, Math.round((firstAlarm.triggerAtUtc - nowUtc) / 60_000))
            : null;
        await upsertDailyLogWithOutbox({
          userId,
          date: activeDate,
          dotUpdates: {
            "sleep.naps": [
              ...prevNaps,
              {
                napId: `nap_${crypto.randomUUID().slice(0, 10)}`,
                startUtc: nowUtc,
                endUtc: null,
                durationMinutes: estDuration,
                refreshedScore: null,
                alarmId: firstAlarm.alarmId,
                promotedToMainSleep: false,
              },
            ],
          },
          preserveSignals: true,
          options: {
            clientMutationId: `mut_nap_alarm_${userId}_${activeDate}_${Math.floor(nowUtc / 60_000)}`,
            source: source || "aven_nap_alarm",
          },
        });
      }
    } catch {
      // Non-fatal: alarm scheduling succeeded even if nap pre-log failed
    }
  }

  return {
    alarms: docsToCreate,
    groupId,
    linkedEventTitle,
  };
}

export async function listAlarmsForUser(
  userId: string,
  opts?: { includeHistory?: boolean }
): Promise<IUserAlarm[]> {
  const statusFilter = opts?.includeHistory
    ? ["SCHEDULED", "RINGING", "SNOOZED", "DISMISSED", "CANCELLED"]
    : ["SCHEDULED", "RINGING", "SNOOZED"];

  const docs: any[] = await UserAlarm.find({
    userId,
    status: { $in: statusFilter },
  })
    .sort({ triggerAtUtc: 1 })
    .limit(60)
    .lean();

  return docs;
}

export async function updateAlarmForUser(
  userId: string,
  alarmId: string,
  updates: UpdateAlarmInput
): Promise<IUserAlarm | null> {
  const existing: any = await UserAlarm.findOne({ userId, alarmId });
  if (!existing) return null;

  const timezone = await resolveUserTimezone(userId, updates.timezone || existing.timezone);
  const nextDate = updates.localDate || existing.localDate;
  const nextTime = updates.localTime || existing.localTime;
  const parsedTime = parseHourMinute(nextTime);

  if (parsedTime && (updates.localTime || updates.localDate || updates.timezone)) {
    const hm = formatHourMinute(parsedTime.hour, parsedTime.minute);
    const todayLocal = getLocalDateAndTimeInTz(Date.now(), timezone).localDate;
    const baseDate = updates.localDate || (nextDate >= todayLocal ? nextDate : todayLocal);
    let ts = localDateTimeToUtcMs(baseDate, hm, timezone);
    if (!updates.localDate && ts <= Date.now() + 30_000) {
      ts = localDateTimeToUtcMs(addDaysToLocalDate(todayLocal, 1), hm, timezone);
    }
    const dt = getLocalDateAndTimeInTz(ts, timezone);
    existing.triggerAtUtc = ts;
    existing.localDate = dt.localDate;
    existing.localTime = dt.localTime;
    existing.timezone = timezone;
    if (existing.status === "CANCELLED" || existing.status === "DISMISSED") {
      existing.status = "SCHEDULED";
    }
  }

  if (typeof updates.label === "string" && updates.label.trim()) {
    existing.label = updates.label.trim();
  }
  if (updates.purpose) {
    existing.purpose = updates.purpose;
  }
  if (typeof updates.enabled === "boolean") {
    existing.enabled = updates.enabled;
    if (updates.enabled && existing.status === "DISMISSED") {
      existing.status = "SCHEDULED";
    } else if (!updates.enabled && (existing.status === "RINGING" || existing.status === "SCHEDULED")) {
      existing.status = "DISMISSED";
    }
  }
  if (Array.isArray(updates.recurrenceDays)) {
    existing.recurrenceDays = updates.recurrenceDays;
  }
  if (updates.soundUri !== undefined) {
    existing.soundUri = typeof updates.soundUri === "string" && updates.soundUri.trim() ? updates.soundUri.trim() : null;
  }
  if (updates.soundTitle !== undefined) {
    existing.soundTitle = typeof updates.soundTitle === "string" && updates.soundTitle.trim() ? updates.soundTitle.trim() : null;
  }
  if (typeof updates.vibrate === "boolean") {
    existing.vibrate = updates.vibrate;
  }
  if (typeof updates.gradualVolume === "boolean") {
    existing.gradualVolume = updates.gradualVolume;
  }
  if (updates.routines && typeof updates.routines === "object") {
    existing.routines = {
      morningBrief: Boolean(updates.routines.morningBrief),
      spotifyAutoPlay: Boolean(updates.routines.spotifyAutoPlay),
    };
  }
  existing.syncVersion = (existing.syncVersion || 1) + 1;
  await existing.save();

  notifyAlarmsChanged(userId);
  return existing.toObject();
}

export async function cancelAlarmsForUser(
  userId: string,
  filter: CancelAlarmFilter
): Promise<{ cancelledCount: number; cancelledIds: string[] }> {
  const query: Record<string, any> = {
    userId,
    status: { $in: ["SCHEDULED", "SNOOZED", "RINGING"] },
  };

  if (filter.alarmId) {
    query.alarmId = filter.alarmId;
  } else if (filter.groupId) {
    query.groupId = filter.groupId;
  } else {
    if (filter.purpose) query.purpose = filter.purpose;
    if (filter.localDate) query.localDate = filter.localDate;
    if (!filter.purpose && !filter.localDate && !filter.cancelAllUpcoming) {
      return { cancelledCount: 0, cancelledIds: [] };
    }
  }

  const matching: any[] = await UserAlarm.find(query).select("alarmId").lean();
  if (matching.length === 0) {
    return { cancelledCount: 0, cancelledIds: [] };
  }

  const cancelledIds = matching.map((m) => m.alarmId);
  await UserAlarm.updateMany(
    { userId, alarmId: { $in: cancelledIds } },
    { $set: { status: "CANCELLED" }, $inc: { syncVersion: 1 } }
  );

  notifyAlarmsChanged(userId);
  return { cancelledCount: cancelledIds.length, cancelledIds };
}

export async function handleAlarmEvent(
  userId: string,
  alarmId: string,
  event: {
    type: "RINGING" | "SNOOZED" | "DISMISSED";
    timestampUtc?: number;
    snoozeMinutes?: number;
  }
): Promise<{
  alarm: IUserAlarm | null;
  checkInDelayMs?: number;
  retryDelayMs?: number;
}> {
  const alarm: any = await UserAlarm.findOne({ userId, alarmId });
  if (!alarm) return { alarm: null };

  const ts =
    typeof event.timestampUtc === "number" && Number.isFinite(event.timestampUtc)
      ? event.timestampUtc
      : Date.now();

  if (event.type === "RINGING") {
    alarm.status = "RINGING";
    alarm.lastRangAtUtc = ts;
  } else if (event.type === "SNOOZED") {
    const snoozeMin = Math.max(1, Math.min(60, Math.round(event.snoozeMinutes || 10)));
    alarm.status = "SNOOZED";
    alarm.snoozeCount = (alarm.snoozeCount || 0) + 1;
    alarm.snoozeUntilUtc = ts + snoozeMin * 60_000;
    alarm.triggerAtUtc = alarm.snoozeUntilUtc;
    const dt = getLocalDateAndTimeInTz(alarm.triggerAtUtc, alarm.timezone || "UTC");
    alarm.localDate = dt.localDate;
    alarm.localTime = dt.localTime;
  } else if (event.type === "DISMISSED") {
    // Do NOT cancel remaining cascade alarms on dismiss — wait until morning check-in is submitted
    alarm.dismissedAtUtc = ts;
    const recDays: number[] = Array.isArray(alarm.recurrenceDays) ? alarm.recurrenceDays : [];
    if (recDays.length > 0 && alarm.enabled !== false) {
      const tz = alarm.timezone || "UTC";
      const todayInTz = getLocalDateAndTimeInTz(ts, tz).localDate;
      for (let offset = 1; offset <= 7; offset++) {
        const nextDate = addDaysToLocalDate(todayInTz, offset);
        const [ny, nm, nd] = nextDate.split("-").map(Number);
        const dow = new Date(Date.UTC(ny, nm - 1, nd)).getUTCDay();
        if (recDays.includes(dow)) {
          const nextUtc = localDateTimeToUtcMs(nextDate, alarm.localTime, tz);
          alarm.triggerAtUtc = nextUtc;
          alarm.localDate = nextDate;
          alarm.status = "SCHEDULED";
          alarm.snoozeCount = 0;
          alarm.snoozeUntilUtc = null;
          break;
        }
      }
    } else {
      alarm.status = "DISMISSED";
      alarm.enabled = false;
    }
  }

  alarm.syncVersion = (alarm.syncVersion || 1) + 1;
  await alarm.save();
  notifyAlarmsChanged(userId);

  return {
    alarm: alarm.toObject(),
    ...(event.type === "DISMISSED"
      ? { checkInDelayMs: 240_000, retryDelayMs: 600_000 }
      : {}),
  };
}

export async function cancelWakeCascadeAfterCheckin(
  userId: string,
  wakeTimestampUtc: number,
  opts?: { activeAlarmId?: string; purpose?: "WAKE_UP" | "NAP_WAKE" }
): Promise<{ cancelledCount: number; cancelledIds: string[] }> {
  const targetPurpose = opts?.purpose || "WAKE_UP";
  let activeGroupId: string | null = null;

  if (opts?.activeAlarmId) {
    const active: any = await UserAlarm.findOne({
      userId,
      alarmId: opts.activeAlarmId,
    })
      .select("groupId")
      .lean();
    activeGroupId = active?.groupId || null;
  } else {
    const recentDismissed: any = await UserAlarm.findOne({
      userId,
      purpose: targetPurpose,
      status: "DISMISSED",
      dismissedAtUtc: { $gte: wakeTimestampUtc - 6 * 3600_000 },
    })
      .sort({ dismissedAtUtc: -1 })
      .select("groupId")
      .lean();
    activeGroupId = recentDismissed?.groupId || null;
  }

  const windowEndUtc = wakeTimestampUtc + 90 * 60_000;
  const orConditions: any[] = [
    {
      triggerAtUtc: {
        $gte: wakeTimestampUtc - 60_000,
        $lte: windowEndUtc,
      },
    },
  ];
  if (activeGroupId) {
    orConditions.push({ groupId: activeGroupId });
  }

  const candidates: any[] = await UserAlarm.find({
    userId,
    purpose: targetPurpose,
    status: { $in: ["SCHEDULED", "SNOOZED"] },
    $or: orConditions,
  })
    .select("alarmId")
    .lean();

  if (candidates.length === 0) {
    return { cancelledCount: 0, cancelledIds: [] };
  }

  const cancelledIds = candidates.map((c) => c.alarmId);
  await UserAlarm.updateMany(
    { userId, alarmId: { $in: cancelledIds } },
    { $set: { status: "CANCELLED" }, $inc: { syncVersion: 1 } }
  );

  notifyAlarmsChanged(userId);
  return { cancelledCount: cancelledIds.length, cancelledIds };
}

export async function classifySleepVsNapContext(
  userId: string,
  input: {
    explicitKind?: "MAIN_SLEEP" | "NAP" | "AUTO";
    durationHintMinutes?: number;
    alarmTriggerAtUtc?: number;
    nowUtc?: number;
    timezone?: string;
  }
): Promise<{
  classification: "NAP" | "MAIN_SLEEP" | "AMBIGUOUS";
  confidence: number;
  score: number;
}> {
  if (input.explicitKind === "NAP") {
    return { classification: "NAP", confidence: 0.98, score: -10 };
  }
  if (input.explicitKind === "MAIN_SLEEP") {
    return { classification: "MAIN_SLEEP", confidence: 0.98, score: 10 };
  }

  const nowUtc = input.nowUtc || Date.now();
  const timezone = await resolveUserTimezone(userId, input.timezone);
  const user: any = await User.findById(userId)
    .select("preferences")
    .lean();
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;
  const activeDate = getActiveDate(timezone, dayRolloverHour, new Date(nowUtc));

  let score = 0; // positive => MAIN_SLEEP, negative => NAP

  // Signal 1: Duration / alarm horizon
  const horizonMin =
    typeof input.durationHintMinutes === "number" && input.durationHintMinutes > 0
      ? input.durationHintMinutes
      : typeof input.alarmTriggerAtUtc === "number" && input.alarmTriggerAtUtc > nowUtc
        ? (input.alarmTriggerAtUtc - nowUtc) / 60_000
        : null;

  if (horizonMin !== null) {
    if (horizonMin <= 210) score -= 4;
    else if (horizonMin >= 270) score += 4;
  }

  // Signal 2: Personal circadian bedtime / wind-down window
  const bedtimeStr = user?.preferences?.windDownTime || user?.preferences?.usualSleepTime || "23:30";
  const parsedBed = parseHourMinute(bedtimeStr);
  if (parsedBed) {
    const dt = getLocalDateAndTimeInTz(nowUtc, timezone);
    const nowMin = dt.hour * 60 + dt.minute;
    const bedMin = parsedBed.hour * 60 + parsedBed.minute;
    const delta = Math.abs(nowMin - bedMin);
    const wrappedDelta = Math.min(delta, 1440 - delta);
    if (wrappedDelta <= 180) score += 3;
    else if (wrappedDelta >= 360) score -= 2;
  }

  // Signal 3: Remaining upcoming timeline blocks today
  const endOfActiveDayUtc = localDateTimeToUtcMs(
    addDaysToLocalDate(activeDate, 1),
    formatHourMinute(dayRolloverHour, 0),
    timezone
  );
  const remainingBlocks = await TemporalOccurrence.countDocuments({
    userId,
    status: { $in: ["SCHEDULED"] },
    "plannedInterval.startUtc": { $gt: nowUtc + 30 * 60_000, $lt: endOfActiveDayUtc },
  });
  if (remainingBlocks > 0) score -= 2;
  else score += 1;

  // Signal 4: Hours awake since today's wakeTimestampUtc
  const todaySession: any = await DailySession.findOne({
    userId,
    date: activeDate,
    isComplete: false,
  }).lean();
  if (todaySession?.wakeTimestampUtc) {
    const hoursAwake = (nowUtc - todaySession.wakeTimestampUtc) / 3_600_000;
    if (hoursAwake < 10) score -= 2;
    else if (hoursAwake >= 13) score += 2;
  }

  if (score >= 2) {
    return { classification: "MAIN_SLEEP", confidence: Math.min(0.95, 0.6 + score * 0.06), score };
  }
  if (score <= -2) {
    return { classification: "NAP", confidence: Math.min(0.95, 0.6 + Math.abs(score) * 0.06), score };
  }
  return { classification: "AMBIGUOUS", confidence: 0.45, score };
}

export async function recordSleepTransitionForUser(
  userId: string,
  input: SleepTransitionInput
): Promise<any> {
  const sleepTimestampUtc =
    typeof input.sleepTimestampUtc === "number" && Number.isFinite(input.sleepTimestampUtc)
      ? input.sleepTimestampUtc
      : Date.now();
  const timezone = await resolveUserTimezone(userId, input.timezone);
  const user: any = await User.findById(userId).select("preferences").lean();
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;
  const activeDate = getActiveDate(timezone, dayRolloverHour, new Date(sleepTimestampUtc));

  const context = await classifySleepVsNapContext(userId, {
    explicitKind: input.sleepKind,
    durationHintMinutes: input.durationHintMinutes,
    alarmTriggerAtUtc: input.alarmTriggerAtUtc,
    nowUtc: sleepTimestampUtc,
    timezone,
  });

  if (context.classification === "AMBIGUOUS") {
    return {
      success: true,
      needsClarification: true,
      classification: "AMBIGUOUS",
      clarificationQuestion: "Quick check — is this a nap, or are you calling it a night?",
    };
  }

  if (context.classification === "NAP") {
    const napId = `nap_${crypto.randomUUID().slice(0, 10)}`;
    const existingLog: any = await DailyLog.findOne({ userId, date: activeDate }).lean();
    const prevNaps: any[] = Array.isArray(existingLog?.sleep?.naps)
      ? existingLog.sleep.naps
      : [];
    const nextNaps = [
      ...prevNaps,
      {
        napId,
        startUtc: sleepTimestampUtc,
        endUtc: null,
        durationMinutes: input.durationHintMinutes || null,
        refreshedScore: null,
        alarmId: null,
        promotedToMainSleep: false,
      },
    ];
    await upsertDailyLogWithOutbox({
      userId,
      date: activeDate,
      dotUpdates: { "sleep.naps": nextNaps },
      preserveSignals: true,
      options: {
        clientMutationId: `mut_nap_start_${userId}_${activeDate}_${Math.floor(sleepTimestampUtc / 60_000)}`,
        source: input.source || "aven_sleep_conversation",
      },
    });
    return {
      success: true,
      classification: "NAP",
      napId,
      date: activeDate,
      sleepTimestampUtc,
      closedDay: false,
    };
  }

  // MAIN_SLEEP: close DailySession + record EOD mood/strain/energy
  // Guard: never let a stale abandoned open session from 2+ days (or months!) ago hijack tonight's close-out.
  const openSession: any = await DailySession.findOne({ userId, isComplete: false })
    .sort({ date: -1 })
    .lean();
  const minReusableDate = addDaysToLocalDate(activeDate, -1);
  const openSessionIsRecent =
    openSession &&
    (openSession.date === activeDate ||
      (openSession.date >= minReusableDate &&
        typeof openSession.wakeTimestampUtc === "number" &&
        sleepTimestampUtc - openSession.wakeTimestampUtc <= 22 * 3_600_000));
  const date = openSessionIsRecent ? openSession.date : activeDate;
  if (!openSessionIsRecent) {
    try {
      await autoClosePriorSessionsWithOutbox(userId, activeDate);
    } catch {
      // Non-fatal stale-session cleanup
    }
  }
  const eodMood = clampScale5(input.eodMood);
  const eodStrain = clampScale5(input.eodStrain);
  const eodEnergy = clampScale5(input.eodEnergy);
  const clientMutationId = `mut_sleep_${userId}_${date}_${Math.floor(sleepTimestampUtc / 60_000)}`;

  await upsertDailySessionWithOutbox({
    userId,
    date,
    eventType: "domain.daily_session.slept",
    source: input.source || "aven_sleep_conversation",
    clientMutationId,
    domainUpdates: {
      sleepTimestampUtc,
      isComplete: true,
      autoClosed: false,
    },
    eventPayload: {
      userId,
      date,
      sleepTimestampUtc,
      ...(eodEnergy !== undefined ? { eodEnergy } : {}),
      ...(eodMood !== undefined ? { eodMood } : {}),
      ...(eodStrain !== undefined ? { eodStrain } : {}),
    },
    occurredAt: new Date(sleepTimestampUtc),
  });

  const scheduleDoc: any = await DailyCheckinScheduleModel.findOne({ userId, date });
  if (scheduleDoc) {
    let changed = false;
    for (const slot of scheduleDoc.slots) {
      if (slot.status === "PENDING" || slot.status === "SNOOZED") {
        slot.status = "CANCELLED_BY_RESCHEDULE";
        changed = true;
      }
    }
    if (changed) await scheduleDoc.save();
  }

  if (eodEnergy !== undefined || eodMood !== undefined || eodStrain !== undefined) {
    const dotUpdates: Record<string, any> = { "mental.scaleVersion": 5 };
    if (eodMood !== undefined) {
      dotUpdates["mental.eodMood"] = eodMood;
      dotUpdates["mental.mood"] = eodMood;
    }
    if (eodStrain !== undefined) {
      dotUpdates["mental.eodStrain"] = eodStrain;
      dotUpdates["mental.stress"] = eodStrain;
    }
    if (eodEnergy !== undefined) {
      const existingLog: any = await DailyLog.findOne({ userId, date }).lean();
      const prevCheckins: any[] = Array.isArray(existingLog?.mental?.energyCheckins)
        ? existingLog.mental.energyCheckins
        : [];
      dotUpdates["mental.energy"] = eodEnergy;
      dotUpdates["mental.energyCheckins"] = [
        ...prevCheckins,
        {
          timestampUtc: sleepTimestampUtc,
          energy: eodEnergy,
          ...(eodStrain !== undefined ? { strain: eodStrain } : {}),
          source: "eod_wind_down",
        },
      ];
    }

    await upsertDailyLogWithOutbox({
      userId,
      date,
      dotUpdates,
      preserveSignals: true,
      options: {
        clientMutationId: `${clientMutationId}_log`,
        source: input.source || "aven_sleep_conversation",
      },
    });
  }

  const [todayOccurrences, todayTasks] = await Promise.all([
    TemporalOccurrence.find({
      userId,
      localDate: date,
      status: { $in: ["SCHEDULED", "IN_PROGRESS", "PAUSED", "COMPLETED"] },
    })
      .select("title status")
      .lean(),
    Task.find({
      userId,
      dueDate: date,
      status: { $in: ["todo", "in_progress", "completed"] },
    })
      .select("title status")
      .lean(),
  ]);

  const completedTitles: string[] = [];
  const openTitles: string[] = [];
  const seen = new Set<string>();
  for (const occ of todayOccurrences as any[]) {
    const title = String(occ.title || "").trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    if (occ.status === "COMPLETED") completedTitles.push(title);
    else if (occ.status === "SCHEDULED" || occ.status === "IN_PROGRESS") openTitles.push(title);
  }
  for (const t of todayTasks as any[]) {
    const title = String(t.title || "").trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    if (t.status === "completed") completedTitles.push(title);
    else openTitles.push(title);
  }

  return {
    success: true,
    classification: "MAIN_SLEEP",
    date,
    sleepTimestampUtc,
    todayExecutionSummary: {
      completedTitles,
      openTitles,
      completedCount: completedTitles.length,
      totalCount: completedTitles.length + openTitles.length,
    },
    closedDay: true,
    eodMood,
    eodStrain,
    eodEnergy,
  };
}

export async function recordMorningWakeCheckinForUser(
  userId: string,
  input: MorningCheckinInput
): Promise<any> {
  const timezone = await resolveUserTimezone(userId, input.timezone);
  const user: any = await User.findById(userId).select("preferences").lean();
  const dayRolloverHour = user?.preferences?.dayRolloverHour ?? 4;

  const targetPurpose = input.wakeKind === "NAP_WAKE" ? "NAP_WAKE" : "WAKE_UP";
  let resolvedAlarm: any = null;
  if (input.alarmId) {
    resolvedAlarm = await UserAlarm.findOne({ userId, alarmId: input.alarmId }).lean();
  } else {
    resolvedAlarm = await UserAlarm.findOne({
      userId,
      purpose: targetPurpose,
      status: "DISMISSED",
      dismissedAtUtc: { $gte: Date.now() - 6 * 3600_000 },
    })
      .sort({ dismissedAtUtc: -1 })
      .lean();
  }

  const wakeTimestampUtc =
    (typeof input.wakeTimestampUtc === "number" && Number.isFinite(input.wakeTimestampUtc)
      ? input.wakeTimestampUtc
      : resolvedAlarm?.dismissedAtUtc) || Date.now();

  const activeDate = getActiveDate(timezone, dayRolloverHour, new Date(wakeTimestampUtc));

  // Handle NAP_WAKE without closing/rolling over the day
  if (input.wakeKind === "NAP_WAKE") {
    const existingLog: any = await DailyLog.findOne({ userId, date: activeDate }).lean();
    const prevNaps: any[] = Array.isArray(existingLog?.sleep?.naps) ? existingLog.sleep.naps : [];
    const updatedNaps = [...prevNaps];
    let lastOpenIdx = -1;
    for (let i = updatedNaps.length - 1; i >= 0; i--) {
      if (!updatedNaps[i]?.endUtc) {
        lastOpenIdx = i;
        break;
      }
    }
    let napDurationMin: number | undefined;
    if (lastOpenIdx >= 0) {
      const startUtc = Number(updatedNaps[lastOpenIdx].startUtc || wakeTimestampUtc);
      napDurationMin = Math.max(5, Math.round((wakeTimestampUtc - startUtc) / 60_000));
      updatedNaps[lastOpenIdx] = {
        ...updatedNaps[lastOpenIdx],
        endUtc: wakeTimestampUtc,
        durationMinutes: napDurationMin,
        refreshedScore: clampScale5(input.refreshedScore ?? input.morningEnergy),
      };
    } else {
      // Fallback: if no explicit nap start was logged, infer from a recent NAP_WAKE alarm (or default 45m)
      const recentNapAlarm: any =
        resolvedAlarm?.purpose === "NAP_WAKE"
          ? resolvedAlarm
          : await UserAlarm.findOne({
              userId,
              purpose: "NAP_WAKE",
              createdAt: { $gte: new Date(wakeTimestampUtc - 6 * 3600_000) },
            })
              .sort({ createdAt: -1 })
              .lean();
      const alarmCreatedMs = recentNapAlarm?.createdAt ? new Date(recentNapAlarm.createdAt).getTime() : NaN;
      const inferredStartUtc =
        Number.isFinite(alarmCreatedMs) &&
        alarmCreatedMs < wakeTimestampUtc - 5 * 60_000 &&
        wakeTimestampUtc - alarmCreatedMs <= 4 * 3600_000
          ? alarmCreatedMs
          : wakeTimestampUtc - 45 * 60_000;
      napDurationMin = Math.max(5, Math.round((wakeTimestampUtc - inferredStartUtc) / 60_000));
      updatedNaps.push({
        napId: `nap_${crypto.randomUUID().slice(0, 10)}`,
        startUtc: inferredStartUtc,
        endUtc: wakeTimestampUtc,
        durationMinutes: napDurationMin,
        refreshedScore: clampScale5(input.refreshedScore ?? input.morningEnergy),
        alarmId: recentNapAlarm?.alarmId || null,
        promotedToMainSleep: false,
      });
    }

    const energy = clampScale5(input.morningEnergy ?? input.refreshedScore);
    const dotUpdates: Record<string, any> = { "sleep.naps": updatedNaps };
    if (energy !== undefined) {
      const prevCheckins: any[] = Array.isArray(existingLog?.mental?.energyCheckins)
        ? existingLog.mental.energyCheckins
        : [];
      dotUpdates["mental.energy"] = energy;
      dotUpdates["mental.scaleVersion"] = 5;
      dotUpdates["mental.energyCheckins"] = [
        ...prevCheckins,
        { timestampUtc: wakeTimestampUtc, energy, source: "nap_wake" },
      ];
    }

    await upsertDailyLogWithOutbox({
      userId,
      date: activeDate,
      dotUpdates,
      preserveSignals: true,
      options: {
        clientMutationId: `mut_nap_wake_${userId}_${activeDate}_${Math.floor(wakeTimestampUtc / 60_000)}`,
        source: input.source || "aven_nap_checkin",
      },
    });

    if (resolvedAlarm?.alarmId) {
      await UserAlarm.updateOne(
        { userId, alarmId: resolvedAlarm.alarmId },
        { $set: { wakeConfirmedAtUtc: Date.now() } }
      );
    }
    const cascade = await cancelWakeCascadeAfterCheckin(userId, wakeTimestampUtc, {
      activeAlarmId: resolvedAlarm?.alarmId,
      purpose: "NAP_WAKE",
    });

    return {
      success: true,
      wakeKind: "NAP_WAKE",
      date: activeDate,
      napDurationMinutes: napDurationMin,
      cancelledAlarms: cascade.cancelledCount,
    };
  }

  // MAIN_WAKE: Auto-compute sleepHours from prior sleepTimestampUtc (or promoted late nap >= 4.5h)
  const prevSession: any = await DailySession.findOne({
    userId,
    sleepTimestampUtc: { $ne: null, $lt: wakeTimestampUtc },
  })
    .sort({ sleepTimestampUtc: -1 })
    .lean();

  let sleepStartUtc: number | null = prevSession?.sleepTimestampUtc || null;

  // Self-correction safety net: promote an unclosed late-night nap >= 4.5h into main sleep
  const recentLog: any = await DailyLog.findOne({
    userId,
    date: { $in: [activeDate, addDaysToLocalDate(activeDate, -1)] },
  })
    .sort({ date: -1 })
    .lean();
  if (Array.isArray(recentLog?.sleep?.naps)) {
    const unclosedLateNap = [...recentLog.sleep.naps]
      .reverse()
      .find(
        (n: any) =>
          !n.endUtc &&
          typeof n.startUtc === "number" &&
          wakeTimestampUtc - n.startUtc >= 4.5 * 3600_000
      );
    if (unclosedLateNap && (!sleepStartUtc || unclosedLateNap.startUtc > sleepStartUtc)) {
      sleepStartUtc = unclosedLateNap.startUtc;
    }
  }

  let sleepHours: number | undefined;
  let sleepTime: string | undefined;
  if (sleepStartUtc && wakeTimestampUtc > sleepStartUtc) {
    const rawHours = (wakeTimestampUtc - sleepStartUtc) / 3_600_000;
    if (rawHours >= 1 && rawHours <= 16) {
      sleepHours = Number(rawHours.toFixed(2));
      sleepTime = getLocalDateAndTimeInTz(sleepStartUtc, timezone).localTime;
    }
  }
  const wakeTime = getLocalDateAndTimeInTz(wakeTimestampUtc, timezone).localTime;

  const usualSleepTime = user?.preferences?.usualSleepTime || "23:30";
  const energyCheckinCount = user?.preferences?.energyCheckinCount ?? 4;
  const windDownTime = user?.preferences?.windDownTime || null;
  const rawInterval = user?.preferences?.checkinIntervalHours;
  const checkinIntervalHours =
    typeof rawInterval === "number" && Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 4
      ? rawInterval
      : null;

  const computed = dailyCheckinScheduler.computeSchedule({
    userId,
    date: activeDate,
    wakeTimestampUtc,
    usualSleepTime,
    windDownTime,
    timezone,
    energyCheckinCount,
    checkinIntervalHours,
  });

  await autoClosePriorSessionsWithOutbox(userId, computed.date);

  const clientMutationId = `mut_wake_${userId}_${computed.date}_${Math.floor(wakeTimestampUtc / 60_000)}`;
  await upsertDailySessionWithOutbox({
    userId,
    date: computed.date,
    eventType: "domain.daily_session.woke",
    source: input.source || "aven_morning_checkin",
    clientMutationId,
    domainUpdates: {
      wakeTimestampUtc,
      estimatedSleepWindowEndUtc: computed.targetSleepTimestampUtc,
      wakingWindowMinutes: computed.wakingWindowMinutes,
      configuredCheckinCount: computed.configuredCount,
      autoClosed: false,
    },
    eventPayload: {
      userId,
      date: computed.date,
      wakeTimestampUtc,
      targetSleepTimestampUtc: computed.targetSleepTimestampUtc,
      wakingWindowMinutes: computed.wakingWindowMinutes,
      configuredCheckinCount: computed.configuredCount,
      timezone,
    },
    occurredAt: new Date(wakeTimestampUtc),
  });

  const scheduleDoc: any = await DailyCheckinScheduleModel.findOneAndUpdate(
    { userId, date: computed.date },
    {
      $set: {
        timezone,
        wakeTimestampUtc: computed.wakeTimestampUtc,
        targetSleepTimestampUtc: computed.targetSleepTimestampUtc,
        wakingWindowMinutes: computed.wakingWindowMinutes,
        intervalMinutes: computed.intervalMinutes,
        configuredCount: computed.configuredCount,
        eodPromptAtUtc: computed.eodPromptAtUtc,
        slots: computed.slots,
      },
    },
    { upsert: true, new: true }
  );

  const sleepQuality = clampScale5(input.sleepQuality);
  const morningEnergy = clampScale5(input.morningEnergy);

  if (scheduleDoc && Array.isArray(scheduleDoc.slots) && (sleepQuality !== undefined || morningEnergy !== undefined)) {
    const slot0 = scheduleDoc.slots.find((s: any) => s.slotIndex === 0);
    if (slot0) {
      slot0.status = "COMPLETED";
      slot0.completedAtUtc = wakeTimestampUtc;
      if (morningEnergy !== undefined) slot0.energyValue = morningEnergy;
      if (sleepQuality !== undefined) slot0.sleepQualityValue = sleepQuality;
      await scheduleDoc.save();
    }
  }

  const existingLog: any = await DailyLog.findOne({ userId, date: computed.date }).lean();
  const prevCheckins: any[] = Array.isArray(existingLog?.mental?.energyCheckins)
    ? existingLog.mental.energyCheckins
    : [];

  const dotUpdates: Record<string, any> = {};
  if (sleepHours !== undefined) {
    dotUpdates["sleep.hours"] = sleepHours;
    dotUpdates["sleep.source"] = "EXPLICIT_SLEEP_ALARM";
    dotUpdates["sleep.confidence"] = 0.92;
  }
  if (sleepStartUtc) dotUpdates["sleep.sleepStartUtc"] = sleepStartUtc;
  dotUpdates["sleep.wakeEndUtc"] = wakeTimestampUtc;
  if (sleepTime) dotUpdates["sleep.sleepTime"] = sleepTime;
  if (wakeTime) dotUpdates["sleep.wakeTime"] = wakeTime;
  if (sleepQuality !== undefined) {
    dotUpdates["sleep.quality"] = sleepQuality;
    dotUpdates["sleep.morningQualityScale"] = 5;
  }
  if (morningEnergy !== undefined) {
    dotUpdates["mental.energy"] = morningEnergy;
    dotUpdates["mental.scaleVersion"] = 5;
    dotUpdates["mental.energyCheckins"] = [
      ...prevCheckins,
      { timestampUtc: wakeTimestampUtc, energy: morningEnergy, source: "morning_wake" },
    ];
  }

  if (Object.keys(dotUpdates).length > 0) {
    await upsertDailyLogWithOutbox({
      userId,
      date: computed.date,
      dotUpdates,
      preserveSignals: true,
      options: {
        clientMutationId: `mut_wake_log_${userId}_${computed.date}_${wakeTimestampUtc}`,
        source: input.source || "aven_morning_checkin",
        occurredAt: new Date(wakeTimestampUtc),
      },
    });
  }

  if (resolvedAlarm?.alarmId) {
    await UserAlarm.updateOne(
      { userId, alarmId: resolvedAlarm.alarmId },
      { $set: { wakeConfirmedAtUtc: Date.now() } }
    );
  }
  const cascade = await cancelWakeCascadeAfterCheckin(userId, wakeTimestampUtc, {
    activeAlarmId: resolvedAlarm?.alarmId,
    purpose: "WAKE_UP",
  });

  return {
    success: true,
    wakeKind: "MAIN_WAKE",
    date: computed.date,
    wakeTimestampUtc,
    wakeTime,
    sleepHours,
    sleepQuality,
    morningEnergy,
    cancelledBackupAlarms: cascade.cancelledCount,
  };
}
