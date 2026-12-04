import * as crypto from "node:crypto";
import mongoose from "mongoose";
import { MemoryRepository } from "./MemoryRepository";
import { MemoryFormationPipeline } from "./MemoryFormationPipeline";
import { DurableMemoryJobQueue } from "./DurableMemoryJobQueue";
import { MemoryTimelineProjectionService } from "./MemoryTimelineProjectionService";

function sha256Lower(text: string): string {
  return crypto
    .createHash("sha256")
    .update((text || "").trim().toLowerCase())
    .digest("hex");
}

function castTenantUserId(userId: string): mongoose.Types.ObjectId | string {
  return mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

export class MemoryOwnershipService {
  private static instance: MemoryOwnershipService;

  static getInstance(): MemoryOwnershipService {
    if (!MemoryOwnershipService.instance) {
      MemoryOwnershipService.instance = new MemoryOwnershipService();
    }
    return MemoryOwnershipService.instance;
  }

  async hardDeleteMemory(
    userId: string,
    memoryId: string,
    options: { deleteOrphanSource?: boolean } = {}
  ): Promise<{
    deleted: boolean;
    tombstoneWritten: boolean;
    orphanSourceRedacted: boolean;
    removedEdges: number;
  }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to hard-delete memory");
    }

    const repo = MemoryRepository.getInstance();
    const existing = await repo.getById(memoryId, userId);
    if (!existing) {
      return {
        deleted: false,
        tombstoneWritten: false,
        orphanSourceRedacted: false,
        removedEdges: 0,
      };
    }

    const tenantUserId = castTenantUserId(userId);
    const [
      { PersonalMemory },
      { MemorySuppressionTombstone },
      { MemoryEdgeModel },
      { MemoryEntityModel },
      { MemoryRetrievalSnapshotModel },
      { MemorySourceRecord },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemorySuppressionTombstone"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryRetrievalSnapshotModel"),
      import("../../../../apps/web/server/db/models/MemorySourceRecord"),
    ]);

    const contentHash = existing.contentHash || sha256Lower(existing.content);
    const sourceRefId = existing.provenance?.turnId || existing.sourceRecordId;
    const canonicalId = existing.memoryId || existing.id;

    const affectedEntityIds = new Set<string>([
      ...(existing.entityIds || []),
      ...(existing.relatedEntityIds || []),
    ]);

    const exclusiveEdges = await MemoryEdgeModel.find({
      userId: tenantUserId,
      sourceMemoryIds: [canonicalId],
    })
      .select("fromEntityId toEntityId")
      .lean();
    for (const edge of exclusiveEdges as any[]) {
      if (edge.fromEntityId) affectedEntityIds.add(edge.fromEntityId);
      if (edge.toEntityId) affectedEntityIds.add(edge.toEntityId);
    }

    const deleteFilter: Record<string, any> = mongoose.Types.ObjectId.isValid(memoryId)
      ? {
          userId: tenantUserId,
          $or: [{ memoryId }, { _id: new mongoose.Types.ObjectId(memoryId) }],
        }
      : {
          userId: tenantUserId,
          memoryId,
        };
    await PersonalMemory.deleteOne(deleteFilter);

    repo.clearInMemoryStore();
    MemoryFormationPipeline.getInstance().clearPinnedSnapshots();
    try {
      const { WorldModelBridge } = await import("../worldv2/WorldModelBridge");
      WorldModelBridge.getInstance().evictUserCache(userId);
    } catch {
      // Non-blocking
    }

    const [, exclusiveEdgesRes] = await Promise.all([
      MemorySuppressionTombstone.findOneAndUpdate(
        { userId: tenantUserId, contentHash },
        {
          $set: {
            userId: tenantUserId,
            contentHash,
            ...(sourceRefId ? { sourceRefId } : {}),
            ...(existing.slotKey ? { slotKey: existing.slotKey } : {}),
            suppressedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      ),
      MemoryEdgeModel.deleteMany({
        userId: tenantUserId,
        sourceMemoryIds: [canonicalId],
      }),
      MemoryEdgeModel.updateMany(
        { userId: tenantUserId, sourceMemoryIds: canonicalId },
        { $pull: { sourceMemoryIds: canonicalId } }
      ),
      MemoryRetrievalSnapshotModel.updateMany(
        { userId: String(userId) },
        {
          $pull: {
            retrievedMemoryIds: canonicalId,
            retrievedMemories: { id: canonicalId },
          },
        }
      ),
    ]);

    let removedEdges = exclusiveEdgesRes.deletedCount || 0;
    let orphanSourceRedacted = false;
    if (existing.sourceRecordId && options.deleteOrphanSource !== false) {
      const remainingRefs = await PersonalMemory.countDocuments({
        userId: tenantUserId,
        sourceRecordId: existing.sourceRecordId,
      });
      if (remainingRefs === 0) {
        const legacySourceEdges = await MemoryEdgeModel.find({
          userId: tenantUserId,
          sourceRecordId: existing.sourceRecordId,
          sourceMemoryIds: { $size: 0 },
        })
          .select("fromEntityId toEntityId")
          .lean();
        for (const edge of legacySourceEdges as any[]) {
          if (edge.fromEntityId) affectedEntityIds.add(edge.fromEntityId);
          if (edge.toEntityId) affectedEntityIds.add(edge.toEntityId);
        }

        const [srcRes, legacyDelRes] = await Promise.all([
          MemorySourceRecord.updateOne(
            { userId: tenantUserId, sourceRecordId: existing.sourceRecordId },
            {
              $set: {
                isRedacted: true,
                redactedAt: new Date(),
                excerpt: "[REDACTED_USER_DELETED]",
              },
            }
          ),
          MemoryEdgeModel.deleteMany({
            userId: tenantUserId,
            sourceRecordId: existing.sourceRecordId,
            sourceMemoryIds: { $size: 0 },
          }),
        ]);
        orphanSourceRedacted = srcRes.modifiedCount > 0;
        removedEdges += legacyDelRes.deletedCount || 0;
      }
    }

    // Prune non-"Me" entities that have zero remaining supporting memories and zero remaining edges
    for (const entityId of affectedEntityIds) {
      const ent = await MemoryEntityModel.findOne({
        userId: tenantUserId,
        entityId,
        redirectToEntityId: null,
      })
        .select("entityId normalizedName")
        .lean();
      if (!ent || String((ent as any).normalizedName || "").toLowerCase() === "me") {
        continue;
      }

      const [remainingMemCount, remainingEdgeCount] = await Promise.all([
        PersonalMemory.countDocuments({
          userId: tenantUserId,
          isArchived: { $ne: true },
          lifecycleStatus: { $nin: ["superseded"] },
          $or: [{ entityIds: entityId }, { relatedEntityIds: entityId }],
        }),
        MemoryEdgeModel.countDocuments({
          userId: tenantUserId,
          lifecycleStatus: { $ne: "quarantined" },
          $or: [{ fromEntityId: entityId }, { toEntityId: entityId }],
        }),
      ]);

      if (remainingMemCount === 0 && remainingEdgeCount === 0) {
        await MemoryEntityModel.deleteOne({ userId: tenantUserId, entityId });
      }
    }

    await MemoryTimelineProjectionService.getInstance().rebuildMemoryProjections(userId);

    return {
      deleted: true,
      tombstoneWritten: true,
      orphanSourceRedacted,
      removedEdges,
    };
  }

  async deleteSourceEvidence(
    userId: string,
    sourceRecordId: string
  ): Promise<{
    redacted: boolean;
    deletedMemories: number;
    detachedMemories: number;
  }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to delete source evidence");
    }

    const tenantUserId = castTenantUserId(userId);
    const [{ MemorySourceRecord }, { PersonalMemory }, { MemoryJob }] = await Promise.all([
      import("../../../../apps/web/server/db/models/MemorySourceRecord"),
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemoryJob"),
    ]);

    const src = await MemorySourceRecord.findOne({
      userId: tenantUserId,
      sourceRecordId,
    }).lean();
    if (!src) {
      return { redacted: false, deletedMemories: 0, detachedMemories: 0 };
    }

    await MemorySourceRecord.updateOne(
      { userId: tenantUserId, sourceRecordId },
      {
        $set: {
          isRedacted: true,
          redactedAt: new Date(),
          excerpt: "[REDACTED_USER_DELETED]",
        },
      }
    );

    if (src.sourceRefId) {
      await MemoryJob.updateMany(
        {
          userId: tenantUserId,
          $or: [{ "turn.turnId": src.sourceRefId }, { jobId: src.sourceRefId }],
        },
        {
          $set: {
            "turn.userMessage": "[REDACTED_USER_DELETED]",
            "turn.assistantResponse": "[REDACTED_USER_DELETED]",
          },
        }
      );
    }

    const linkedMemories = await PersonalMemory.find({
      userId: tenantUserId,
      sourceRecordId,
    }).lean();

    let deletedMemories = 0;
    let detachedMemories = 0;

    for (const mem of linkedMemories as any[]) {
      const memId = mem.memoryId || String(mem._id);
      if ((mem.evidenceCount ?? 1) <= 1) {
        const res = await this.hardDeleteMemory(userId, memId, { deleteOrphanSource: false });
        if (res.deleted) deletedMemories++;
      } else {
        await PersonalMemory.updateOne(
          { _id: mem._id, userId: tenantUserId },
          {
            $set: { sourceStatus: "user_deleted_source" },
            $unset: { sourceRecordId: "", sourceQuote: "" },
          }
        );
        detachedMemories++;
      }
    }

    return {
      redacted: true,
      deletedMemories,
      detachedMemories,
    };
  }

  async purgeAllUserMemory(
    userId: string,
    options: { includeConversations?: boolean } = {}
  ): Promise<{
    purged: boolean;
    deletedCounts: Record<string, number>;
    conversationsIncluded: boolean;
    retainedDataNotice: string;
  }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to purge personal memory");
    }

    const tenantUserId = castTenantUserId(userId);
    const [
      { PersonalMemory },
      { MemorySourceRecord },
      { MemoryEntityModel },
      { MemoryEdgeModel },
      { MemoryJob },
      { MemoryRetrievalSnapshotModel },
      { MemorySuppressionTombstone },
      { CoreMemoryBlockModel },
      { MemoryCausalCounter },
      { PartitionLeaseModel },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemorySourceRecord"),
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/MemoryJob"),
      import("../../../../apps/web/server/db/models/MemoryRetrievalSnapshotModel"),
      import("../../../../apps/web/server/db/models/MemorySuppressionTombstone"),
      import("../../../../apps/web/server/db/models/CoreMemoryBlockModel"),
      import("../../../../apps/web/server/db/models/MemoryCausalCounter"),
      import("../../../../apps/web/server/db/models/PartitionLeaseModel"),
    ]);

    const [mRes, sRes, eRes, edRes, jRes, snRes, tRes, bRes, cRes, pRes] = await Promise.all([
      PersonalMemory.deleteMany({ userId: tenantUserId }),
      MemorySourceRecord.deleteMany({ userId: tenantUserId }),
      MemoryEntityModel.deleteMany({ userId: tenantUserId }),
      MemoryEdgeModel.deleteMany({ userId: tenantUserId }),
      MemoryJob.deleteMany({ userId: tenantUserId }),
      MemoryRetrievalSnapshotModel.deleteMany({ userId: String(userId) }),
      MemorySuppressionTombstone.deleteMany({ userId: tenantUserId }),
      CoreMemoryBlockModel.deleteMany({ userId: tenantUserId }),
      MemoryCausalCounter.deleteMany({ userId: String(userId) }),
      PartitionLeaseModel.deleteMany({
        userId: String(userId),
        aggregateType: "memory_ledger",
      }),
    ]);

    const deletedCounts: Record<string, number> = {
      personalMemories: mRes.deletedCount || 0,
      memorySources: sRes.deletedCount || 0,
      memoryEntities: eRes.deletedCount || 0,
      memoryEdges: edRes.deletedCount || 0,
      memoryJobs: jRes.deletedCount || 0,
      retrievalSnapshots: snRes.deletedCount || 0,
      suppressionTombstones: tRes.deletedCount || 0,
      coreBlocks: bRes.deletedCount || 0,
      causalCounters: cRes.deletedCount || 0,
      partitionLeases: pRes.deletedCount || 0,
    };

    const includeConversations = Boolean(options.includeConversations);
    if (includeConversations) {
      const [{ Conversation }, { ConversationMessage }, { ConversationShortTermMemory }] =
        await Promise.all([
          import("../../../../apps/web/server/db/models/Conversation"),
          import("../../../../apps/web/server/db/models/ConversationMessage"),
          import("../../../../apps/web/server/db/models/ConversationShortTermMemory"),
        ]);
      const [convRes, msgRes, stmRes] = await Promise.all([
        Conversation.deleteMany({ userId: String(userId) }),
        ConversationMessage.deleteMany({ userId: String(userId) }),
        ConversationShortTermMemory.deleteMany({ userId: String(userId) }),
      ]);
      deletedCounts.conversations = convRes.deletedCount || 0;
      deletedCounts.conversationMessages = msgRes.deletedCount || 0;
      deletedCounts.conversationShortTermMemory = stmRes.deletedCount || 0;
    }

    MemoryRepository.getInstance().clearInMemoryStore();
    MemoryFormationPipeline.getInstance().clearPinnedSnapshots();
    DurableMemoryJobQueue.getInstance().clear();
    try {
      const { WorldModelBridge } = await import("../worldv2/WorldModelBridge");
      WorldModelBridge.getInstance().evictUserCache(userId);
    } catch {
      // Non-blocking
    }

    return {
      purged: true,
      deletedCounts,
      conversationsIncluded: includeConversations,
      retainedDataNotice: includeConversations
        ? "All personal memories, sources, entities, connections, jobs, and conversation history have been permanently deleted."
        : "All personal memories, sources, entities, connections, and memory jobs were deleted. Existing chat conversation history was retained because includeConversations was false.",
    };
  }

  async buildUserMemoryExport(
    userId: string,
    format: "json" | "jsonl" | "markdown" = "json"
  ): Promise<{
    format: "json" | "jsonl" | "markdown";
    contentType: string;
    filename: string;
    body: string;
    summary: {
      memories: number;
      entities: number;
      edges: number;
      sources: number;
      coreBlocks: number;
      exportedAt: string;
    };
  }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to export personal memory");
    }

    const tenantUserId = castTenantUserId(userId);
    const [
      { PersonalMemory },
      { MemorySourceRecord },
      { MemoryEntityModel },
      { MemoryEdgeModel },
      { CoreMemoryBlockModel },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemorySourceRecord"),
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/CoreMemoryBlockModel"),
    ]);

    const [rawMemories, rawSources, rawEntities, rawEdges, rawBlocks] = await Promise.all([
      PersonalMemory.find({ userId: tenantUserId })
        .select("-embedding -embedding384")
        .sort({ firstObservedAt: -1 })
        .lean(),
      MemorySourceRecord.find({ userId: tenantUserId }).sort({ occurredAt: -1 }).lean(),
      MemoryEntityModel.find({ userId: tenantUserId }).sort({ displayName: 1 }).lean(),
      MemoryEdgeModel.find({ userId: tenantUserId }).sort({ validFrom: -1 }).lean(),
      CoreMemoryBlockModel.find({ userId: tenantUserId }).sort({ blockKey: 1 }).lean(),
    ]);

    const memories = rawMemories.map((m: any) => {
      const { embedding: _e, embedding384: _e384, ...safe } = m;
      return safe;
    });
    const exportedAt = new Date().toISOString();
    const summary = {
      memories: memories.length,
      entities: rawEntities.length,
      edges: rawEdges.length,
      sources: rawSources.length,
      coreBlocks: rawBlocks.length,
      exportedAt,
    };

    if (format === "jsonl") {
      const lines: string[] = [];
      for (const m of memories) lines.push(JSON.stringify({ _collection: "personal_memory", ...m }));
      for (const e of rawEntities) lines.push(JSON.stringify({ _collection: "memory_entity", ...e }));
      for (const ed of rawEdges) lines.push(JSON.stringify({ _collection: "memory_edge", ...ed }));
      for (const s of rawSources) lines.push(JSON.stringify({ _collection: "memory_source", ...s }));
      for (const b of rawBlocks) lines.push(JSON.stringify({ _collection: "core_memory_block", ...b }));
      return {
        format,
        contentType: "application/x-ndjson; charset=utf-8",
        filename: `lifeos-memory-export-${exportedAt.slice(0, 10)}.jsonl`,
        body: lines.join("\n"),
        summary,
      };
    }

    if (format === "markdown") {
      const md: string[] = [
        "# Your Personal Memory Archive",
        "",
        `Exported on ${exportedAt.slice(0, 10)}`,
        "",
        `Summary: ${memories.length} memories, ${rawEntities.length} people & projects, ${rawEdges.length} connections, ${rawSources.length} sources.`,
        "",
        "## People & Projects",
        "",
      ];
      if (rawEntities.length === 0) {
        md.push("_No people or projects recorded._");
      } else {
        for (const ent of rawEntities as any[]) {
          md.push(`- **${ent.displayName}** (${ent.kind})${ent.summary ? ` — ${ent.summary}` : ""}`);
        }
      }
      md.push("", "## Saved Memories", "");
      if (memories.length === 0) {
        md.push("_No saved memories._");
      } else {
        for (const mem of memories as any[]) {
          md.push(`- **${mem.summary}**: ${mem.content} _(${mem.lifecycleStatus})_`);
        }
      }
      md.push("", "## Connections", "");
      if (rawEdges.length === 0) {
        md.push("_No connections recorded._");
      } else {
        for (const edge of rawEdges as any[]) {
          md.push(`- ${edge.fromEntityId} — **${edge.relationType}** → ${edge.toEntityId}`);
        }
      }
      md.push("", "## Sources", "");
      if (rawSources.length === 0) {
        md.push("_No source excerpts recorded._");
      } else {
        for (const src of rawSources as any[]) {
          md.push(`- [${src.sourceKind}] ${src.excerpt}`);
        }
      }
      return {
        format,
        contentType: "text/markdown; charset=utf-8",
        filename: `lifeos-memory-archive-${exportedAt.slice(0, 10)}.md`,
        body: md.join("\n"),
        summary,
      };
    }

    return {
      format: "json",
      contentType: "application/json; charset=utf-8",
      filename: `lifeos-memory-export-${exportedAt.slice(0, 10)}.json`,
      body: JSON.stringify(
        {
          summary,
          memories,
          entities: rawEntities,
          edges: rawEdges,
          sources: rawSources,
          coreBlocks: rawBlocks,
        },
        null,
        2
      ),
      summary,
    };
  }

  async getUserMemoryStats(userId: string): Promise<{
    totalMemories: number;
    activeMemories: number;
    quarantinedMemories: number;
    entitiesCount: number;
    edgesCount: number;
    sourcesCount: number;
    estimatedBytes: number;
  }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required for memory stats");
    }
    const tenantUserId = castTenantUserId(userId);
    const [
      { PersonalMemory },
      { MemorySourceRecord },
      { MemoryEntityModel },
      { MemoryEdgeModel },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemorySourceRecord"),
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
    ]);

    const [totalMemories, activeMemories, quarantinedMemories, entitiesCount, edgesCount, sourcesCount] =
      await Promise.all([
        PersonalMemory.countDocuments({ userId: tenantUserId }),
        PersonalMemory.countDocuments({
          userId: tenantUserId,
          isArchived: false,
          lifecycleStatus: { $nin: ["superseded", "quarantined"] },
        }),
        PersonalMemory.countDocuments({ userId: tenantUserId, lifecycleStatus: "quarantined" }),
        MemoryEntityModel.countDocuments({ userId: tenantUserId, redirectToEntityId: null }),
        MemoryEdgeModel.countDocuments({ userId: tenantUserId, lifecycleStatus: "active" }),
        MemorySourceRecord.countDocuments({ userId: tenantUserId, isRedacted: false }),
      ]);

    const estimatedBytes =
      totalMemories * 2048 + sourcesCount * 512 + entitiesCount * 384 + edgesCount * 256;

    return {
      totalMemories,
      activeMemories,
      quarantinedMemories,
      entitiesCount,
      edgesCount,
      sourcesCount,
      estimatedBytes,
    };
  }
}
