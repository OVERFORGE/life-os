import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { DailyLog } from "@/server/db/models/DailyLog";
import { DailySession } from "@/features/dailySession/models/DailySession";
import {
  getActiveDate,
  LifeOSApplication,
  TelemetryHistoryRepository,
} from "@life-os/execution-kernel";
import {
  buildDiurnalEnergyCurve,
  type EnergyHistoryPoint,
  type EnergyRangeOption,
} from "@/lib/telemetry/energyRhythmCurve";

export const dynamic = "force-dynamic";

export type { EnergyHistoryPoint };

const RANGE_DAYS: Record<EnergyRangeOption, number> = {
  "1d": 1,
  "2d": 2,
  "7d": 7,
  "14d": 14,
  "30d": 30,
};

function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export async function GET(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const url = new URL(req.url);
  const rawRange = (url.searchParams.get("range") || "1d").toLowerCase();
  const range: EnergyRangeOption =
    rawRange in RANGE_DAYS ? (rawRange as EnergyRangeOption) : "1d";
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

  const [historyResult, dailyLogs, dailySessions, worldDto] = await Promise.all([
    TelemetryHistoryRepository.getInstance().queryStateHistory(userId, {
      startDate,
      endDate,
      includeObservations: false,
      limit: Math.max(120, days * 16),
    }),
    DailyLog.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    })
      .sort({ date: 1 })
      .lean(),
    DailySession.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    })
      .select("date wakeTimestampUtc sleepTimestampUtc")
      .sort({ date: 1 })
      .lean(),
    LifeOSApplication.world.getWorld(userId).catch(() => null),
  ]);

  const curve = buildDiurnalEnergyCurve({
    range,
    timezone,
    rolloverHour: rollover,
    endDate,
    dailyLogs: dailyLogs as any[],
    dailySessions: dailySessions as any[],
    pipelineSnapshots: historyResult.items || [],
  });

  const liveClarity = (worldDto as any)?.cognitiveState?.mentalClarity?.estimate;
  const liveCap = (worldDto as any)?.capacity?.rawCapacity;
  const liveStrain = (worldDto as any)?.cognitiveState?.stress?.estimate;

  // Prefer direct observed latest energy so switching 1d/2d/7d/14d stays anchored to real check-ins
  const currentEnergyPct =
    curve.latestObservedEnergyPct !== null
      ? curve.latestObservedEnergyPct
      : typeof liveCap === "number"
        ? Math.round(Math.max(0, Math.min(1, liveCap)) * 100)
        : null;

  const clarityPct =
    typeof liveClarity === "number"
      ? Math.round(Math.max(0, Math.min(1, liveClarity)) * 100)
      : null;

  const strainPct =
    curve.latestObservedStrainPct !== null
      ? curve.latestObservedStrainPct
      : typeof liveStrain === "number"
        ? Math.round(Math.max(0, Math.min(1, liveStrain)) * 100)
        : null;

  const availabilityStatus =
    curve.points.length === 0
      ? "EMPTY_SOURCE"
      : curve.points.length === 1
        ? "PARTIAL"
        : "AVAILABLE";

  return NextResponse.json({
    range,
    availabilityStatus,
    points: curve.points,
    peakPoint: curve.peakPoint,
    window: curve.window,
    summary: {
      currentEnergyPct,
      rangeAvgEnergyPct: curve.rangeAvgEnergyPct,
      clarityPct,
      strainPct,
      peakWindowLabel: curve.peakPoint
        ? `${curve.peakPoint.label} (${curve.peakPoint.energyPct}%)`
        : null,
      totalObservedPoints: curve.points.length,
      daysWithData: curve.daysWithData,
    },
  });
}
