import mongoose from "mongoose";
import { ExecutionTraceRecordModel } from "../../server/db/models/ExecutionTraceRecordModel";
import { OutboxEventModel } from "../../server/db/models/OutboxEventModel";
import { ConsumerProcessingLedgerModel } from "../../server/db/models/ConsumerProcessingLedgerModel";
import { MutationReceiptModel } from "../../server/db/models/MutationReceiptModel";

export interface RealHealthMetrics {
  status: "HEALTHY" | "DEGRADED" | "UNAVAILABLE";
  windowHours: number;
  dbConnected: boolean;
  traces: {
    total: number;
    failed: number;
    awaitingConfirmation: number;
    errorRatePercent: number | null;
    avgDurationMs: number | null;
  };
  outbox: {
    pending: number;
    processing: number;
    failed: number;
    deadLetter: number;
  };
  consumers: {
    failedRetryable: number;
    failedTerminal: number;
  };
  receiptsTotal: number;
  computedAt: string;
}

/**
 * Computes real, non-fabricated system health metrics directly from durable
 * persistence collections (ExecutionTraceRecord, OutboxEvent, ConsumerProcessingLedger,
 * MutationReceipt). Never returns hardcoded 100/100 scores when data is missing.
 */
export async function computeRealSystemHealth(windowHours = 24): Promise<RealHealthMetrics> {
  const dbConnected = Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  if (!dbConnected) {
    return {
      status: "UNAVAILABLE",
      windowHours,
      dbConnected: false,
      traces: { total: 0, failed: 0, awaitingConfirmation: 0, errorRatePercent: null, avgDurationMs: null },
      outbox: { pending: 0, processing: 0, failed: 0, deadLetter: 0 },
      consumers: { failedRetryable: 0, failedTerminal: 0 },
      receiptsTotal: 0,
      computedAt: new Date().toISOString(),
    };
  }

  const since = new Date(Date.now() - windowHours * 3600_000);
  const [
    totalTraces,
    failedTraces,
    awaitingTraces,
    avgDurAgg,
    pendingOutbox,
    processingOutbox,
    failedOutbox,
    deadLetterOutbox,
    consumerRetryable,
    consumerTerminal,
    receiptsTotal,
  ] = await Promise.all([
    ExecutionTraceRecordModel.countDocuments({ startedAt: { $gte: since } }),
    ExecutionTraceRecordModel.countDocuments({ startedAt: { $gte: since }, status: "FAILED" }),
    ExecutionTraceRecordModel.countDocuments({ startedAt: { $gte: since }, status: "AWAITING_CONFIRMATION" }),
    ExecutionTraceRecordModel.aggregate([
      { $match: { startedAt: { $gte: since }, durationMs: { $gte: 0 } } },
      { $group: { _id: null, avgDurationMs: { $avg: "$durationMs" } } },
    ]),
    OutboxEventModel.countDocuments({ deliveryStatus: { $in: ["PENDING", "PENDING_COMMIT"] } }),
    OutboxEventModel.countDocuments({ deliveryStatus: "PROCESSING" }),
    OutboxEventModel.countDocuments({ deliveryStatus: "FAILED" }),
    OutboxEventModel.countDocuments({ deliveryStatus: "DEAD_LETTER" }),
    ConsumerProcessingLedgerModel.countDocuments({ status: "FAILED_RETRYABLE" }),
    ConsumerProcessingLedgerModel.countDocuments({ status: "FAILED_TERMINAL" }),
    MutationReceiptModel.countDocuments({ appliedAt: { $gte: since } }),
  ]);

  const errorRatePercent =
    totalTraces > 0 ? Number(((failedTraces / totalTraces) * 100).toFixed(2)) : null;
  const avgDurationMs =
    avgDurAgg?.[0]?.avgDurationMs !== undefined
      ? Math.round(avgDurAgg[0].avgDurationMs)
      : null;

  const isDegraded =
    deadLetterOutbox > 0 ||
    consumerTerminal > 0 ||
    (errorRatePercent !== null && errorRatePercent >= 10);

  return {
    status: isDegraded ? "DEGRADED" : "HEALTHY",
    windowHours,
    dbConnected: true,
    traces: {
      total: totalTraces,
      failed: failedTraces,
      awaitingConfirmation: awaitingTraces,
      errorRatePercent,
      avgDurationMs,
    },
    outbox: {
      pending: pendingOutbox,
      processing: processingOutbox,
      failed: failedOutbox,
      deadLetter: deadLetterOutbox,
    },
    consumers: {
      failedRetryable: consumerRetryable,
      failedTerminal: consumerTerminal,
    },
    receiptsTotal,
    computedAt: new Date().toISOString(),
  };
}
