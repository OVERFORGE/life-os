import { SSEConnectionManager } from "@/server/services/SSEConnectionManager";
import { sendDataPushToUser } from "@/server/services/fcmPushService";

export interface CheckinResolvedPayload {
  promptId: string;
  kind: string;
  date: string;
  slotIndex?: number;
  resolvedBy?: string;
}

export function broadcastCheckinResolved(
  userId: string,
  payload: CheckinResolvedPayload
): void {
  try {
    const now = Date.now();
    SSEConnectionManager.getInstance().broadcastToUser(userId, {
      deliverySeq: now,
      seqConn: 0,
      eventId: `chk_res_${payload.promptId}_${now}`,
      eventType: "domain.daily_log.updated",
      aggregateId: payload.promptId,
      aggregateType: "dailysession",
      invalidationTags: ["surface", "dashboard", "telemetry"],
      occurredAt: now,
    });
  } catch {
    // Non-blocking SSE broadcast
  }

  void sendDataPushToUser(userId, {
    type: "CHECKIN_RESOLVED",
    promptId: payload.promptId,
    kind: payload.kind,
    date: payload.date,
    slotIndex: payload.slotIndex !== undefined ? String(payload.slotIndex) : "",
    resolvedBy: payload.resolvedBy || "other_device",
    timestamp: String(Date.now()),
  });
}

export function broadcastCheckinScheduleUpdated(userId: string): void {
  try {
    const now = Date.now();
    SSEConnectionManager.getInstance().broadcastToUser(userId, {
      deliverySeq: now,
      seqConn: 0,
      eventId: `chk_sched_${now}`,
      eventType: "domain.daily_session.woke",
      aggregateId: `schedule_${userId}`,
      aggregateType: "dailysession",
      invalidationTags: ["surface", "dashboard"],
      occurredAt: now,
    });
  } catch {
    // Non-blocking SSE broadcast
  }

  void sendDataPushToUser(userId, {
    type: "CHECKIN_SCHEDULE_SYNC",
    timestamp: String(Date.now()),
  });
}
