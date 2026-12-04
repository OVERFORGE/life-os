import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailyLog } from "@/server/db/models/DailyLog";
import { StateDailySnapshotModel } from "@/server/db/models/StateDailySnapshotModel";
import {
  getActiveDate,
  LifeOSApplication,
  normalizeRatingSignal,
  TelemetryHistoryRepository,
} from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

type RangeOption = "1d" | "2d" | "7d" | "14d" | "30d";

const RANGE_DAYS: Record<RangeOption, number> = {
  "1d": 1,
  "2d": 2,
  "7d": 7,
  "14d": 14,
  "30d": 30,
};

export interface EnergyHistoryPoint {
  timestampMs: number;
  date: string;
  label: string;
  energyPct: number;
  focusPct?: number | null;
  strainPct?: number | null;
  source: string;
}

function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function formatTimeLabel(ms: number, timezone: string, includeDay: boolean): string {
  try {
    if (includeDay) {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(ms));
    }
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

function formatDayLabel(dateStr: string): string {
  try {
    const d = new Date(`${dateStr}T12:00:00Z`);
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
    }).format(d);
  } catch {
    return dateStr;
  }
}

export async function GET(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const url = new URL(req.url);
  const rawRange = (url.searchParams.get("range") || "1d").toLowerCase();
  const range: RangeOption =
    rawRange in RANGE_DAYS ? (rawRange as RangeOption) : "1d";
  const days = RANGE_DAYS[range];

  await connectDB();

  const user: any = await User.findById(userId)
    .select("settings preferences")
    .lean();
  const timezone =
    url.searchParams.get("timezone") || user?.settings?.timezone || "UTC";
  const rollover = user?.preferences?.dayRolloverHour ?? 4;
  const nowMs = Date.now();
  const endDate = getActiveDate(timezone, rollover, new Date(nowMs));
  const startDate = shiftLocalDate(endDate, -(days - 1));

  const [historyResult, dailyLogs, snapshots, worldDto] = await Promise.all([
    TelemetryHistoryRepository.getInstance().queryStateHistory(userId, {
      startDate,
      endDate,
      includeObservations: false,
      limit: 120,
    }),
    DailyLog.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    })
      .sort({ date: 1 })
      .lean(),
    StateDailySnapshotModel.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    })
      .sort({ date: 1 })
      .lean(),
    LifeOSApplication.world.getWorld(userId).catch(() => null),
  ]);

  const isIntraday = range === "1d" || range === "2d";
  const points: EnergyHistoryPoint[] = [];

  if (isIntraday) {
    const includeDay = range === "2d";
    const bucketMap = new Map<number, EnergyHistoryPoint>();

    // 1. Add CognitiveStateHistory snapshots
    for (const item of historyResult.items || []) {
      const ts = Number(item.timestamp);
      if (!Number.isFinite(ts) || item.energyEstimate === null || item.energyEstimate === undefined) {
        continue;
      }
      const bucketKey = Math.floor(ts / (5 * 60_000));
      const itemDate = getActiveDate(timezone, rollover, new Date(ts));
      bucketMap.set(bucketKey, {
        timestampMs: ts,
        date: itemDate,
        label: formatTimeLabel(ts, timezone, includeDay),
        energyPct: Math.round(Math.max(0, Math.min(1, item.energyEstimate)) * 100),
        focusPct:
          typeof item.focusReadinessEstimate === "number"
            ? Math.round(Math.max(0, Math.min(1, item.focusReadinessEstimate)) * 100)
            : null,
        strainPct:
          typeof item.stressEstimate === "number"
            ? Math.round(Math.max(0, Math.min(1, item.stressEstimate)) * 100)
            : null,
        source: "pipeline_snapshot",
      });
    }

    // 2. Overlay direct intraday check-ins (authoritative direct user inputs)
    for (const log of dailyLogs as any[]) {
      const scaleVersion = log?.mental?.scaleVersion === 5 ? 5 : 10;
      const checkins: any[] = Array.isArray(log?.mental?.energyCheckins)
        ? log.mental.energyCheckins
        : [];
      for (const ck of checkins) {
        const ts = Number(ck.timestampUtc);
        if (!Number.isFinite(ts) || typeof ck.energy !== "number") continue;
        const normEnergy = normalizeRatingSignal(ck.energy, 5);
        if (normEnergy.value === null) continue;
        const normStrain =
          typeof ck.strain === "number" ? normalizeRatingSignal(ck.strain, 5).value : null;
        const bucketKey = Math.floor(ts / (5 * 60_000));
        bucketMap.set(bucketKey, {
          timestampMs: ts,
          date: log.date,
          label: formatTimeLabel(ts, timezone, includeDay),
          energyPct: Math.round(normEnergy.value * 100),
          strainPct: normStrain !== null ? Math.round(normStrain * 100) : null,
          source: ck.source || "checkin",
        });
      }

      // If a day has DailyLog mental.energy but 0 intraday checkins, add a day-level anchor
      if (checkins.length === 0 && typeof log?.mental?.energy === "number") {
        const norm = normalizeRatingSignal(log.mental.energy, scaleVersion);
        if (norm.value !== null) {
          const ts = log.updatedAt ? new Date(log.updatedAt).getTime() : Date.parse(`${log.date}T12:00:00Z`);
          const normStrain =
            typeof log?.mental?.stress === "number"
              ? normalizeRatingSignal(log.mental.stress, scaleVersion).value
              : null;
          const bucketKey = Math.floor(ts / (5 * 60_000));
          if (!bucketMap.has(bucketKey)) {
            bucketMap.set(bucketKey, {
              timestampMs: ts,
              date: log.date,
              label: formatTimeLabel(ts, timezone, includeDay),
              energyPct: Math.round(norm.value * 100),
              strainPct: normStrain !== null ? Math.round(normStrain * 100) : null,
              source: "daily_log",
            });
          }
        }
      }
    }

    // 3. Append live canonical Capacity "Now" anchor if present
    const liveCap = (worldDto as any)?.capacity?.rawCapacity;
    const liveFocus = (worldDto as any)?.cognitiveState?.focusReadiness?.estimate;
    const liveStrain = (worldDto as any)?.cognitiveState?.stress?.estimate;
    if (typeof liveCap === "number") {
      const nowBucket = Math.floor(nowMs / (5 * 60_000));
      if (!bucketMap.has(nowBucket) && bucketMap.size > 0) {
        bucketMap.set(nowBucket, {
          timestampMs: nowMs,
          date: endDate,
          label: "Now",
          energyPct: Math.round(Math.max(0, Math.min(1, liveCap)) * 100),
          focusPct:
            typeof liveFocus === "number"
              ? Math.round(Math.max(0, Math.min(1, liveFocus)) * 100)
              : null,
          strainPct:
            typeof liveStrain === "number"
              ? Math.round(Math.max(0, Math.min(1, liveStrain)) * 100)
              : null,
          source: "live_capacity",
        });
      }
    }

    points.push(...Array.from(bucketMap.values()).sort((a, b) => a.timestampMs - b.timestampMs));
  } else {
    // Multi-day view (7d / 14d / 30d)
    const snapshotByDate = new Map<string, any>();
    for (const snap of snapshots as any[]) {
      snapshotByDate.set(snap.date, snap);
    }
    const logByDate = new Map<string, any>();
    for (const log of dailyLogs as any[]) {
      logByDate.set(log.date, log);
    }

    const allDates = Array.from(
      new Set([...snapshotByDate.keys(), ...logByDate.keys()])
    ).sort();

    for (const dateStr of allDates) {
      const snap = snapshotByDate.get(dateStr);
      const log = logByDate.get(dateStr);

      let energyPct: number | null =
        typeof snap?.capacityScore === "number"
          ? Math.round(Math.max(0, Math.min(1, snap.capacityScore)) * 100)
          : null;

      if (energyPct === null && log) {
        const checkins: any[] = Array.isArray(log?.mental?.energyCheckins)
          ? log.mental.energyCheckins
          : [];
        if (checkins.length > 0) {
          const vals = checkins
            .map((c) => normalizeRatingSignal(c.energy, 5).value)
            .filter((v): v is number => v !== null);
          if (vals.length > 0) {
            energyPct = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100);
          }
        } else if (typeof log?.mental?.energy === "number") {
          const scale = log?.mental?.scaleVersion === 5 ? 5 : 10;
          const norm = normalizeRatingSignal(log.mental.energy, scale).value;
          if (norm !== null) energyPct = Math.round(norm * 100);
        }
      }

      if (energyPct === null) continue;

      const strainPct =
        typeof snap?.strainScore === "number"
          ? Math.round(Math.max(0, Math.min(1, snap.strainScore)) * 100)
          : typeof log?.mental?.stress === "number"
            ? Math.round(
                (normalizeRatingSignal(
                  log.mental.stress,
                  log?.mental?.scaleVersion === 5 ? 5 : 10
                ).value ?? 0) * 100
              )
            : null;

      points.push({
        timestampMs: Date.parse(`${dateStr}T12:00:00Z`),
        date: dateStr,
        label: dateStr === endDate ? "Today" : formatDayLabel(dateStr),
        energyPct,
        strainPct,
        source: snap ? "daily_snapshot" : "daily_log",
      });
    }
  }

  let peakPoint: EnergyHistoryPoint | null = null;
  for (const pt of points) {
    if (!peakPoint || pt.energyPct > peakPoint.energyPct) {
      peakPoint = pt;
    }
  }

  const liveClarity = (worldDto as any)?.cognitiveState?.mentalClarity?.estimate;
  const liveCap = (worldDto as any)?.capacity?.rawCapacity;
  const liveStrain = (worldDto as any)?.cognitiveState?.stress?.estimate;

  const currentEnergyPct =
    typeof liveCap === "number"
      ? Math.round(Math.max(0, Math.min(1, liveCap)) * 100)
      : points.length > 0
        ? points[points.length - 1].energyPct
        : null;

  const clarityPct =
    typeof liveClarity === "number"
      ? Math.round(Math.max(0, Math.min(1, liveClarity)) * 100)
      : null;

  const strainPct =
    typeof liveStrain === "number"
      ? Math.round(Math.max(0, Math.min(1, liveStrain)) * 100)
      : points.length > 0
        ? (points[points.length - 1].strainPct ?? null)
        : null;

  const availabilityStatus =
    points.length === 0
      ? "EMPTY_SOURCE"
      : points.length === 1
        ? "PARTIAL"
        : "AVAILABLE";

  return NextResponse.json({
    range,
    availabilityStatus,
    points,
    peakPoint,
    summary: {
      currentEnergyPct,
      clarityPct,
      strainPct,
      peakWindowLabel: peakPoint ? `${peakPoint.label} (${peakPoint.energyPct}%)` : null,
      totalObservedPoints: points.length,
      daysWithData: new Set(points.map((p) => p.date)).size,
    },
  });
}
