/**
 * OutboxStorageService.ts
 * 
 * Implements the Durable Outbox Storage Service for Milestone B — Phase B2.
 * Supports:
 * - Mode A: Replica-Set Multi-Document ACID Transactions
 * - Mode B: Two-Phase Intent Fencing with Monotonic Mutation Epoch Fencing (DIMIP)
 * - Standalone DIMIP Recovery Sweeper (Evidence-Based Recovery Protocol resolving Correction A)
 */

import mongoose, { Model, ClientSession } from "mongoose";
import {
  formatCanonicalEventId,
  calculateCausalSequence,
  CanonicalEventCategory,
  AggregateType,
  ICanonicalEventEnvelope,
} from "../contracts/CanonicalEventContracts";
import {
  OutboxEventModel,
  IOutboxEventDoc,
  OutboxDeliveryStatus,
} from "../../server/db/models/OutboxEventModel";
import {
  MutationReceiptModel,
  IMutationReceiptDoc,
} from "../../server/db/models/MutationReceiptModel";
import { getActiveTraceContext, linkTraceOutboxEvent, recordTraceStep } from "../../orchestration/observability/TraceContext";

export class ConcurrencyConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConcurrencyConflictError";
  }
}

export class FencedOutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FencedOutError";
  }
}

export class AggregateNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AggregateNotFoundError";
  }
}

export interface OutboxEventDraft {
  userId: string;
  category: CanonicalEventCategory;
  type: string;
  aggregateId: string;
  aggregateType: AggregateType;
  aggregateVersion: number;
  eventOrdinal?: number;
  correlationId?: string;
  causalityRef?: string;
  source: string;
  payload: any;
  metadata?: Record<string, any>;
  occurredAt?: Date;
}

export interface ModeACommitParams {
  userId: string;
  aggregateModel: Model<any>;
  aggregateId: string;
  clientMutationId: string;
  diffHash: string;
  expectedVersion: number;
  domainMutation: (session: ClientSession) => Promise<{ updatedDoc: any; newVersion: number }>;
  eventDrafts: OutboxEventDraft[];
}

export interface ModeBCommitParams {
  userId: string;
  aggregateModel: Model<any>;
  aggregateId: string;
  clientMutationId: string;
  diffHash: string;
  expectedVersion: number;
  fencingEpoch: number;
  domainUpdates: Record<string, any>;
  eventDrafts: OutboxEventDraft[];
  isCreation?: boolean;
  isDeletion?: boolean;
}

export interface StandaloneSweeperOptions {
  gracePeriodMs?: number;
  batchSize?: number;
  aggregateModelResolver?: (aggregateType: string) => Model<any> | null;
}

export interface ReconciliationDetail {
  eventId: string;
  clientMutationId?: string;
  outcome: "PROMOTED" | "ABORTED" | "QUARANTINED" | "SKIPPED";
  reason?: string;
}

export interface SweeperReconciliationResult {
  scannedCount: number;
  promotedCount: number;
  abortedCount: number;
  quarantinedCount: number;
  details: ReconciliationDetail[];
}

export type OutboxPostCommitHook = (events: IOutboxEventDoc[]) => Promise<void> | void;

export interface OutboxStorageServiceDependencies {
  outboxModel?: any;
  receiptModel?: any;
  userGraphRevisionModel?: any;
  postCommitHook?: OutboxPostCommitHook;
}

export class OutboxStorageService {
  private static instance: OutboxStorageService;
  private outboxModel: any;
  private receiptModel: any;
  private userGraphRevisionModel?: any;
  private postCommitHook?: OutboxPostCommitHook;

  constructor(dependencies?: OutboxStorageServiceDependencies) {
    this.outboxModel = dependencies?.outboxModel || OutboxEventModel;
    this.receiptModel = dependencies?.receiptModel || MutationReceiptModel;
    this.userGraphRevisionModel = dependencies?.userGraphRevisionModel;
    this.postCommitHook = dependencies?.postCommitHook;
  }

  public static getInstance(dependencies?: OutboxStorageServiceDependencies): OutboxStorageService {
    if (!OutboxStorageService.instance || dependencies) {
      OutboxStorageService.instance = new OutboxStorageService(dependencies);
    }
    return OutboxStorageService.instance;
  }

  public setDependencies(dependencies: OutboxStorageServiceDependencies): void {
    if (dependencies.outboxModel) this.outboxModel = dependencies.outboxModel;
    if (dependencies.receiptModel) this.receiptModel = dependencies.receiptModel;
    if (dependencies.userGraphRevisionModel) {
      this.userGraphRevisionModel = dependencies.userGraphRevisionModel;
    }
    if (dependencies.postCommitHook !== undefined) this.postCommitHook = dependencies.postCommitHook;
  }

  public setPostCommitHook(hook?: OutboxPostCommitHook): void {
    this.postCommitHook = hook;
  }

  /**
   * Determine whether the current MongoDB connection supports multi-document transactions.
   */
  public async supportsTransactions(): Promise<boolean> {
    try {
      const conn = this.outboxModel?.db || mongoose.connection;
      const client = conn.getClient() as any;
      if (!client) return false;
      const topology = client.topology;
      if (!topology) return false;
      const desc = topology.description;
      return desc?.type === "ReplicaSetWithPrimary" || desc?.type === "Sharded" || desc?.type === "LoadBalanced";
    } catch {
      return false;
    }
  }

  /**
   * Mode A: Atomic Multi-Document Transaction commit.
   * Atomically mutates aggregate, writes durable receipt, and saves pending outbox events.
   */
  public async persistWithTransaction(
    params: ModeACommitParams
  ): Promise<{ success: boolean; events: IOutboxEventDoc[]; updatedDoc: any; receipt: IMutationReceiptDoc; isIdempotentReplay?: boolean }> {
    // Step 0: Check for Idempotent Replay via Durable Mutation Receipt
    if (params.clientMutationId) {
      const receiptId = `${params.userId}:${params.aggregateId}:${params.clientMutationId}`;
      const existingReceipt = await this.receiptModel.findOne({ receiptId });
      if (existingReceipt) {
        return {
          success: true,
          events: [],
          updatedDoc: null,
          receipt: existingReceipt,
          isIdempotentReplay: true,
        };
      }
    }

    const conn = this.outboxModel?.db || mongoose.connection;
    const session = await conn.startSession();
    let resultEvents: IOutboxEventDoc[] = [];
    let updatedDoc: any = null;
    let receiptDoc: IMutationReceiptDoc | null = null;

    try {
      await session.withTransaction(async () => {
        // 1. Execute domain mutation
        const mutationRes = await params.domainMutation(session);
        updatedDoc = mutationRes.updatedDoc;
        const newVersion = mutationRes.newVersion;

        // 2. Persist durable mutation receipt
        const receiptId = `${params.userId}:${params.aggregateId}:${params.clientMutationId}`;
        const receipts = await this.receiptModel.create(
          [
            {
              receiptId,
              userId: params.userId,
              aggregateId: params.aggregateId,
              clientMutationId: params.clientMutationId,
              version: newVersion,
              fencingEpoch: 0,
              diffHash: params.diffHash,
              status: "COMMITTED",
              appliedAt: new Date(),
              retentionExpiresAt: new Date(Date.now() + 7 * 86400000), // 7-day retention
            },
          ],
          { session }
        );
        receiptDoc = receipts[0];

        // 3. Persist outbox events in PENDING status
        const eventDocsToCreate = params.eventDrafts.map((draft, idx) => {
          const ordinal = draft.eventOrdinal ?? idx + 1;
          const occurredAt = draft.occurredAt || new Date();
          const discriminator = draft.type.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
          const eventId = formatCanonicalEventId(
            draft.aggregateType,
            draft.aggregateId,
            newVersion,
            ordinal,
            discriminator
          );
          const causalSequence = calculateCausalSequence(newVersion, ordinal);

          return {
            eventId,
            userId: draft.userId,
            category: draft.category,
            type: draft.type,
            aggregateId: draft.aggregateId,
            aggregateType: draft.aggregateType,
            aggregateVersion: newVersion,
            eventOrdinal: ordinal,
            causalSequence,
            occurredAt,
            recordedAt: new Date(),
            correlationId: draft.correlationId || `corr_${draft.aggregateId}_${Date.now()}`,
            causalityRef: draft.causalityRef || null,
            source: draft.source,
            payload: draft.payload,
            metadata: {
              ...(draft.metadata || {}),
              ...(getActiveTraceContext()
                ? {
                  traceId: getActiveTraceContext()!.traceId,
                  parentTraceId: getActiveTraceContext()!.parentTraceId,
                  requestId: getActiveTraceContext()!.requestId,
                  executionId: getActiveTraceContext()!.executionId,
                }
                : {}),
            },
            deliveryStatus: "PENDING" as OutboxDeliveryStatus,
            leaseGeneration: 0,
            attempts: 0,
            maxAttempts: 5,
            nextAttemptAt: new Date(),
            mutationIntent: {
              clientMutationId: params.clientMutationId,
              expectedVersion: params.expectedVersion,
              fencingEpoch: 0,
              diffHash: params.diffHash,
            },
          };
        });

        resultEvents = await this.outboxModel.create(eventDocsToCreate, { session });

        // Invariant 6.1: Monotonically increment UserGraphRevisionModel on task/goal mutations
        const isGraphMutation = params.eventDrafts.some(
          (d) => ["task", "goal"].includes(String(d.aggregateType).toLowerCase())
        );
        const revReady =
          (this.userGraphRevisionModel?.db?.readyState ??
            this.outboxModel?.db?.readyState ??
            mongoose.connection?.readyState) === 1;
        if (isGraphMutation && revReady) {
          try {
            const revModel =
              this.userGraphRevisionModel ||
              (await import("../../server/db/models/UserGraphRevisionModel"))
                .UserGraphRevisionModel;
            await revModel.updateOne(
              { userId: params.userId },
              { $inc: { graphRevision: 1 }, $set: { lastUpdatedAt: new Date() } },
              { upsert: true, session }
            );
          } catch {
            // Safe fallback
          }
        }
      });

      for (const ev of resultEvents) {
        linkTraceOutboxEvent(ev.eventId);
      }
      if (resultEvents.length > 0) {
        recordTraceStep({
          layer: "outbox",
          component: "OutboxStorageService",
          operation: "persistWithTransaction",
          status: "COMPLETED",
          startedAtMs: Date.now(),
          durationMs: 0,
          outputs: {
            mode: "transaction",
            eventIds: resultEvents.map((e) => e.eventId),
            aggregateId: params.aggregateId,
          },
        });
      }

      return {
        success: true,
        events: resultEvents,
        updatedDoc,
        receipt: receiptDoc!,
      };
    } finally {
      await session.endSession();
      if (this.postCommitHook && resultEvents.length > 0) {
        try {
          Promise.resolve(this.postCommitHook(resultEvents)).catch((err) => {
            console.warn("[OutboxStorageService] Post-commit hook async error:", err);
          });
        } catch (err) {
          console.warn("[OutboxStorageService] Post-commit hook execution error:", err);
        }
      }
    }
  }

  /**
   * Mode B: Two-Phase Intent Fencing with Monotonic Mutation Epoch Fencing (DIMIP).
   * Safe for Standalone MongoDB without multi-document transactions.
   */
  public async persistWithStandaloneFencing(
    params: ModeBCommitParams
  ): Promise<{ success: boolean; events: IOutboxEventDoc[]; receipt: IMutationReceiptDoc; isIdempotentReplay?: boolean }> {
    // Step 0: Check for Idempotent Replay via Durable Mutation Receipt
    if (params.clientMutationId) {
      const effectiveUserId = params.userId || params.eventDrafts?.[0]?.userId || "";
      const receiptQuery = effectiveUserId
        ? { receiptId: `${effectiveUserId}:${params.aggregateId}:${params.clientMutationId}` }
        : { aggregateId: params.aggregateId, clientMutationId: params.clientMutationId };
      const existingReceipt = await this.receiptModel.findOne(receiptQuery);
      if (existingReceipt) {
        return {
          success: true,
          events: [],
          receipt: existingReceipt,
          isIdempotentReplay: true,
        };
      }
    }

    const nextVersion = params.expectedVersion + 1;
    const occurredAt = new Date();

    // Step 1: Write PENDING_COMMIT Intent to Outbox
    const preparedEvents = params.eventDrafts.map((draft, idx) => {
      const ordinal = draft.eventOrdinal ?? idx + 1;
      const discriminator = draft.type.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
      const eventId = formatCanonicalEventId(
        draft.aggregateType,
        draft.aggregateId,
        nextVersion,
        ordinal,
        discriminator
      );
      const causalSequence = calculateCausalSequence(nextVersion, ordinal);

      return {
        eventId,
        userId: draft.userId,
        category: draft.category,
        type: draft.type,
        aggregateId: draft.aggregateId,
        aggregateType: draft.aggregateType,
        aggregateVersion: nextVersion,
        eventOrdinal: ordinal,
        causalSequence,
        occurredAt: draft.occurredAt || occurredAt,
        recordedAt: new Date(),
        correlationId: draft.correlationId || `corr_${draft.aggregateId}_${Date.now()}`,
        causalityRef: draft.causalityRef || null,
        source: draft.source,
        payload: draft.payload,
        metadata: {
          ...(draft.metadata || {}),
          ...(getActiveTraceContext()
            ? {
              traceId: getActiveTraceContext()!.traceId,
              parentTraceId: getActiveTraceContext()!.parentTraceId,
              requestId: getActiveTraceContext()!.requestId,
              executionId: getActiveTraceContext()!.executionId,
            }
            : {}),
        },
        deliveryStatus: "PENDING_COMMIT" as OutboxDeliveryStatus,
        leaseGeneration: 0,
        attempts: 0,
        maxAttempts: 5,
        nextAttemptAt: new Date(),
        mutationIntent: {
          clientMutationId: params.clientMutationId,
          expectedVersion: params.expectedVersion,
          fencingEpoch: params.fencingEpoch,
          diffHash: params.diffHash,
        },
      };
    });

    // Step 1: Idempotently upsert PENDING_COMMIT Intent to Outbox
    const createdEvents: any[] = [];
    for (const evt of preparedEvents) {
      const doc = await this.outboxModel.findOneAndUpdate(
        { eventId: evt.eventId },
        { $set: evt },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      createdEvents.push(doc);
    }

    // Step 2: Atomic Domain Write to Aggregate Root with Monotonic Epoch & Version Guard
    const idMatcher = mongoose.Types.ObjectId.isValid(params.aggregateId)
      ? { $in: [params.aggregateId, new mongoose.Types.ObjectId(params.aggregateId), String(params.aggregateId)] }
      : params.aggregateId;

    const versionMatcher = params.expectedVersion === 0
      ? { $in: [0, null, undefined] }
      : params.expectedVersion;

    const filter: any = {
      _id: idMatcher,
      version: versionMatcher,
      ...(params.fencingEpoch === 0
        ? { $or: [{ mutationEpoch: { $lte: 0 } }, { mutationEpoch: { $exists: false } }, { mutationEpoch: null }] }
        : { mutationEpoch: { $lte: params.fencingEpoch } }),
    };

    const inDocReceipt = {
      clientMutationId: params.clientMutationId,
      version: nextVersion,
      appliedAt: new Date(),
      diffHash: params.diffHash,
    };

    if (params.isCreation) {
      const docToCreate = {
        _id: params.aggregateId,
        ...params.domainUpdates,
        version: nextVersion,
        mutationEpoch: params.fencingEpoch,
        recentMutationReceipts: [inDocReceipt],
      };
      await params.aggregateModel.create(docToCreate);
    } else {
      const updateDoc = params.isDeletion
        ? {
          $set: {
            ...params.domainUpdates,
            status: params.domainUpdates?.status || "deleted",
            deletedAt: params.domainUpdates?.deletedAt || params.domainUpdates?.archivedAt || new Date(),
            archivedAt: params.domainUpdates?.archivedAt || params.domainUpdates?.deletedAt || new Date(),
            version: nextVersion,
            mutationEpoch: params.fencingEpoch,
          },
          $push: {
            recentMutationReceipts: {
              $each: [inDocReceipt],
              $slice: -50,
            },
          },
        }
        : {
          $set: {
            ...params.domainUpdates,
            version: nextVersion,
            mutationEpoch: params.fencingEpoch,
          },
          $push: {
            recentMutationReceipts: {
              $each: [inDocReceipt],
              $slice: -50,
            },
          },
        };

      const updateResult = await params.aggregateModel.updateOne(filter, updateDoc);

      if (updateResult.matchedCount === 0) {
        // Diagnostic check: why did the update not match?
        const query = params.aggregateModel.findById(params.aggregateId);
        const currentDoc = query && typeof (query as any).lean === "function"
          ? await (query as any).lean()
          : await query;
        if (!currentDoc) {
          throw new AggregateNotFoundError(
            `Aggregate with ID ${params.aggregateId} not found.`
          );
        }
        if (currentDoc.mutationEpoch > params.fencingEpoch) {
          throw new FencedOutError(
            `Mutation fenced out: aggregate mutationEpoch (${currentDoc.mutationEpoch}) is greater than request epoch (${params.fencingEpoch}). Recovery sweeper has aborted this intent.`
          );
        }
        if (currentDoc.version !== params.expectedVersion) {
          throw new ConcurrencyConflictError(
            `Concurrency conflict: aggregate version is ${currentDoc.version}, expected ${params.expectedVersion}.`
          );
        }
        throw new ConcurrencyConflictError("Aggregate update did not match expected version/epoch.");
      }
    }

    // Step 3: Write Durable Mutation Receipt
    const receiptId = `${params.userId}:${params.aggregateId}:${params.clientMutationId}`;
    const receipt = await this.receiptModel.findOneAndUpdate(
      { receiptId },
      {
        $setOnInsert: {
          receiptId,
          userId: params.userId,
          aggregateId: params.aggregateId,
          clientMutationId: params.clientMutationId,
          version: nextVersion,
          fencingEpoch: params.fencingEpoch,
          diffHash: params.diffHash,
          status: "COMMITTED",
          appliedAt: new Date(),
          retentionExpiresAt: new Date(Date.now() + 7 * 86400000), // 7-day TTL
        },
      },
      { upsert: true, new: true }
    );

    // Step 4: Promote Outbox Event from PENDING_COMMIT to PENDING
    const eventIds = createdEvents.map((e: any) => e._id);
    await this.outboxModel.updateMany(
      { _id: { $in: eventIds } },
      { $set: { deliveryStatus: "PENDING" } }
    );

    // Reload promoted events
    const promotedEvents = await this.outboxModel.find({ _id: { $in: eventIds } });

    // Invariant 6.1: Monotonically increment UserGraphRevisionModel on task/goal mutations
    const isGraphMutation = params.eventDrafts.some(
      (d) => ["task", "goal"].includes(String(d.aggregateType).toLowerCase())
    );
    const revReady =
      (this.userGraphRevisionModel?.db?.readyState ??
        this.outboxModel?.db?.readyState ??
        mongoose.connection?.readyState) === 1;
    if (isGraphMutation && revReady) {
      try {
        const revModel =
          this.userGraphRevisionModel ||
          (await import("../../server/db/models/UserGraphRevisionModel"))
            .UserGraphRevisionModel;
        await revModel.updateOne(
          { userId: params.userId },
          { $inc: { graphRevision: 1 }, $set: { lastUpdatedAt: new Date() } },
          { upsert: true }
        );
      } catch {
        // Safe fallback
      }
    }

    for (const ev of promotedEvents) {
      linkTraceOutboxEvent(ev.eventId);
    }
    if (promotedEvents.length > 0) {
      recordTraceStep({
        layer: "outbox",
        component: "OutboxStorageService",
        operation: "persistWithStandaloneFencing",
        status: "COMPLETED",
        startedAtMs: Date.now(),
        durationMs: 0,
        outputs: {
          mode: "standalone_fencing",
          eventIds: promotedEvents.map((e: any) => e.eventId),
          aggregateId: params.aggregateId,
        },
      });
    }

    if (this.postCommitHook && promotedEvents.length > 0) {
      try {
        Promise.resolve(this.postCommitHook(promotedEvents)).catch((err) => {
          console.warn("[OutboxStorageService] Post-commit hook async error:", err);
        });
      } catch (err) {
        console.warn("[OutboxStorageService] Post-commit hook execution error:", err);
      }
    }

    return {
      success: true,
      events: promotedEvents,
      receipt,
    };
  }

  /**
   * Standalone DIMIP Recovery Sweeper (Resolves V2.4 Correction A).
   * 
   * Sweeps stale PENDING_COMMIT intents and applies evidence-based classification:
   * - Positive Commit Evidence -> Promote to PENDING
   * - Positive Non-Commit Proof (Atomic Epoch Burn) -> Mark ABORTED
   * - Indeterminate Outcome -> Quarantine to DEAD_LETTER (NEVER infer abort from version alone)
   */
  public async reconcilePendingIntents(
    options?: StandaloneSweeperOptions
  ): Promise<SweeperReconciliationResult> {
    const gracePeriodMs = options?.gracePeriodMs ?? 5000;
    const batchSize = options?.batchSize ?? 50;
    const cutoffTime = new Date(Date.now() - gracePeriodMs);

    const pendingIntents = await this.outboxModel.find({
      deliveryStatus: "PENDING_COMMIT",
      recordedAt: { $lte: cutoffTime },
    }).limit(batchSize);

    const result: SweeperReconciliationResult = {
      scannedCount: pendingIntents.length,
      promotedCount: 0,
      abortedCount: 0,
      quarantinedCount: 0,
      details: [],
    };

    for (const intentEvent of pendingIntents) {
      const intent = intentEvent.mutationIntent;
      const { aggregateId, aggregateType, eventId, userId } = intentEvent;

      if (!intent || !intent.clientMutationId) {
        await this.outboxModel.updateOne(
          { _id: intentEvent._id },
          {
            $set: {
              deliveryStatus: "DEAD_LETTER",
              failureReason: "MALFORMED_MUTATION_INTENT: Missing clientMutationId in intent metadata",
            },
          }
        );
        result.quarantinedCount++;
        result.details.push({
          eventId,
          outcome: "QUARANTINED",
          reason: "Malformed mutation intent",
        });
        continue;
      }

      // Check 1: Durable MutationReceiptModel for positive evidence
      const durableReceipt = await this.receiptModel.findOne({
        aggregateId,
        clientMutationId: intent.clientMutationId,
      });

      if (durableReceipt) {
        if (durableReceipt.status === "COMMITTED") {
          // Positive commit evidence exists!
          await this.outboxModel.updateOne(
            { _id: intentEvent._id },
            { $set: { deliveryStatus: "PENDING" } }
          );
          result.promotedCount++;
          result.details.push({
            eventId,
            clientMutationId: intent.clientMutationId,
            outcome: "PROMOTED",
            reason: "Positive commit evidence found in MutationReceiptModel",
          });
          continue;
        } else if (durableReceipt.status === "ABORTED_BY_RECOVERY") {
          // Previously aborted
          await this.outboxModel.updateOne(
            { _id: intentEvent._id },
            { $set: { deliveryStatus: "ABORTED" } }
          );
          result.abortedCount++;
          result.details.push({
            eventId,
            clientMutationId: intent.clientMutationId,
            outcome: "ABORTED",
            reason: "Mutation marked ABORTED_BY_RECOVERY in MutationReceiptModel",
          });
          continue;
        }
      }

      // Check 2: Inspect Aggregate document directly
      const resolver = options?.aggregateModelResolver;
      const aggregateModel = resolver ? resolver(aggregateType) : null;

      if (!aggregateModel) {
        // Cannot inspect aggregate document without model resolver
        await this.outboxModel.updateOne(
          { _id: intentEvent._id },
          {
            $set: {
              deliveryStatus: "DEAD_LETTER",
              failureReason: `STANDALONE_INTENT_OUTCOME_INDETERMINATE: No aggregate model registered for type '${aggregateType}'`,
            },
          }
        );
        result.quarantinedCount++;
        result.details.push({
          eventId,
          clientMutationId: intent.clientMutationId,
          outcome: "QUARANTINED",
          reason: `Unresolvable aggregate model for type '${aggregateType}'`,
        });
        continue;
      }

      const aggQuery = aggregateModel.findById(aggregateId);
      const aggregateDoc = aggQuery && typeof (aggQuery as any).lean === "function"
        ? await (aggQuery as any).lean()
        : await aggQuery;

      if (!aggregateDoc) {
        await this.outboxModel.updateOne(
          { _id: intentEvent._id },
          {
            $set: {
              deliveryStatus: "DEAD_LETTER",
              failureReason: `STANDALONE_INTENT_OUTCOME_INDETERMINATE: Aggregate '${aggregateId}' not found during recovery`,
            },
          }
        );
        result.quarantinedCount++;
        result.details.push({
          eventId,
          clientMutationId: intent.clientMutationId,
          outcome: "QUARANTINED",
          reason: "Aggregate not found",
        });
        continue;
      }

      // Check in-document recentMutationReceipts
      const inDocMatch = aggregateDoc.recentMutationReceipts?.find(
        (r: any) => r.clientMutationId === intent.clientMutationId
      );

      if (inDocMatch) {
        // Positive commit evidence found in document ring buffer!
        // Reconstruct durable receipt record
        const receiptId = `${userId}:${aggregateId}:${intent.clientMutationId}`;
        await this.receiptModel.findOneAndUpdate(
          { receiptId },
          {
            $setOnInsert: {
              receiptId,
              userId,
              aggregateId,
              clientMutationId: intent.clientMutationId,
              version: inDocMatch.version || (intent.expectedVersion ?? 0) + 1,
              fencingEpoch: intent.fencingEpoch ?? 0,
              diffHash: intent.diffHash ?? "sweeper_reconstructed",
              status: "COMMITTED",
              appliedAt: inDocMatch.appliedAt || new Date(),
              retentionExpiresAt: new Date(Date.now() + 7 * 86400000),
            },
          },
          { upsert: true }
        );

        await this.outboxModel.updateOne(
          { _id: intentEvent._id },
          { $set: { deliveryStatus: "PENDING" } }
        );
        result.promotedCount++;
        result.details.push({
          eventId,
          clientMutationId: intent.clientMutationId,
          outcome: "PROMOTED",
          reason: "Positive commit evidence found in aggregate recentMutationReceipts",
        });
        continue;
      }

      // Check 3: Positive Non-Commit Proof via Monotonic Epoch Fencing
      const docVersion = aggregateDoc.version;
      const docEpoch = aggregateDoc.mutationEpoch ?? 0;

      if (docVersion === intent.expectedVersion && docEpoch === intent.fencingEpoch) {
        // Attempt atomic epoch burn on aggregate root
        const burnResult = await aggregateModel.updateOne(
          {
            _id: aggregateId,
            version: intent.expectedVersion,
            mutationEpoch: intent.fencingEpoch,
          },
          {
            $inc: { mutationEpoch: 1 },
          }
        );

        if (burnResult.matchedCount > 0) {
          // Atomic epoch burn succeeded! The delayed original request is now permanently fenced out.
          const receiptId = `${userId}:${aggregateId}:${intent.clientMutationId}`;
          await this.receiptModel.findOneAndUpdate(
            { receiptId },
            {
              $setOnInsert: {
                receiptId,
                userId,
                aggregateId,
                clientMutationId: intent.clientMutationId,
                version: intent.expectedVersion ?? 0,
                fencingEpoch: intent.fencingEpoch ?? 0,
                diffHash: intent.diffHash ?? "sweeper_aborted",
                status: "ABORTED_BY_RECOVERY",
                appliedAt: new Date(),
                retentionExpiresAt: new Date(Date.now() + 7 * 86400000),
              },
            },
            { upsert: true }
          );

          await this.outboxModel.updateOne(
            { _id: intentEvent._id },
            { $set: { deliveryStatus: "ABORTED" } }
          );
          result.abortedCount++;
          result.details.push({
            eventId,
            clientMutationId: intent.clientMutationId,
            outcome: "ABORTED",
            reason: "Atomic epoch burn succeeded: delayed mutation permanently fenced out",
          });
          continue;
        }
      }

      // Check 4: Indeterminate Outcome Handling (V2.4 Correction A)
      // If version has advanced beyond expectedVersion and receipt is absent from ring buffer,
      // we CANNOT determine whether it committed and was evicted or never committed.
      // We MUST NEVER classify as ABORTED based on version alone.
      await this.outboxModel.updateOne(
        { _id: intentEvent._id },
        {
          $set: {
            deliveryStatus: "DEAD_LETTER",
            failureReason: `STANDALONE_INTENT_OUTCOME_INDETERMINATE: Intent receipt absent and aggregate version (${docVersion}) advanced beyond expected (${intent.expectedVersion}) without positive proof.`,
          },
        }
      );
      result.quarantinedCount++;
      result.details.push({
        eventId,
        clientMutationId: intent.clientMutationId,
        outcome: "QUARANTINED",
        reason: "STANDALONE_INTENT_OUTCOME_INDETERMINATE: aggregate version advanced without positive evidence",
      });
    }

    return result;
  }
}
