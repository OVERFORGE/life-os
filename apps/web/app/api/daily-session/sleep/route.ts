import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { getTodayDateString } from "@/utils/date";
import { DailySession } from "@/features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "@/server/db/models/DailyCheckinScheduleModel";
import { DailyLog } from "@/server/db/models/DailyLog";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";
import { upsertDailySessionWithOutbox } from "@/features/dailySession/services/dailySessionEngine";
import { broadcastCheckinResolved } from "@/server/services/checkinSyncService";

export async function POST(req: Request) {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  const body: any = await req.json().catch(() => ({}));

  const sleepTimestampUtc =
    typeof body?.sleepTimestampUtc === "number" && Number.isFinite(body.sleepTimestampUtc)
      ? body.sleepTimestampUtc
      : Date.now();

  const eodMood =
    typeof body?.eodMood === "number" && body.eodMood >= 1 && body.eodMood <= 5
      ? Math.round(body.eodMood)
      : undefined;
  const eodStrain =
    typeof body?.eodStrain === "number" && body.eodStrain >= 1 && body.eodStrain <= 5
      ? Math.round(body.eodStrain)
      : undefined;
  const eodEnergy =
    typeof body?.eodEnergy === "number" && body.eodEnergy >= 1 && body.eodEnergy <= 5
      ? Math.round(body.eodEnergy)
      : undefined;

  await connectDB();

  const openSession: any = await DailySession.findOne({ userId, isComplete: false })
    .sort({ date: -1 })
    .lean();

  const date =
    openSession?.date || (typeof body?.date === "string" ? body.date : getTodayDateString());

  if (!openSession && body?.fromPrompt) {
    const alreadyClosed: any = await DailySession.findOne({ userId, date, isComplete: true }).lean();
    if (alreadyClosed) {
      return NextResponse.json({
        ok: true,
        alreadyResolved: true,
        date,
        sleepTimestampUtc: alreadyClosed.sleepTimestampUtc,
        isComplete: true,
      });
    }
  }

  const clientMutationId =
    typeof body?.clientMutationId === "string" && body.clientMutationId.trim()
      ? body.clientMutationId.trim()
      : `mut_sleep_${userId}_${date}_${Math.floor(sleepTimestampUtc / 60_000)}`;

  await upsertDailySessionWithOutbox({
    userId,
    date,
    eventType: "domain.daily_session.slept",
    source: "web.daily_session.sleep",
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

  // Cancel any remaining open slots in today's schedule
  const scheduleDoc: any = await DailyCheckinScheduleModel.findOne({ userId, date });
  if (scheduleDoc) {
    let changed = false;
    for (const slot of scheduleDoc.slots) {
      if (slot.status === "PENDING" || slot.status === "SNOOZED") {
        slot.status = "CANCELLED_BY_RESCHEDULE";
        changed = true;
      }
    }
    if (changed) {
      await scheduleDoc.save();
    }
  }

  // Persist EOD Energy, Mood & Strain to DailyLog if provided
  if (eodEnergy !== undefined || eodMood !== undefined || eodStrain !== undefined) {
    const dotUpdates: Record<string, any> = {
      "mental.scaleVersion": 5,
    };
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
        source: "web.daily_session.sleep",
      },
    });
  }

  broadcastCheckinResolved(userId, {
    promptId: `eod_${date}`,
    kind: "EOD_REFLECTION",
    date,
    resolvedBy: req.headers.get("x-client-surface") || "web",
  });

  return NextResponse.json({
    success: true,
    date,
    sleepTimestampUtc,
    isComplete: true,
    ...(eodEnergy !== undefined ? { eodEnergy } : {}),
  });
}
