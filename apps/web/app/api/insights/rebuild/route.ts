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
      skipStateHistoryCommit: presentCount < 2,
      capacityScore: e,
      strainScore: s,
      sleepRecoveryScore: sleepScore,
      executionVelocity: null,
      moodScore: m,
      reason: `Replayed from DailyLog (${log.date})`,
    };
  });

  const blocks = stateHistoryEngine.compressSequence(evaluations);
  const eras = lifeEraEngine.segment(blocks);

  const snapshotDocs = evaluations.map((ev) => ({
    userId,
    date: ev.date,
    candidateState: ev.candidateState,
    committedState: ev.candidateState,
    candidateScore: ev.candidateScore,
    confidence: ev.confidence,
    skipStateHistoryCommit: Boolean(ev.skipStateHistoryCommit),
    capacityScore: ev.capacityScore ?? null,
    strainScore: ev.strainScore ?? null,
    sleepRecoveryScore: ev.sleepRecoveryScore ?? null,
    moodScore: ev.moodScore ?? null,
    executionVelocity: ev.executionVelocity ?? null,
    evidence: ev.reason ? [ev.reason] : [],
  }));

  const historyDocs = blocks.map((b) => ({
    userId,
    state: b.state,
    startDate: b.startDate,
    endDate: b.endDate,
    durationDays: b.durationDays,
    contextMode: b.contextMode ?? null,
    confidence: b.confidence,
    avgCapacity: b.avgCapacity,
    avgStrain: b.avgStrain,
    avgSleepRecovery: b.avgSleepRecovery,
    avgExecutionVelocity: b.avgExecutionVelocity,
    avgMood: b.avgMood,
    pendingCandidateState: b.pendingCandidateState ?? null,
    pendingDays: b.pendingDays ?? 0,
    lastCommittedScore: b.lastCommittedScore ?? b.confidence,
    reason: b.reason,
  }));

  const eraDocs = eras.map((era) => ({
    userId,
    eraId: era.eraId,
    fromDate: era.fromDate,
    toDate: era.toDate,
    dominantState: era.dominantState,
    direction: era.direction,
    volatility: era.volatility,
    stability: era.stability,
    confidence: era.confidence,
    title: era.narrative.title,
    subtitle: era.narrative.subtitle,
    theme: era.narrative.theme,
    story: era.narrative.story,
    risks: era.narrative.risks,
    opportunities: era.narrative.opportunities,
    summaryVector: era.summaryVector,
  }));

  // Validate all replacement documents in memory BEFORE touching existing history
  try {
    await Promise.all([
      ...snapshotDocs.map((d) => new StateDailySnapshotModel(d).validate()),
      ...historyDocs.map((d) => new StateHistoryModel(d).validate()),
      ...eraDocs.map((d) => new LifeEraModel(d).validate()),
    ]);
  } catch (err: any) {
    return Response.json(
      { ok: false, error: err?.message || "Rebuild validation failed; existing history preserved" },
      { status: 400 }
    );
  }

  // Idempotent upserts first, then prune stale records only after upserts succeed
  if (snapshotDocs.length > 0) {
    await StateDailySnapshotModel.bulkWrite(
      snapshotDocs.map((doc) => ({
        updateOne: {
          filter: { userId, date: doc.date },
          update: { $set: doc },
          upsert: true,
        },
      }))
    );
  }
  if (historyDocs.length > 0) {
    await StateHistoryModel.bulkWrite(
      historyDocs.map((doc) => ({
        updateOne: {
          filter: { userId, startDate: doc.startDate },
          update: { $set: doc },
          upsert: true,
        },
      }))
    );
  }
  if (eraDocs.length > 0) {
    await LifeEraModel.bulkWrite(
      eraDocs.map((doc) => ({
        updateOne: {
          filter: { userId, eraId: doc.eraId },
          update: { $set: doc },
          upsert: true,
        },
      }))
    );
  }

  await Promise.all([
    StateDailySnapshotModel.deleteMany({
      userId,
      date: { $nin: snapshotDocs.map((d) => d.date) },
    }),
    StateHistoryModel.deleteMany({
      userId,
      startDate: { $nin: historyDocs.map((d) => d.startDate) },
    }),
    LifeEraModel.deleteMany({
      userId,
      eraId: { $nin: eraDocs.map((d) => d.eraId) },
    }),
  ]);

  return Response.json({
    ok: true,
    replayedDays: evaluations.length,
    blocks: blocks.length,
    eras: eras.length,
  });
}
