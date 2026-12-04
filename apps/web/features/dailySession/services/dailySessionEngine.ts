import crypto from "crypto";
import mongoose from "mongoose";
import { OutboxStorageService, OutboxEventDraft } from "@life-os/execution-kernel";
import { DailySession } from "@/features/dailySession/models/DailySession";

function toUserQueryId(userId: string) {
  return mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

export async function ensureDailySessionShell(
  userId: string,
  date: string,
  dailySessionModel: any = DailySession
): Promise<any> {
  const userObjId = toUserQueryId(userId);
  let doc = await dailySessionModel.findOne({ userId: userObjId, date });
  if (!doc) {
    try {
      doc = await dailySessionModel.create({
        userId: userObjId,
        date,
        isComplete: false,
        autoClosed: false,
        version: 0,
        mutationEpoch: 0,
        recentMutationReceipts: [],
      });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      doc = await dailySessionModel.findOne({ userId: userObjId, date });
    }
  }
  return doc;
}

export async function upsertDailySessionWithOutbox(params: {
  userId: string;
  date: string;
  eventType: string;
  source: string;
  clientMutationId: string;
  domainUpdates: Record<string, any>;
  eventPayload: Record<string, any>;
  occurredAt?: Date;
  dailySessionModel?: any;
  outboxService?: OutboxStorageService;
}) {
  const dailySessionModel = params.dailySessionModel || DailySession;
  const outboxService = params.outboxService || OutboxStorageService.getInstance();
  const sessionDoc = await ensureDailySessionShell(params.userId, params.date, dailySessionModel);
  const currentVersion = Number(sessionDoc.version ?? 0);
  const currentEpoch = Number(sessionDoc.mutationEpoch ?? 0);
  const nextVersion = currentVersion + 1;
  const aggregateId = String(sessionDoc._id);
  const diffHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(params.domainUpdates))
    .digest("hex");

  const eventDraft: OutboxEventDraft = {
    userId: String(params.userId),
    category: "DOMAIN_EVENT",
    type: params.eventType,
    aggregateId,
    aggregateType: "daily_session",
    aggregateVersion: nextVersion,
    source: params.source,
    payload: params.eventPayload,
    occurredAt: params.occurredAt || new Date(),
  };

  await outboxService.persistWithStandaloneFencing({
    userId: String(params.userId),
    aggregateModel: dailySessionModel,
    aggregateId,
    clientMutationId: params.clientMutationId,
    diffHash,
    expectedVersion: currentVersion,
    fencingEpoch: currentEpoch,
    domainUpdates: params.domainUpdates,
    eventDrafts: [eventDraft],
  });

  return dailySessionModel.findById(aggregateId).lean();
}

export async function autoClosePriorSessionsWithOutbox(
  userId: string,
  beforeDate: string,
  deps?: {
    dailySessionModel?: any;
    outboxService?: OutboxStorageService;
    occurredAt?: Date;
  }
) {
  const dailySessionModel = deps?.dailySessionModel || DailySession;
  const userObjId = toUserQueryId(userId);
  const openSessions = await dailySessionModel.find({
    userId: userObjId,
    date: { $lt: beforeDate },
    isComplete: false,
  });

  for (const doc of openSessions) {
    await upsertDailySessionWithOutbox({
      userId,
      date: doc.date,
      eventType: "domain.daily_session.auto_closed",
      source: "web.daily_session.wake",
      clientMutationId: `mut_autoclose_${userId}_${doc.date}`,
      domainUpdates: { isComplete: true, autoClosed: true },
      eventPayload: { userId, date: doc.date, autoClosed: true },
      occurredAt: deps?.occurredAt,
      dailySessionModel,
      outboxService: deps?.outboxService,
    });
  }
}
