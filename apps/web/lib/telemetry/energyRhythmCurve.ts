import { getActiveDate, normalizeRatingSignal } from "@life-os/execution-kernel";

export type EnergyRangeOption = "1d" | "2d" | "7d" | "14d" | "30d";

export interface RawEnergyCheckin {
  timestampUtc?: number;
  energy?: number;
  strain?: number;
  mood?: number;
  source?: string;
}

export interface RawEnergyLogInput {
  date: string;
  updatedAt?: string | Date | null;
  mental?: {
    energy?: number | null;
    stress?: number | null;
    scaleVersion?: number | null;
    energyCheckins?: RawEnergyCheckin[];
  } | null;
  sleep?: {
    sleepTime?: string | null;
    wakeTime?: string | null;
  } | null;
}

export interface RawDailySessionInput {
  date: string;
  wakeTimestampUtc?: number | null;
  sleepTimestampUtc?: number | null;
}

export interface RawPipelineSnapshotInput {
  timestamp?: unknown;
  energyEstimate?: number | null;
  stressEstimate?: number | null;
  focusReadinessEstimate?: number | null;
}

export interface EnergyHistoryPoint {
  timestampMs: number;
  date: string;
  label: string;
  minuteOfDay: number;
  xRatio: number;
  energyPct: number;
  focusPct?: number | null;
  strainPct?: number | null;
  sampleCount: number;
  dayCount: number;
  source: string;
}

export interface DiurnalWindowMeta {
  startMinuteOfDay: number;
  endMinuteOfDay: number;
  startLabel: string;
  midLabel: string;
  endLabel: string;
  rolloverHour: number;
  daysWithTimedData: number;
}

export interface DiurnalCurveResult {
  points: EnergyHistoryPoint[];
  peakPoint: EnergyHistoryPoint | null;
  window: DiurnalWindowMeta | null;
  latestObservedEnergyPct: number | null;
  latestObservedStrainPct: number | null;
  rangeAvgEnergyPct: number | null;
  daysWithData: number;
}

interface InternalTimedSample {
  timestampMs: number;
  date: string;
  minuteOfDay: number;
  energyPct: number;
  strainPct: number | null;
  focusPct: number | null;
  source: string;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function getLocalClockMinutes(
  tsMs: number,
  timezone: string
): { hour: number; minute: number; clockMinutes: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(tsMs));

    const hourRaw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const minRaw = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    const hour = hourRaw === 24 ? 0 : Math.max(0, Math.min(23, hourRaw));
    const minute = Math.max(0, Math.min(59, minRaw));
    return { hour, minute, clockMinutes: hour * 60 + minute };
  } catch {
    const d = new Date(tsMs);
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();
    return { hour, minute, clockMinutes: hour * 60 + minute };
  }
}

/**
 * Maps local wall-clock time to continuous minutes relative to the waking day,
 * so post-midnight hours before `rolloverHour` (e.g., 2:00 AM with rollover 4)
 * cleanly follow 23:59 as 26:00 (1560) instead of wrapping to the left axis edge.
 */
export function toAwakeMinuteOfDay(
  tsMs: number,
  timezone: string,
  rolloverHour: number
): number {
  const { hour, clockMinutes } = getLocalClockMinutes(tsMs, timezone);
  return hour < rolloverHour ? clockMinutes + 1440 : clockMinutes;
}

export function formatMinuteOfDayLabel(minuteOfDay: number): string {
  const normalized = ((Math.round(minuteOfDay) % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Resolves a day's waking/sleep boundary in awake minutes when session timestamps
 * exist, ensuring post-midnight checkouts sit cleanly at the end of that active day.
 */
function safeSessionAwakeMinute(
  tsMs: number | null | undefined,
  dayDate: string,
  timezone: string,
  rolloverHour: number,
  allowLateCheckout = false
): number | null {
  if (typeof tsMs !== "number" || !Number.isFinite(tsMs)) return null;
  const activeDay = getActiveDate(timezone, rolloverHour, new Date(tsMs));
  if (activeDay === dayDate) {
    return toAwakeMinuteOfDay(tsMs, timezone, rolloverHour);
  }
  if (allowLateCheckout) {
    const nextDay = new Date(`${dayDate}T12:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const nextDayIso = nextDay.toISOString().slice(0, 10);
    const { hour, clockMinutes } = getLocalClockMinutes(tsMs, timezone);
    if (activeDay === nextDayIso && hour <= 8) {
      return clockMinutes + 1440;
    }
  }
  return null;
}

export function buildDiurnalEnergyCurve(params: {
  range: EnergyRangeOption;
  timezone: string;
  rolloverHour: number;
  endDate: string;
  dailyLogs: RawEnergyLogInput[];
  dailySessions: RawDailySessionInput[];
  pipelineSnapshots?: RawPipelineSnapshotInput[];
}): DiurnalCurveResult {
  const {
    range,
    timezone,
    rolloverHour,
    endDate,
    dailyLogs,
    dailySessions,
    pipelineSnapshots = [],
  } = params;

  const sessionByDate = new Map<string, RawDailySessionInput>();
  for (const s of dailySessions) {
    sessionByDate.set(s.date, s);
  }

  const samplesByDate = new Map<string, InternalTimedSample[]>();
  const allTimedSamples: InternalTimedSample[] = [];
  const daysSeenSet = new Set<string>();

  // 1. Authoritative direct user energy check-ins grouped by active day
  for (const log of dailyLogs) {
    const checkins = Array.isArray(log?.mental?.energyCheckins)
      ? log.mental.energyCheckins
      : [];
    const dayBucketMap = new Map<number, InternalTimedSample>();

    for (const ck of checkins) {
      const ts = Number(ck.timestampUtc);
      if (!Number.isFinite(ts) || typeof ck.energy !== "number") continue;
      const normEnergy = normalizeRatingSignal(ck.energy, 5);
      if (normEnergy.value === null) continue;
      const normStrain =
        typeof ck.strain === "number" ? normalizeRatingSignal(ck.strain, 5).value : null;

      const minuteOfDay = toAwakeMinuteOfDay(ts, timezone, rolloverHour);
      const bucket5m = Math.floor(ts / (5 * 60_000));
      dayBucketMap.set(bucket5m, {
        timestampMs: ts,
        date: log.date,
        minuteOfDay,
        energyPct: Math.round(normEnergy.value * 100),
        strainPct: normStrain !== null ? Math.round(normStrain * 100) : null,
        focusPct: null,
        source: ck.source || "checkin",
      });
    }

    if (dayBucketMap.size > 0) {
      const sortedDay = Array.from(dayBucketMap.values()).sort(
        (a, b) => a.timestampMs - b.timestampMs
      );
      samplesByDate.set(log.date, sortedDay);
      allTimedSamples.push(...sortedDay);
      daysSeenSet.add(log.date);
    }
  }

  // 2. Fallback to pipeline snapshots only if 0 direct timed check-ins exist
  if (allTimedSamples.length === 0 && pipelineSnapshots.length > 0) {
    const snapBuckets = new Map<number, InternalTimedSample>();
    for (const snap of pipelineSnapshots) {
      const ts = Number(snap.timestamp);
      if (!Number.isFinite(ts) || typeof snap.energyEstimate !== "number") continue;
      const dayDate = getActiveDate(timezone, rolloverHour, new Date(ts));
      const minuteOfDay = toAwakeMinuteOfDay(ts, timezone, rolloverHour);
      const bucket5m = Math.floor(ts / (5 * 60_000));
      snapBuckets.set(bucket5m, {
        timestampMs: ts,
        date: dayDate,
        minuteOfDay,
        energyPct: Math.round(clamp01(snap.energyEstimate) * 100),
        focusPct:
          typeof snap.focusReadinessEstimate === "number"
            ? Math.round(clamp01(snap.focusReadinessEstimate) * 100)
            : null,
        strainPct:
          typeof snap.stressEstimate === "number"
            ? Math.round(clamp01(snap.stressEstimate) * 100)
            : null,
        source: "pipeline_snapshot",
      });
    }

    for (const sample of Array.from(snapBuckets.values()).sort(
      (a, b) => a.timestampMs - b.timestampMs
    )) {
      const list = samplesByDate.get(sample.date) || [];
      list.push(sample);
      samplesByDate.set(sample.date, list);
      allTimedSamples.push(sample);
      daysSeenSet.add(sample.date);
    }
  }

  // 3. Final legacy fallback for untimed daily logs if neither timed check-ins nor snapshots exist
  if (allTimedSamples.length === 0) {
    for (const log of dailyLogs) {
      if (typeof log?.mental?.energy !== "number") continue;
      const scaleVersion = log.mental.scaleVersion === 5 ? 5 : 10;
      const norm = normalizeRatingSignal(log.mental.energy, scaleVersion);
      if (norm.value === null) continue;
      const ts = log.updatedAt
        ? new Date(log.updatedAt).getTime()
        : Date.parse(`${log.date}T12:00:00Z`);
      const normStrain =
        typeof log.mental.stress === "number"
          ? normalizeRatingSignal(log.mental.stress, scaleVersion).value
          : null;
      const minuteOfDay = toAwakeMinuteOfDay(ts, timezone, rolloverHour);
      const sample: InternalTimedSample = {
        timestampMs: ts,
        date: log.date,
        minuteOfDay,
        energyPct: Math.round(norm.value * 100),
        strainPct: normStrain !== null ? Math.round(normStrain * 100) : null,
        focusPct: null,
        source: "daily_log",
      };
      samplesByDate.set(log.date, [sample]);
      allTimedSamples.push(sample);
      daysSeenSet.add(log.date);
    }
  }

  if (allTimedSamples.length === 0) {
    return {
      points: [],
      peakPoint: null,
      window: null,
      latestObservedEnergyPct: null,
      latestObservedStrainPct: null,
      rangeAvgEnergyPct: null,
      daysWithData: 0,
    };
  }

  allTimedSamples.sort((a, b) => a.timestampMs - b.timestampMs);
  const latestRaw = allTimedSamples[allTimedSamples.length - 1];
  const latestObservedEnergyPct = latestRaw.energyPct;
  const latestObservedStrainPct = latestRaw.strainPct;
  const rangeAvgEnergyPct = Math.round(
    allTimedSamples.reduce((acc, s) => acc + s.energyPct, 0) / allTimedSamples.length
  );

  let points: EnergyHistoryPoint[] = [];
  let windowStartMin = 0;
  let windowEndMin = 0;

  if (range === "1d") {
    const todaySamples = (samplesByDate.get(endDate) || []).sort(
      (a, b) => a.minuteOfDay - b.minuteOfDay
    );
    const activeSamples =
      todaySamples.length > 0 ? todaySamples : allTimedSamples.slice();

    const sess = sessionByDate.get(endDate);
    const wakeMin = safeSessionAwakeMinute(sess?.wakeTimestampUtc, endDate, timezone, rolloverHour);
    const sleepMin = safeSessionAwakeMinute(
      sess?.sleepTimestampUtc,
      endDate,
      timezone,
      rolloverHour,
      true
    );

    const firstSampleMin = activeSamples[0].minuteOfDay;
    const lastSampleMin = activeSamples[activeSamples.length - 1].minuteOfDay;

    windowStartMin = firstSampleMin;
    if (wakeMin !== null && wakeMin < firstSampleMin && firstSampleMin - wakeMin <= 120) {
      windowStartMin = wakeMin;
    }
    windowEndMin =
      sleepMin !== null && sleepMin > lastSampleMin ? sleepMin : lastSampleMin;
    if (windowEndMin < windowStartMin) windowEndMin = windowStartMin;

    const span = windowEndMin - windowStartMin;
    points = activeSamples.map((s) => ({
      timestampMs: s.timestampMs,
      date: s.date,
      label: formatMinuteOfDayLabel(s.minuteOfDay),
      minuteOfDay: s.minuteOfDay,
      xRatio: span > 0 ? clamp01((s.minuteOfDay - windowStartMin) / span) : 0.5,
      energyPct: s.energyPct,
      focusPct: s.focusPct,
      strainPct: s.strainPct,
      sampleCount: 1,
      dayCount: 1,
      source: s.source,
    }));
  } else {
    // Multi-day diurnal aggregation (2d / 7d / 14d / 30d)
    const dayStartMins: number[] = [];
    const distinctDayEndMins: number[] = [];
    const allDayEndMins: number[] = [];

    for (const [dateStr, daySamples] of samplesByDate.entries()) {
      if (daySamples.length === 0) continue;
      const sorted = [...daySamples].sort((a, b) => a.minuteOfDay - b.minuteOfDay);
      const sess = sessionByDate.get(dateStr);
      const wakeMin = safeSessionAwakeMinute(
        sess?.wakeTimestampUtc,
        dateStr,
        timezone,
        rolloverHour
      );
      const sleepMin = safeSessionAwakeMinute(
        sess?.sleepTimestampUtc,
        dateStr,
        timezone,
        rolloverHour,
        true
      );

      const firstMin = sorted[0].minuteOfDay;
      const lastEnergyMin = sorted[sorted.length - 1].minuteOfDay;
      const dayStart =
        wakeMin !== null && wakeMin < firstMin && firstMin - wakeMin <= 120
          ? wakeMin
          : firstMin;
      const dayEnd =
        sleepMin !== null && sleepMin > lastEnergyMin ? sleepMin : lastEnergyMin;

      dayStartMins.push(dayStart);
      allDayEndMins.push(dayEnd);
      if (dayEnd - dayStart >= 15) {
        distinctDayEndMins.push(dayEnd);
      }
    }

    const medianStart = computeMedian(dayStartMins) ?? allTimedSamples[0].minuteOfDay;
    const medianEndRaw =
      (distinctDayEndMins.length > 0
        ? computeMedian(distinctDayEndMins)
        : computeMedian(allDayEndMins)) ?? medianStart;

    windowStartMin = medianStart;
    windowEndMin = Math.max(windowStartMin, medianEndRaw);
    const span = windowEndMin - windowStartMin;

    if (span < 30) {
      const avgEnergy = Math.round(
        allTimedSamples.reduce((a, b) => a + b.energyPct, 0) / allTimedSamples.length
      );
      const strainVals = allTimedSamples
        .map((s) => s.strainPct)
        .filter((v): v is number => typeof v === "number");
      const avgStrain =
        strainVals.length > 0
          ? Math.round(strainVals.reduce((a, b) => a + b, 0) / strainVals.length)
          : null;
      const avgMinute = Math.round(
        allTimedSamples.reduce((a, b) => a + b.minuteOfDay, 0) / allTimedSamples.length
      );
      points = [
        {
          timestampMs: latestRaw.timestampMs,
          date: endDate,
          label: formatMinuteOfDayLabel(avgMinute),
          minuteOfDay: avgMinute,
          xRatio: 0.5,
          energyPct: avgEnergy,
          strainPct: avgStrain,
          sampleCount: allTimedSamples.length,
          dayCount: daysSeenSet.size,
          source: "diurnal_aggregate",
        },
      ];
    } else {
      const avgPtsPerDay = allTimedSamples.length / Math.max(1, daysSeenSet.size);
      const bucketCount =
        avgPtsPerDay >= 7
          ? Math.min(18, Math.max(6, Math.round(span / 60)))
          : Math.min(11, Math.max(5, Math.round(span / 100)));
      const bucketSize = span / bucketCount;

      const bins: InternalTimedSample[][] = Array.from({ length: bucketCount }, () => []);
      for (const sample of allTimedSamples) {
        const clampedMin = Math.max(windowStartMin, Math.min(windowEndMin, sample.minuteOfDay));
        const rawIdx = Math.floor((clampedMin - windowStartMin) / bucketSize);
        const idx = Math.max(0, Math.min(bucketCount - 1, rawIdx));
        bins[idx].push({ ...sample, minuteOfDay: clampedMin });
      }

      for (const binSamples of bins) {
        if (binSamples.length === 0) continue;
        const avgMinute = Math.round(
          binSamples.reduce((acc, s) => acc + s.minuteOfDay, 0) / binSamples.length
        );
        const avgEnergy = Math.round(
          binSamples.reduce((acc, s) => acc + s.energyPct, 0) / binSamples.length
        );
        const strainVals = binSamples
          .map((s) => s.strainPct)
          .filter((v): v is number => typeof v === "number");
        const avgStrain =
          strainVals.length > 0
            ? Math.round(strainVals.reduce((acc, v) => acc + v, 0) / strainVals.length)
            : null;
        const distinctDaysInBin = new Set(binSamples.map((s) => s.date)).size;

        points.push({
          timestampMs: binSamples[binSamples.length - 1].timestampMs,
          date: endDate,
          label: formatMinuteOfDayLabel(avgMinute),
          minuteOfDay: avgMinute,
          xRatio: clamp01((avgMinute - windowStartMin) / span),
          energyPct: avgEnergy,
          strainPct: avgStrain,
          sampleCount: binSamples.length,
          dayCount: distinctDaysInBin,
          source: "diurnal_aggregate",
        });
      }

      points.sort((a, b) => a.minuteOfDay - b.minuteOfDay);
    }
  }

  let peakPoint: EnergyHistoryPoint | null = null;
  for (const pt of points) {
    if (!peakPoint || pt.energyPct > peakPoint.energyPct) {
      peakPoint = pt;
    }
  }

  const startLabel = formatMinuteOfDayLabel(windowStartMin);
  const midLabel = formatMinuteOfDayLabel(Math.round((windowStartMin + windowEndMin) / 2));
  const endLabel = formatMinuteOfDayLabel(windowEndMin);

  return {
    points,
    peakPoint,
    window: {
      startMinuteOfDay: windowStartMin,
      endMinuteOfDay: windowEndMin,
      startLabel,
      midLabel,
      endLabel,
      rolloverHour,
      daysWithTimedData: daysSeenSet.size,
    },
    latestObservedEnergyPct,
    latestObservedStrainPct,
    rangeAvgEnergyPct,
    daysWithData: daysSeenSet.size,
  };
}
