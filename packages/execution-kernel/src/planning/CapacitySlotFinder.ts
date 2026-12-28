import mongoose from "mongoose";
import { ScheduleQueryRepository } from "../repositories/ScheduleQueryRepository";
import { DailyLog } from "../server/db/models/DailyLog";
import { MemoryRepository } from "../memory/MemoryRepository";
import { Goal } from "../server/db/models/Goal";
import { GoalStatsModel } from "../server/db/models/GoalStatsModel";
import { Task } from "../server/db/models/Task";

export interface CapacitySlotCandidate {
  date: string;
  dayLabel: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  score: number;
  estimatedEnergy: number | null;
  energyBand: "peak" | "moderate" | "low" | "unknown";
  reason: string;
}

export interface WeeklySlotTemplate {
  preferredTime: string;
  durationMinutes: number;
  preferredWeekdays: number[];
  reason: string;
}

export interface ContinuousFreeWindow {
  date: string;
  dayLabel: string;
  startTime: string;
  endTime: string;
  availableMinutes: number;
  energyBand: "peak" | "moderate" | "low" | "unknown";
}

export interface CapacitySlotReport {
  startDate: string;
  endDate: string;
  sessionDurationMinutes: number;
  telemetryStatus: "OBSERVED" | "UNOBSERVED";
  peakHours: string[];
  troughHours: string[];
  preferredWindows: string[];
  activeGoalLoadPercent: number | null;
  slots: CapacitySlotCandidate[];
  freeWindows: ContinuousFreeWindow[];
  recommendedWeeklyTemplate: WeeklySlotTemplate;
  coverageNote: string;
}

function parseMinutes(hhmm?: string | null): number | null {
  if (!hhmm || typeof hhmm !== "string") return null;
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function addDaysISO(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getDayLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function getUserIdMatcher(userId: string) {
  const arr: any[] = [userId, String(userId)];
  if (mongoose.Types?.ObjectId?.isValid?.(userId)) {
    arr.push(new mongoose.Types.ObjectId(userId));
  }
  return { $in: arr };
}

/**
 * CapacitySlotFinder
 *
 * Deterministic Demand-vs-Capacity scheduler. Reads:
 *   1. Hard schedule commitments over [startDate .. startDate + horizonDays]
 *   2. 14-day circadian energy profile (from DailyLog hourly energy check-ins)
 *   3. Remembered focus/time preferences (MemoryRepository)
 *   4. Current active goal pressure
 *
 * Never invents energy telemetry: sets telemetryStatus = "UNOBSERVED" when
 * insufficient energy history exists so Aven asks the user instead of guessing.
 */
export class CapacitySlotFinder {
  private static instance: CapacitySlotFinder;

  static getInstance(): CapacitySlotFinder {
    if (!CapacitySlotFinder.instance) {
      CapacitySlotFinder.instance = new CapacitySlotFinder();
    }
    return CapacitySlotFinder.instance;
  }

  async findSlots(
    userId: string,
    opts?: {
      startDate?: string;
      horizonDays?: number;
      sessionDurationMinutes?: number;
      slotsPerDay?: number;
      preferredTimeOfDay?: "morning" | "afternoon" | "evening" | "any";
    }
  ): Promise<CapacitySlotReport> {
    const startDate =
      opts?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.startDate)
        ? opts.startDate
        : new Date().toISOString().slice(0, 10);
    const horizonDays = Math.max(1, Math.min(14, Math.round(opts?.horizonDays ?? 7)));
    const sessionDuration = Math.max(30, Math.min(120, Math.round(opts?.sessionDurationMinutes ?? 60)));
    const slotsPerDay = Math.max(1, Math.min(3, Math.round(opts?.slotsPerDay ?? 1)));
    const endDate = addDaysISO(startDate, horizonDays - 1);

    const userMatcher = getUserIdMatcher(userId);
    const [scheduleRes, recentLogs, memories, activeGoals, timedTasks]: any = await Promise.all([
      ScheduleQueryRepository.getInstance()
        .queryOccurrences(userId, { startDate, endDate })
        .catch(() => ({ items: [] })),
      mongoose.connection?.readyState === 1
        ? DailyLog.find({ userId: userMatcher })
            .sort({ date: -1 })
            .limit(14)
            .select("date mental energyCheckins sleep")
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
      MemoryRepository.getInstance()
        .getActiveMemories(userId)
        .catch(() => []),
      mongoose.connection?.readyState === 1
        ? Goal.find({ userId: userMatcher, status: "active" }).select("_id").lean().catch(() => [])
        : Promise.resolve([]),
      mongoose.connection?.readyState === 1
        ? Task.find({
            userId: userMatcher,
            dueDate: { $gte: startDate, $lte: endDate },
            dueTime: { $nin: [null, ""] },
            status: { $nin: ["completed", "skipped", "deleted", "archived"] },
            deletedAt: null,
          })
            .select("dueDate dueTime metadata")
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    // 1. Compute average hourly energy from real telemetry
    const hourBuckets: Record<number, number[]> = {};
    let totalEnergyPoints = 0;
    for (const log of recentLogs || []) {
      const checkins: any[] = Array.isArray(log?.energyCheckins) ? log.energyCheckins : [];
      for (const c of checkins) {
        const score = Number(c?.energy ?? c?.score ?? c?.level);
        if (!Number.isFinite(score) || score <= 0) continue;
        let hour: number | null = null;
        if (typeof c?.hour === "number") hour = c.hour;
        else if (c?.timestamp) {
          const dt = new Date(c.timestamp);
          if (Number.isFinite(dt.getTime())) hour = dt.getHours();
        } else if (typeof c?.time === "string") {
          const mins = parseMinutes(c.time);
          if (mins !== null) hour = Math.floor(mins / 60);
        }
        if (hour !== null && hour >= 0 && hour <= 23) {
          if (!hourBuckets[hour]) hourBuckets[hour] = [];
          hourBuckets[hour].push(score <= 5 ? score * 2 : Math.min(10, score));
          totalEnergyPoints++;
        }
      }
    }

    const avgByHour = new Map<number, number>();
    for (const [hStr, vals] of Object.entries(hourBuckets)) {
      const h = Number(hStr);
      avgByHour.set(h, Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)));
    }
    const telemetryStatus: "OBSERVED" | "UNOBSERVED" = totalEnergyPoints >= 3 ? "OBSERVED" : "UNOBSERVED";

    const rankedHours = Array.from(avgByHour.entries()).sort((a, b) => b[1] - a[1]);
    const peakHours = rankedHours.slice(0, 3).map(([h]) => formatHHMM(h * 60));
    const troughHours = rankedHours.slice(-2).map(([h]) => formatHHMM(h * 60));

    // 2. Detect preference windows from memory
    const prefWindows: string[] = [];
    const prefSet = new Set<"morning" | "afternoon" | "evening">();
    if (opts?.preferredTimeOfDay && opts.preferredTimeOfDay !== "any") {
      prefSet.add(opts.preferredTimeOfDay);
      prefWindows.push(opts.preferredTimeOfDay);
    }
    for (const mem of (memories || []).slice(0, 30)) {
      const text = String(mem?.content || mem?.summary || "").toLowerCase();
      if (/evening|night|after work/.test(text) && /work|study|focus|learn|deep/.test(text)) {
        prefSet.add("evening");
      }
      if (/morning|early/.test(text) && /work|study|focus|learn|deep/.test(text)) {
        prefSet.add("morning");
      }
    }
    for (const p of prefSet) {
      if (!prefWindows.includes(p)) prefWindows.push(p);
    }

    // 3. Active goal load (honest summary)
    let activeGoalLoadPercent: number | null = null;
    if (Array.isArray(activeGoals) && activeGoals.length > 0 && mongoose.connection?.readyState === 1) {
      try {
        const gIds = activeGoals.map((g: any) => String(g._id));
        const stats: any[] = await GoalStatsModel.find({ goalId: { $in: gIds } })
          .select("pressureScore")
          .lean();
        if (stats.length > 0) {
          const avg = stats.reduce((s, x) => s + (Number(x.pressureScore) || 0), 0) / stats.length;
          activeGoalLoadPercent = Math.min(100, Math.max(0, Math.round(avg)));
        }
      } catch {
        // Non-fatal
      }
    }

    // 4. Index occupied intervals per day (with 15m transition buffer)
    const occByDate = new Map<string, Array<{ start: number; end: number }>>();
    const occItems: any[] = Array.isArray(scheduleRes?.items) ? scheduleRes.items : [];
    for (const item of occItems) {
      const dateStr = String(item?.dateOnly || item?.date || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
      if (item?.status === "CANCELLED" || item?.status === "SKIPPED") continue;
      const startMin = parseMinutes(item?.startTime || item?.localStartTime);
      const dur = Number(item?.durationMinutes || item?.plannedDurationMinutes) || 60;
      if (startMin === null) continue;
      const list = occByDate.get(dateStr) || [];
      list.push({ start: startMin - 15, end: startMin + dur + 15 });
      occByDate.set(dateStr, list);
    }

    // 4b. Also reserve existing timed tasks (with 15m transition buffer) so we never double-book
    for (const t of Array.isArray(timedTasks) ? timedTasks : []) {
      const dateStr = String(t?.dueDate || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
      const startMin = parseMinutes(t?.dueTime);
      if (startMin === null) continue;
      const dur = Math.max(15, Number(t?.metadata?.estimatedDuration) || 45);
      const list = occByDate.get(dateStr) || [];
      list.push({ start: startMin - 15, end: startMin + dur + 15 });
      occByDate.set(dateStr, list);
    }

    // 5. Compute true continuous unblocked free windows + scored candidate slots per day (08:00 - 22:30)
    const allSlots: CapacitySlotCandidate[] = [];
    const freeWindows: ContinuousFreeWindow[] = [];
    for (let dIdx = 0; dIdx < horizonDays; dIdx++) {
      const dateStr = addDaysISO(startDate, dIdx);
      const dayLabel = getDayLabel(dateStr);
      const busy = [...(occByDate.get(dateStr) || [])].sort((a, b) => a.start - b.start);

      // Build merged busy intervals clamped to [08:00, 22:30] to extract true continuous free windows
      const winStartMin = 8 * 60;
      const winEndMin = 22 * 60 + 30;
      const mergedBusy: Array<{ start: number; end: number }> = [];
      for (const b of busy) {
        const s = Math.max(winStartMin, b.start);
        const e = Math.min(winEndMin, b.end);
        if (e <= s) continue;
        const last = mergedBusy[mergedBusy.length - 1];
        if (last && s <= last.end) last.end = Math.max(last.end, e);
        else mergedBusy.push({ start: s, end: e });
      }
      let cursor = winStartMin;
      for (const mb of mergedBusy) {
        if (mb.start - cursor >= 30) {
          const midHour = Math.floor((cursor + mb.start) / 2 / 60);
          const midEnergy = avgByHour.get(midHour) ?? null;
          freeWindows.push({
            date: dateStr,
            dayLabel,
            startTime: formatHHMM(cursor),
            endTime: formatHHMM(mb.start),
            availableMinutes: mb.start - cursor,
            energyBand:
              midEnergy === null ? "unknown" : midEnergy >= 7 ? "peak" : midEnergy >= 4.8 ? "moderate" : "low",
          });
        }
        cursor = Math.max(cursor, mb.end);
      }
      if (winEndMin - cursor >= 30) {
        const midHour = Math.floor((cursor + winEndMin) / 2 / 60);
        const midEnergy = avgByHour.get(midHour) ?? null;
        freeWindows.push({
          date: dateStr,
          dayLabel,
          startTime: formatHHMM(cursor),
          endTime: formatHHMM(winEndMin),
          availableMinutes: winEndMin - cursor,
          energyBand:
            midEnergy === null ? "unknown" : midEnergy >= 7 ? "peak" : midEnergy >= 4.8 ? "moderate" : "low",
        });
      }

      const dayCandidates: CapacitySlotCandidate[] = [];

      for (let startMin = 8 * 60; startMin + sessionDuration <= 22 * 60 + 30; startMin += 60) {
        const endMin = startMin + sessionDuration;
        const collides = busy.some((b) => startMin < b.end && endMin > b.start);
        if (collides) continue;

        const hour = Math.floor(startMin / 60);
        const estEnergy = avgByHour.get(hour) ?? null;
        const energyScore = estEnergy !== null ? estEnergy / 10 : 0.55;
        const energyBand: CapacitySlotCandidate["energyBand"] =
          estEnergy === null
            ? "unknown"
            : estEnergy >= 7
              ? "peak"
              : estEnergy >= 4.8
                ? "moderate"
                : "low";

        let prefBonus = 0.4;
        if (hour >= 18 && hour <= 21 && prefSet.has("evening")) prefBonus = 1.0;
        else if (hour >= 8 && hour <= 11 && prefSet.has("morning")) prefBonus = 1.0;
        else if (hour >= 13 && hour <= 16 && prefSet.has("afternoon")) prefBonus = 1.0;

        // Slight natural bias for calm evening focus if no energy/pref observed
        const defaultBias = telemetryStatus === "UNOBSERVED" && hour >= 19 && hour <= 21 ? 0.25 : 0;
        const bufferBonus = busy.length === 0 ? 0.8 : 0.65;
        const score = Number((0.5 * energyScore + 0.3 * prefBonus + 0.2 * bufferBonus + defaultBias).toFixed(3));

        const reasons: string[] = [];
        if (estEnergy !== null) {
          reasons.push(`${energyBand} energy (${estEnergy}/10)`);
        }
        if (prefBonus === 1.0) {
          reasons.push("matches preferred window");
        }
        reasons.push("schedule free");

        dayCandidates.push({
          date: dateStr,
          dayLabel: getDayLabel(dateStr),
          startTime: formatHHMM(startMin),
          endTime: formatHHMM(endMin),
          durationMinutes: sessionDuration,
          score,
          estimatedEnergy: estEnergy,
          energyBand,
          reason: reasons.join(" · "),
        });
      }

      dayCandidates.sort((a, b) => b.score - a.score);
      allSlots.push(...dayCandidates.slice(0, slotsPerDay));
    }

    // Compute a reusable weekly template from top-scored slots for multi-month projections
    const timeFreq = new Map<string, number>();
    const weekdayScore = new Map<number, number>();
    for (const s of allSlots) {
      timeFreq.set(s.startTime, (timeFreq.get(s.startTime) || 0) + 1);
      const dow = new Date(`${s.date}T12:00:00Z`).getUTCDay();
      weekdayScore.set(dow, (weekdayScore.get(dow) || 0) + s.score);
    }
    const topTime =
      Array.from(timeFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
      (prefSet.has("morning") ? "09:00" : prefSet.has("afternoon") ? "14:00" : "19:00");
    const preferredWeekdays = Array.from(weekdayScore.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([d]) => d)
      .sort((a, b) => a - b);
    const recommendedWeeklyTemplate: WeeklySlotTemplate = {
      preferredTime: topTime,
      durationMinutes: sessionDuration,
      preferredWeekdays: preferredWeekdays.length > 0 ? preferredWeekdays : [1, 3, 5],
      reason:
        telemetryStatus === "OBSERVED"
          ? `Best open ${sessionDuration}-minute window around ${topTime} based on your schedule and recent energy`
          : `Most consistently open ${sessionDuration}-minute window around ${topTime}`,
    };

    const coverageNote =
      telemetryStatus === "OBSERVED"
        ? `Ranked using ${totalEnergyPoints} energy check-ins from the past 14 days and your live schedule.`
        : "Not enough hourly energy check-ins logged yet — slots avoid calendar conflicts. Ask the user their preferred time of day if helpful.";

    return {
      startDate,
      endDate,
      sessionDurationMinutes: sessionDuration,
      telemetryStatus,
      peakHours,
      troughHours,
      preferredWindows: prefWindows,
      activeGoalLoadPercent,
      slots: allSlots,
      freeWindows,
      recommendedWeeklyTemplate,
      coverageNote,
    };
  }
}

/**
 * Picks a concrete collision-free dueDate/dueTime/estimatedMinutes for a goal task.
 * Uses exact detailed slots when inside the 14-day report window, or projects the
 * report's recommendedWeeklyTemplate for later dates in multi-month goals.
 */
export function assignSlotToDate(
  dateStr: string,
  report: CapacitySlotReport | null | undefined,
  usedDateTimes: Set<string>,
  preferredDurationMinutes?: number
): { dueDate: string; dueTime: string; estimatedMinutes: number } {
  const duration = Math.max(
    30,
    Math.min(120, Math.round(preferredDurationMinutes || report?.recommendedWeeklyTemplate?.durationMinutes || report?.sessionDurationMinutes || 60))
  );

  const exactSlot = report?.slots?.find(
    (s) => s.date === dateStr && !usedDateTimes.has(`${dateStr}|${s.startTime}`)
  );
  if (exactSlot) {
    usedDateTimes.add(`${dateStr}|${exactSlot.startTime}`);
    return {
      dueDate: dateStr,
      dueTime: exactSlot.startTime,
      estimatedMinutes: exactSlot.durationMinutes || duration,
    };
  }

  const baseTime = report?.recommendedWeeklyTemplate?.preferredTime || "19:00";
  let mins = parseMinutes(baseTime);
  if (mins === null) mins = 19 * 60;

  let candidate = formatHHMM(mins);
  let attempts = 0;
  while (usedDateTimes.has(`${dateStr}|${candidate}`) && attempts < 6) {
    mins = mins + 60 <= 22 * 60 ? mins + 60 : Math.max(8 * 60, mins - 60);
    candidate = formatHHMM(mins);
    attempts++;
  }
  usedDateTimes.add(`${dateStr}|${candidate}`);
  return {
    dueDate: dateStr,
    dueTime: candidate,
    estimatedMinutes: duration,
  };
}
