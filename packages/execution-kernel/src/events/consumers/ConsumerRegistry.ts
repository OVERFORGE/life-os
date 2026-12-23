/**
 * ConsumerRegistry.ts
 * 
 * Implements Consumer Registration, Partial Acknowledgment Tracking, and Isolation.
 * Resolves WP2 / Loop 4 requirements:
 * - Consumer registry with category and event type matching
 * - Sibling consumer isolation: failure in one consumer does not rollback or re-execute succeeded siblings
 * - Durable ConsumerProcessingLedger tracking to prevent duplicate downstream execution
 * - Outbox dispatcher integration hook
 */

import mongoose from "mongoose";
import {
  ICanonicalEventEnvelope,
  CanonicalEventCategory,
  ConsumerExecutionStatus,
} from "../contracts/CanonicalEventContracts";
import {
  ConsumerProcessingLedgerModel,
  IConsumerProcessingLedgerDoc,
} from "../../server/db/models/ConsumerProcessingLedgerModel";
import {
  createTraceContext,
  runWithTraceContext,
  withSpan,
  linkTraceOutboxEvent,
} from "../../orchestration/observability/TraceContext";
import { TracePersistenceService } from "../../orchestration/observability/TracePersistenceService";
import { generateId } from "../../shared/ids";

export interface ICanonicalConsumer {
  name: string;
  targetCategories: CanonicalEventCategory[];
  targetTypes: string[]; // Specific types or ["*"]
  process(
    envelope: ICanonicalEventEnvelope,
    leaseGeneration: number
  ): Promise<{
    status: ConsumerExecutionStatus;
    error?: string;
  }>;
}

export interface ConsumerRegistryDependencies {
  ledgerModel?: any;
}

export class ConsumerRegistry {
  private consumers: Map<string, ICanonicalConsumer> = new Map();
  private ledgerModel: any;

  constructor(deps?: ConsumerRegistryDependencies) {
    this.ledgerModel = deps?.ledgerModel || ConsumerProcessingLedgerModel;
  }

  /**
   * Register a consumer.
   */
  public register(consumer: ICanonicalConsumer): void {
    if (this.consumers.has(consumer.name)) {
      throw new Error(`Consumer with name '${consumer.name}' is already registered.`);
    }
    this.consumers.set(consumer.name, consumer);
  }

  /**
   * Unregister a consumer by name.
   */
  public unregister(name: string): void {
    this.consumers.delete(name);
  }

  /**
   * Clear all registered consumers.
   */
  public clear(): void {
    this.consumers.clear();
  }

  /**
   * Get all registered consumers matching the envelope's category and type.
   */
  public getMatchingConsumers(envelope: ICanonicalEventEnvelope): ICanonicalConsumer[] {
    const matches: ICanonicalConsumer[] = [];
    for (const consumer of this.consumers.values()) {
      const categoryMatch =
        consumer.targetCategories.length === 0 ||
        consumer.targetCategories.includes(envelope.category);

      const typeMatch =
        consumer.targetTypes.includes("*") ||
        consumer.targetTypes.includes(envelope.type);

      if (categoryMatch && typeMatch) {
        matches.push(consumer);
      }
    }
    return matches;
  }

  /**
   * Dispatch an event to all matching consumers with partial acknowledgment isolation.
   */
  public async dispatch(
    envelope: ICanonicalEventEnvelope,
    leaseGeneration: number
  ): Promise<{ success: boolean; error?: string; processedConsumers: string[]; skippedConsumers: string[] }> {
    const matchingConsumers = this.getMatchingConsumers(envelope);
    if (matchingConsumers.length === 0) {
      return { success: true, processedConsumers: [], skippedConsumers: [] };
    }

    let anyFailed = false;
    const errors: string[] = [];
    const processedConsumers: string[] = [];
    const skippedConsumers: string[] = [];

    for (const consumer of matchingConsumers) {
      const ledgerKey = `${envelope.userId}:${consumer.name}:${envelope.eventId}`;

      // Check durable processing ledger for prior completion (Partial Acknowledgment)
      const query = this.ledgerModel.findOne({ ledgerKey });
      const existingLedger = query && typeof query.lean === "function" ? await query.lean() : await query;
      if (
        existingLedger &&
        (existingLedger.status === "SUCCEEDED" || existingLedger.status === "SKIPPED_STALE")
      ) {
        // Consumer already successfully processed this event during a prior attempt
        skippedConsumers.push(consumer.name);
        continue;
      }

      const start = Date.now();
      const envMeta = (envelope as any).metadata || {};
      const parentTraceId =
        typeof envMeta.traceId === "string" && envMeta.traceId.trim()
          ? envMeta.traceId.trim()
          : undefined;
      const isIsolatedLedgerDb = Boolean(
        this.ledgerModel?.db &&
        mongoose.connection &&
        this.ledgerModel.db !== mongoose.connection
      );
      const isSimEnvelope =
        isIsolatedLedgerDb ||
        envMeta.environment === "simulation" ||
        String(envelope.source || "").startsWith("sim.");
      const consumerTraceCtx = createTraceContext({
        parentTraceId,
        requestId:
          typeof envMeta.requestId === "string" && envMeta.requestId.trim()
            ? envMeta.requestId.trim()
            : generateId("req"),
        executionId:
          typeof envMeta.executionId === "string" && envMeta.executionId.trim()
            ? envMeta.executionId.trim()
            : generateId("exec"),
        userId: String(envelope.userId || "unknown"),
        surface: isSimEnvelope ? "simulation" : "outbox_consumer",
        environment: isSimEnvelope
          ? "simulation"
          : (typeof envMeta.environment === "string" && envMeta.environment.trim()
              ? envMeta.environment.trim()
              : "production"),
      });

      try {
        const result = await runWithTraceContext(consumerTraceCtx, async () => {
          linkTraceOutboxEvent(envelope.eventId);
          return withSpan(
            {
              layer: "outbox",
              component: consumer.name,
              operation: envelope.type,
              inputs: {
                eventId: envelope.eventId,
                aggregateId: envelope.aggregateId,
                leaseGeneration,
                parentTraceId,
              },
            },
            async (span) => {
              const r = await consumer.process(envelope, leaseGeneration);
              span.setOutput({ status: r.status, error: r.error });
              if (r.status === "FAILED_RETRYABLE" || r.status === "FAILED_TERMINAL") {
                span.setErrorCode(r.status);
                consumerTraceCtx.errorCode = r.status;
              }
              return r;
            }
          );
        });
        const durationMs = Date.now() - start;

        await TracePersistenceService.getInstance()
          .persistTrace({
            ctx: consumerTraceCtx,
            status:
              result.status === "FAILED_RETRYABLE" || result.status === "FAILED_TERMINAL"
                ? "FAILED"
                : "COMPLETED",
            routingStrategy: "OUTBOX_CONSUMER",
            terminationReason: `${consumer.name}:${result.status}`,
          })
          .catch(() => { });

        await this.ledgerModel.findOneAndUpdate(
          { ledgerKey },
          {
            $set: {
              ledgerKey,
              userId: envelope.userId,
              consumerName: consumer.name,
              eventId: envelope.eventId,
              aggregateId: envelope.aggregateId,
              aggregateVersion: envelope.aggregateVersion,
              causalSequence: envelope.causalSequence,
              status: result.status,
              executionDurationMs: durationMs,
              leaseGeneration,
              errorDetails: result.error || null,
              traceId: consumerTraceCtx.traceId,
              parentTraceId: parentTraceId || null,
              processedAt: new Date(),
            },
          },
          { upsert: true, new: true }
        );

        if (result.status === "FAILED_RETRYABLE" || result.status === "FAILED_TERMINAL") {
          anyFailed = true;
          errors.push(`${consumer.name}: ${result.error || result.status}`);
        } else {
          processedConsumers.push(consumer.name);
        }
      } catch (err: any) {
        const durationMs = Date.now() - start;
        consumerTraceCtx.errorCode = err?.code || "CONSUMER_EXCEPTION";
        await TracePersistenceService.getInstance()
          .persistTrace({
            ctx: consumerTraceCtx,
            status: "FAILED",
            routingStrategy: "OUTBOX_CONSUMER",
            terminationReason: err?.message || "CONSUMER_EXCEPTION",
          })
          .catch(() => { });

        await this.ledgerModel.findOneAndUpdate(
          { ledgerKey },
          {
            $set: {
              ledgerKey,
              userId: envelope.userId,
              consumerName: consumer.name,
              eventId: envelope.eventId,
              aggregateId: envelope.aggregateId,
              aggregateVersion: envelope.aggregateVersion,
              causalSequence: envelope.causalSequence,
              status: "FAILED_RETRYABLE",
              executionDurationMs: durationMs,
              leaseGeneration,
              errorDetails: err?.message || "Unhandled exception in consumer",
              traceId: consumerTraceCtx.traceId,
              parentTraceId: parentTraceId || null,
              processedAt: new Date(),
            },
          },
          { upsert: true, new: true }
        );

        anyFailed = true;
        errors.push(`${consumer.name}: ${err?.message || "Consumer exception"}`);
      }
    }

    if (anyFailed) {
      return {
        success: false,
        error: errors.join(" | "),
        processedConsumers,
        skippedConsumers,
      };
    }

    return {
      success: true,
      processedConsumers,
      skippedConsumers,
    };
  }

  /**
   * Helper to create a consumer handler directly pluggable into DurableOutboxDispatcher.
   */
  public createDispatchHandler() {
    return async (envelope: any, leaseGeneration: number) => {
      const res = await this.dispatch(envelope, leaseGeneration);
      return {
        success: res.success,
        error: res.error,
      };
    };
  }
}
