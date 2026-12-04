import mongoose from "mongoose";
import { MemoryDomain } from "./PersonalMemoryContracts";
import { MemoryRepository } from "./MemoryRepository";

export interface MemoryTimelineItem {
  id: string;
  kind: "memory" | "life_era" | "relationship_transition";
  timestamp: number;
  title: string;
  description: string;
  domain?: MemoryDomain;
  epistemicKind?: string;
  lifecycleStatus?: string;
  sourceRecordId?: string;
  entityIds?: string[];
}

export interface RebuildProjectionsResult {
  userId: string;
  rebuiltBlocks: number;
  activeEntities: number;
  activeEdges: number;
  removedOrphanEdges: number;
  canonicalMemories: number;
}

function castUserId(userId: string): mongoose.Types.ObjectId | string {
  return mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

export class MemoryTimelineProjectionService {
  private static instance: MemoryTimelineProjectionService;

  static getInstance(): MemoryTimelineProjectionService {
    if (!MemoryTimelineProjectionService.instance) {
      MemoryTimelineProjectionService.instance = new MemoryTimelineProjectionService();
    }
    return MemoryTimelineProjectionService.instance;
  }

  async getUnifiedTimeline(
    userId: string,
    options: {
      fromMs?: number;
      toMs?: number;
      domain?: MemoryDomain;
      entityId?: string;
      limit?: number;
    } = {}
  ): Promise<MemoryTimelineItem[]> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to query memory timeline");
    }

    const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
    const items: MemoryTimelineItem[] = [];
    const tenantUserId = castUserId(userId);

    const [{ PersonalMemory }, { LifeEraModel }, { MemoryEdgeModel }, { MemoryEntityModel }] =
      await Promise.all([
        import("../../../../apps/web/server/db/models/PersonalMemory"),
        import("../../../../apps/web/server/db/models/LifeEraModel"),
        import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
        import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      ]);

    const memFilter: Record<string, any> = {
      userId: tenantUserId,
      lifecycleStatus: { $ne: "quarantined" },
    };
    if (options.domain) memFilter.domain = options.domain;
    if (options.entityId) {
      memFilter.$or = [{ entityIds: options.entityId }, { relatedEntityIds: options.entityId }];
    }

    const [memDocs, eraDocs, edgeDocs] = await Promise.all([
      PersonalMemory.find(memFilter)
        .select("-embedding -embedding384")
        .sort({ occurredStart: -1, firstObservedAt: -1 })
        .limit(limit)
        .lean(),
      LifeEraModel.find({ userId: String(userId) }).sort({ fromDate: -1 }).limit(20).lean(),
      MemoryEdgeModel.find({
        userId: tenantUserId,
        lifecycleStatus: { $ne: "quarantined" },
        ...(options.entityId
          ? { $or: [{ fromEntityId: options.entityId }, { toEntityId: options.entityId }] }
          : {}),
      })
        .sort({ validFrom: -1 })
        .limit(50)
        .lean(),
    ]);

    for (const m of memDocs as any[]) {
      const ts = m.occurredStart
        ? new Date(m.occurredStart).getTime()
        : m.firstObservedAt
          ? new Date(m.firstObservedAt).getTime()
          : Date.now();
      items.push({
        id: m.memoryId || String(m._id),
        kind: "memory",
        timestamp: ts,
        title: m.summary || m.content?.slice(0, 60) || "Memory",
        description: m.content || "",
        domain: m.domain,
        epistemicKind: m.epistemicKind,
        lifecycleStatus: m.lifecycleStatus,
        sourceRecordId: m.sourceRecordId,
        entityIds: [...(m.entityIds || []), ...(m.relatedEntityIds || [])],
      });
    }

    if (!options.domain && !options.entityId) {
      for (const era of eraDocs as any[]) {
        const ts = era.fromDate ? Date.parse(era.fromDate) || Date.now() : Date.now();
        items.push({
          id: era.eraId || String(era._id),
          kind: "life_era",
          timestamp: ts,
          title: era.title || "Life Chapter",
          description: era.theme || era.story || era.subtitle || "",
          domain: "identity",
        });
      }
    }

    const edgeEntityIds = Array.from(
      new Set(
        (edgeDocs as any[]).flatMap((e) => [e.fromEntityId, e.toEntityId]).filter(Boolean)
      )
    );
    const entityNameMap = new Map<string, string>();
    if (edgeEntityIds.length > 0) {
      const entityDocs = await MemoryEntityModel.find({
        userId: tenantUserId,
        entityId: { $in: edgeEntityIds },
      })
        .select({ entityId: 1, displayName: 1 })
        .lean();
      for (const ent of entityDocs as any[]) {
        const rawName = String(ent.displayName || "").trim();
        entityNameMap.set(
          ent.entityId,
          rawName.toLowerCase() === "me" ? "You" : rawName || ent.entityId
        );
      }
    }

    const seenTransitions = new Set<string>();
    for (const edge of edgeDocs as any[]) {
      const ts = edge.validFrom ? new Date(edge.validFrom).getTime() : Date.now();
      const fromName = entityNameMap.get(edge.fromEntityId) || edge.fromEntityId;
      const toName = entityNameMap.get(edge.toEntityId) || edge.toEntityId;
      const rawDesc = String(edge.label || edge.relationType || "").replace(/_/g, " ").trim();
      const description = rawDesc
        ? rawDesc.charAt(0).toUpperCase() + rawDesc.slice(1)
        : "Connected";
      const pairKey = [edge.fromEntityId, edge.toEntityId].sort().join("::");
      const dedupeKey = `${pairKey}::${rawDesc.toLowerCase()}::${edge.lifecycleStatus || "active"}`;
      if (seenTransitions.has(dedupeKey)) continue;
      seenTransitions.add(dedupeKey);

      items.push({
        id: edge.edgeId,
        kind: "relationship_transition",
        timestamp: ts,
        title: `${fromName} & ${toName}`,
        description,
        lifecycleStatus: edge.lifecycleStatus,
        sourceRecordId: edge.sourceRecordId,
        entityIds: [edge.fromEntityId, edge.toEntityId],
      });
    }

    const filtered = items.filter((item) => {
      if (options.fromMs !== undefined && item.timestamp < options.fromMs) return false;
      if (options.toMs !== undefined && item.timestamp > options.toMs) return false;
      return true;
    });

    const kindOrder: Record<MemoryTimelineItem["kind"], number> = {
      memory: 0,
      life_era: 1,
      relationship_transition: 2,
    };

    filtered.sort((a, b) => {
      const bucketA = Math.floor(a.timestamp / 2000);
      const bucketB = Math.floor(b.timestamp / 2000);
      if (bucketB !== bucketA) return b.timestamp - a.timestamp;
      if (kindOrder[a.kind] !== kindOrder[b.kind]) {
        return kindOrder[a.kind] - kindOrder[b.kind];
      }
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
      return a.id.localeCompare(b.id);
    });

    return filtered.slice(0, limit);
  }

  async rebuildMemoryProjections(userId: string): Promise<RebuildProjectionsResult> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to rebuild projections");
    }

    const tenantUserId = castUserId(userId);
    const [
      { PersonalMemory },
      { MemoryEntityModel },
      { MemoryEdgeModel },
      { CoreMemoryBlockModel },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/PersonalMemory"),
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/CoreMemoryBlockModel"),
    ]);

    const [canonicalCount, entityDocs, edgeDocs] = await Promise.all([
      PersonalMemory.countDocuments({
        userId: tenantUserId,
        isArchived: false,
        lifecycleStatus: { $nin: ["superseded", "quarantined"] },
      }),
      MemoryEntityModel.find({ userId: tenantUserId, redirectToEntityId: null })
        .select({ entityId: 1 })
        .lean(),
      MemoryEdgeModel.find({ userId: tenantUserId }).lean(),
    ]);

    const validEntityIds = new Set(entityDocs.map((e: any) => e.entityId));
    const orphanEdgeIds: string[] = [];
    for (const edge of edgeDocs as any[]) {
      if (!validEntityIds.has(edge.fromEntityId) || !validEntityIds.has(edge.toEntityId)) {
        orphanEdgeIds.push(edge.edgeId);
      }
    }
    if (orphanEdgeIds.length > 0) {
      await MemoryEdgeModel.deleteMany({
        userId: tenantUserId,
        edgeId: { $in: orphanEdgeIds },
      });
    }

    // Recompute CoreMemoryBlockModel deterministically from canonical PersonalMemory records
    let rebuiltBlocks = 0;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      const tenantObjId = new mongoose.Types.ObjectId(userId);
      await CoreMemoryBlockModel.deleteMany({ userId: tenantObjId });
      const activeSafe = await MemoryRepository.getInstance().search({
        userId,
        includeArchived: false,
        includeStale: false,
        includeQuarantined: false,
        excludePrivateCloudEgress: true,
        minConfidence: 0.7,
        limit: 30,
      });

      const working = activeSafe
        .map((r) => r.memory)
        .filter((m) => m.domain === "productivity" || m.memoryType === "behavioral_pattern")
        .slice(0, 6);
      const identity = activeSafe
        .map((r) => r.memory)
        .filter((m) => m.domain === "identity" || m.domain === "health" || m.domain === "wellness")
        .slice(0, 6);

      const defs = [
        { blockKey: "working_preferences", title: "Working Preferences & Patterns", items: working },
        { blockKey: "identity_overview", title: "Personal Context & Health", items: identity },
      ];
      for (const blk of defs) {
        if (blk.items.length === 0) continue;
        await CoreMemoryBlockModel.create({
          userId: tenantObjId,
          blockKey: blk.blockKey,
          title: blk.title,
          content: blk.items.map((m) => `- ${m.summary}: ${m.content}`).join("\n"),
          supportingMemoryIds: blk.items.map((m) => m.id),
          lastCuratedAt: new Date(),
          version: 1,
        });
        rebuiltBlocks++;
      }
    }

    return {
      userId,
      rebuiltBlocks,
      activeEntities: validEntityIds.size,
      activeEdges: edgeDocs.length - orphanEdgeIds.length,
      removedOrphanEdges: orphanEdgeIds.length,
      canonicalMemories: canonicalCount,
    };
  }
}
