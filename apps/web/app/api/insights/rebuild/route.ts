import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { DailyLog } from "@/server/db/models/DailyLog";
import { StateDailySnapshotModel } from "@/server/db/models/StateDailySnapshotModel";
import { StateHistoryModel } from "@/server/db/models/StateHistoryModel";
import { LifeEraModel } from "@/server/db/models/LifeEraModel";
import {
  normalizeRatingSignal,
  stateHistoryEngine,
  lifeEraEngine,
  DailyStateEvaluationInput,
  LifeState,
} from "@life-os/execution-kernel";

export async function POST() {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = String(session.user.id);
  await connectDB();

  const logs: any[] = await DailyLog.find({ userId }).sort({ date: 1 }).lean();
  if (!logs.length) {
    return Response.json({ ok: true, message: "No logs found", blocks: 0, eras: 0 });
  }

  const evaluations: DailyStateEvaluationInput[] = logs.map((log: any) => {
    const scaleVersion = log.mental?.scaleVersion === 10 ? 10 : 5;
    const energySig = normalizeRatingSignal(log.mental?.energy, scaleVersion, "DIRECT_USER", 0.9);
    const stressSig = normalizeRatingSignal(log.mental?.stress, scaleVersion, "DIRECT_USER", 0.9);
    const moodSig = normalizeRatingSignal(log.mental?.mood, scaleVersion, "DIRECT_USER", 0.9);
    const sleepHours = typeof log.sleep?.hours === "number" ? log.sleep.hours : null;
    const sleepScore = sleepHours !== null ? Math.max(0, Math.min(1, sleepHours / 8)) : null;

    const e = energySig.value;
    const s = stressSig.value;
    const m = moodSig.value;
    const presentCount = [e, s, m, sleepScore].filter((v) => v !== null).length;

    let candidateState: LifeState = "InsufficientData";
    let candidateScore = 0.5;
    const confidence = Math.min(1, presentCount / 4);

    if (presentCount >= 2) {
      if ((s ?? 0) >= 0.8 && (e ?? 1) <= 0.35) {
        candidateState = "Burnout";
        candidateScore = s ?? 0.85;
      } else if ((e ?? 0) >= 0.7 && (s ?? 0) < 0.65) {
        candidateState = "FocusedExecution";
        candidateScore = e ?? 0.75;
      } else if ((e ?? 1) < 0.4 && (m ?? 1) < 0.45) {
        candidateState = "Stagnant";
        candidateScore = 1 - (e ?? 0.35);
      } else if ((e ?? 0) >= 0.55 && (s ?? 1) <= 0.4) {
        candidateState = "Recovery";
        candidateScore = 0.68;
      } else {
        candidateState = "Stable";
        candidateScore = 0.62;
      }
    }

    return {
      date: log.date,
      candidateState,
      candidateScore,
      confidence,
      capacity: e,
      strain: s,
      sleepRecovery: sleepScore,
      executionVelocity: null,
      mood: m,
      reason: `Replayed from DailyLog (${log.date})`,
    };
  });

  const blocks = stateHistoryEngine.compressSequence(evaluations);
  const eras = lifeEraEngine.segment(blocks);

  await Promise.all([
    StateHistoryModel.deleteMany({ userId }),
    LifeEraModel.deleteMany({ userId }),
    StateDailySnapshotModel.deleteMany({ userId }),
  ]);

  if (evaluations.length > 0) {
    await StateDailySnapshotModel.insertMany(
      evaluations.map((ev) => ({
        userId,
        date: ev.date,
        lifeState: ev.candidateState,
        confidence: ev.confidence,
        capacityRaw: ev.capacity,
        strainRaw: ev.strain,
        sleepRecovery: ev.sleepRecovery,
      }))
    );
  }

  if (blocks.length > 0) {
    await StateHistoryModel.insertMany(
      blocks.map((b) => ({
        userId,
        state: b.state,
        startDate: b.startDate,
        endDate: b.endDate,
        durationDays: b.durationDays,
        confidence: b.confidence,
        avgCapacity: b.avgCapacity,
        avgStrain: b.avgStrain,
        avgSleepRecovery: b.avgSleepRecovery,
        avgExecutionVelocity: b.avgExecutionVelocity,
        avgMood: b.avgMood,
        pendingDays: 0,
        lastCommittedScore: b.confidence,
        reason: b.reason,
      }))
    );
  }

  if (eras.length > 0) {
    await LifeEraModel.insertMany(
      eras.map((era) => ({
        userId,
        ...era,
      }))
    );
  }

  return Response.json({
    ok: true,
    replayedDays: evaluations.length,
    blocks: blocks.length,
    eras: eras.length,
  });
}
