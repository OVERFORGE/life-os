/**
 * sleepArbitrator.ts
 *
 * Hierarchical Sensor-Fusion Sleep Arbitrator (Apple HealthKit / Oura / WHOOP pattern).
 * Ensures low-confidence passive phone heuristics NEVER overwrite explicit user
 * bedtime check-ins, alarm wake events, or manual edits.
 */

import { DailySession } from "@/features/dailySession/models/DailySession";
import { UserAlarm } from "@/server/db/models/UserAlarm";

export type SleepSource =
  | "MANUAL_EDIT"
  | "EXPLICIT_SLEEP_ALARM"
  | "WEARABLE"
  | "ANDROID_SLEEP_API"
  | "PASSIVE_SCREEN_HEURISTIC";

export const SLEEP_SOURCE_PRIORITY: Record<SleepSource, number> = {
  MANUAL_EDIT: 100,
  EXPLICIT_SLEEP_ALARM: 90,
  WEARABLE: 80,
  ANDROID_SLEEP_API: 55,
  PASSIVE_SCREEN_HEURISTIC: 30,
};

export const SLEEP_SOURCE_CONFIDENCE: Record<SleepSource, number> = {
  MANUAL_EDIT: 1.0,
  EXPLICIT_SLEEP_ALARM: 0.92,
  WEARABLE: 0.88,
  ANDROID_SLEEP_API: 0.72,
  PASSIVE_SCREEN_HEURISTIC: 0.55,
};

export function normalizeSleepSource(raw?: unknown): SleepSource | null {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "MANUAL_EDIT" || s === "MANUAL" || s === "USER_EDIT") return "MANUAL_EDIT";
  if (s === "EXPLICIT_SLEEP_ALARM" || s === "ALARM" || s === "EXPLICIT") return "EXPLICIT_SLEEP_ALARM";
  if (s === "WEARABLE" || s === "GOOGLE_FIT" || s === "HEALTH_CONNECT") return "WEARABLE";
  if (s === "ANDROID_SLEEP_API" || s === "PASSIVE_SLEEP_API" || s === "SLEEP_API") return "ANDROID_SLEEP_API";
  if (s === "PASSIVE_SCREEN_HEURISTIC" || s === "SCREEN_HEURISTIC" || s === "PASSIVE") return "PASSIVE_SCREEN_HEURISTIC";
  return null;
}

export function formatTimeInTimezone(utcMs: number, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(utcMs));
    const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
    const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
    return `${hh === "24" ? "00" : hh}:${mm}`;
  } catch {
    return new Date(utcMs).toISOString().slice(11, 16);
  }
}

export function computeHoursBetweenClockTimes(sleepTime: string, wakeTime: string): number | null {
  const sm = sleepTime.match(/^(\d{1,2}):(\d{2})$/);
  const wm = wakeTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!sm || !wm) return null;
  const sMin = Number(sm[1]) * 60 + Number(sm[2]);
  const wMin = Number(wm[1]) * 60 + Number(wm[2]);
  if (sMin < 0 || sMin >= 1440 || wMin < 0 || wMin >= 1440) return null;
  const diffMin = wMin >= sMin ? wMin - sMin : 1440 - sMin + wMin;
  const hours = diffMin / 60;
  if (hours < 0.5 || hours > 18) return null;
  return Number(hours.toFixed(2));
}

export function humanizeSleepSource(source?: string | null): string {
  switch (normalizeSleepSource(source)) {
    case "MANUAL_EDIT":
      return "Edited by you";
    case "EXPLICIT_SLEEP_ALARM":
      return "From alarm & wind-down";
    case "WEARABLE":
      return "From wearable";
    case "ANDROID_SLEEP_API":
      return "Auto-detected (Sleep API)";
    case "PASSIVE_SCREEN_HEURISTIC":
      return "Auto-detected (phone rest)";
    default:
      return "Logged";
  }
}

export interface SleepResolutionCandidate {
  hours: number;
  sleepTime: string;
  wakeTime: string;
  sleepStartUtc: number | null;
  wakeEndUtc: number | null;
  source: SleepSource;
  confidence: number;
}

export async function resolveAuthoritativeSleepWindow(input: {
  userId: string;
  wakeTimestampUtc: number;
  timezone: string;
  incomingHours?: number | null;
  incomingSleepTime?: string | null;
  incomingWakeTime?: string | null;
  incomingSleepStartUtc?: number | null;
  incomingSource?: SleepSource | string | null;
  existingSleep?: {
    hours?: number | null;
    sleepTime?: string | null;
    wakeTime?: string | null;
    sleepStartUtc?: number | null;
    wakeEndUtc?: number | null;
    source?: string | null;
    confidence?: number | null;
  } | null;
}): Promise<SleepResolutionCandidate | null> {
  const {
    userId,
    wakeTimestampUtc,
    timezone,
    incomingHours,
    incomingSleepTime,
    incomingWakeTime,
    incomingSleepStartUtc,
    existingSleep,
  } = input;

  const incomingSource = normalizeSleepSource(input.incomingSource);
  const existingSource = normalizeSleepSource(existingSleep?.source);

  // Rule 1: Existing MANUAL_EDIT locks the night unless the new request is also MANUAL_EDIT
  if (
    existingSource === "MANUAL_EDIT" &&
    incomingSource !== "MANUAL_EDIT" &&
    typeof existingSleep?.hours === "number" &&
    existingSleep.hours >= 0.5
  ) {
    return {
      hours: Number(existingSleep.hours.toFixed(2)),
      sleepTime: existingSleep.sleepTime || formatTimeInTimezone(wakeTimestampUtc - existingSleep.hours * 3_600_000, timezone),
      wakeTime: existingSleep.wakeTime || formatTimeInTimezone(wakeTimestampUtc, timezone),
      sleepStartUtc: existingSleep.sleepStartUtc ?? null,
      wakeEndUtc: existingSleep.wakeEndUtc ?? wakeTimestampUtc,
      source: "MANUAL_EDIT",
      confidence: 1.0,
    };
  }

  const candidates: Array<SleepResolutionCandidate & { priority: number }> = [];

  // Candidate A: Explicit prior DailySession sleepTimestampUtc + wake/alarm timestamp (Priority 90)
  const [prevSession, recentAlarm]: any = await Promise.all([
    DailySession.findOne({
      userId,
      sleepTimestampUtc: { $ne: null, $lt: wakeTimestampUtc },
    })
      .sort({ sleepTimestampUtc: -1 })
      .lean()
      .catch(() => null),
    UserAlarm.findOne({
      userId,
      purpose: "WAKE_UP",
      status: "DISMISSED",
      dismissedAtUtc: { $gte: wakeTimestampUtc - 6 * 3_600_000, $lte: wakeTimestampUtc + 3_600_000 },
    })
      .sort({ dismissedAtUtc: -1 })
      .lean()
      .catch(() => null),
  ]);

  if (prevSession?.sleepTimestampUtc) {
    const effectiveWakeUtc =
      recentAlarm?.dismissedAtUtc &&
      Math.abs(recentAlarm.dismissedAtUtc - wakeTimestampUtc) <= 45 * 60_000
        ? Math.min(wakeTimestampUtc, recentAlarm.dismissedAtUtc)
        : wakeTimestampUtc;
    const rawHours = (effectiveWakeUtc - Number(prevSession.sleepTimestampUtc)) / 3_600_000;
    if (rawHours >= 1 && rawHours <= 16) {
      candidates.push({
        hours: Number(rawHours.toFixed(2)),
        sleepTime: formatTimeInTimezone(Number(prevSession.sleepTimestampUtc), timezone),
        wakeTime: formatTimeInTimezone(effectiveWakeUtc, timezone),
        sleepStartUtc: Number(prevSession.sleepTimestampUtc),
        wakeEndUtc: effectiveWakeUtc,
        source: "EXPLICIT_SLEEP_ALARM",
        confidence: SLEEP_SOURCE_CONFIDENCE.EXPLICIT_SLEEP_ALARM,
        priority: SLEEP_SOURCE_PRIORITY.EXPLICIT_SLEEP_ALARM,
      });
    }
  }

  // Candidate B: Incoming value (respecting its true source priority!)
  const validIncomingHours =
    typeof incomingHours === "number" && Number.isFinite(incomingHours) && incomingHours >= 0.5 && incomingHours <= 16
      ? Number(incomingHours.toFixed(2))
      : incomingSleepTime && incomingWakeTime
        ? computeHoursBetweenClockTimes(incomingSleepTime, incomingWakeTime)
        : typeof incomingSleepStartUtc === "number" &&
            Number.isFinite(incomingSleepStartUtc) &&
            incomingSleepStartUtc < wakeTimestampUtc
          ? (() => {
              const h = (wakeTimestampUtc - incomingSleepStartUtc) / 3_600_000;
              return h >= 1 && h <= 16 ? Number(h.toFixed(2)) : null;
            })()
          : null;

  if (validIncomingHours !== null) {
    // Untyped incoming sleepHours is treated as PASSIVE if lower than explicit,
    // or MANUAL_EDIT only when explicitly tagged as MANUAL_EDIT.
    const effSource: SleepSource = incomingSource ?? "PASSIVE_SCREEN_HEURISTIC";
    const startUtc =
      typeof incomingSleepStartUtc === "number" && Number.isFinite(incomingSleepStartUtc)
        ? incomingSleepStartUtc
        : Math.round(wakeTimestampUtc - validIncomingHours * 3_600_000);
    candidates.push({
      hours: validIncomingHours,
      sleepTime: incomingSleepTime || formatTimeInTimezone(startUtc, timezone),
      wakeTime: incomingWakeTime || formatTimeInTimezone(wakeTimestampUtc, timezone),
      sleepStartUtc: startUtc,
      wakeEndUtc: wakeTimestampUtc,
      source: effSource,
      confidence: SLEEP_SOURCE_CONFIDENCE[effSource],
      priority: SLEEP_SOURCE_PRIORITY[effSource],
    });
  }

  // Candidate C: Existing stored value (never downgrade)
  if (
    existingSource &&
    typeof existingSleep?.hours === "number" &&
    existingSleep.hours >= 0.5 &&
    existingSleep.hours <= 16
  ) {
    candidates.push({
      hours: Number(existingSleep.hours.toFixed(2)),
      sleepTime:
        existingSleep.sleepTime ||
        formatTimeInTimezone(wakeTimestampUtc - existingSleep.hours * 3_600_000, timezone),
      wakeTime: existingSleep.wakeTime || formatTimeInTimezone(wakeTimestampUtc, timezone),
      sleepStartUtc: existingSleep.sleepStartUtc ?? null,
      wakeEndUtc: existingSleep.wakeEndUtc ?? wakeTimestampUtc,
      source: existingSource,
      confidence: existingSleep.confidence ?? SLEEP_SOURCE_CONFIDENCE[existingSource],
      priority: SLEEP_SOURCE_PRIORITY[existingSource],
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.priority - a.priority || b.confidence - a.confidence);
  const { priority: _p, ...winner } = candidates[0];
  return winner;
}

