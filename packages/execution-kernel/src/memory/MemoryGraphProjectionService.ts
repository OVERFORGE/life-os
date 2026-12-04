import mongoose from "mongoose";
import type { MemoryEntityRecord, MemoryEdgeRecord } from "./MemoryEntityResolverService";

export interface EgoGraphResult {
  focalEntityId?: string;
  nodes: MemoryEntityRecord[];
  edges: MemoryEdgeRecord[];
}

function castUserId(userId: string): mongoose.Types.ObjectId | string {
  return mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

export class MemoryGraphProjectionService {
  private static instance: MemoryGraphProjectionService;

  static getInstance(): MemoryGraphProjectionService {
    if (!MemoryGraphProjectionService.instance) {
      MemoryGraphProjectionService.instance = new MemoryGraphProjectionService();
    }
    return MemoryGraphProjectionService.instance;
  }

  async getEgoGraph(
    userId: string,
    options: {
      focalEntityId?: string;
      hops?: 1 | 2;
      asOfMs?: number;
      includeHistoricalEdges?: boolean;
    } = {}
  ): Promise<EgoGraphResult> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to query memory graph");
    }

    const [{ MemoryEntityModel }, { MemoryEdgeModel }] = await Promise.all([
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
    ]);

    const tenantUserId = castUserId(userId);
    const asOfDate = new Date(options.asOfMs ?? Date.now());

    const edgeFilter: Record<string, any> = {
      userId: tenantUserId,
      lifecycleStatus: { $ne: "quarantined" },
    };
    if (!options.includeHistoricalEdges) {
      edgeFilter.validFrom = { $lte: asOfDate };
      edgeFilter.$or = [{ validTo: null }, { validTo: { $gt: asOfDate } }];
    }

    const [entityDocs, edgeDocs] = await Promise.all([
      MemoryEntityModel.find({
        userId: tenantUserId,
        redirectToEntityId: null,
      })
        .sort({ mentionCount: -1, lastSeenAt: -1 })
        .limit(200)
        .lean(),
      MemoryEdgeModel.find(edgeFilter).sort({ validFrom: -1 }).limit(300).lean(),
    ]);

    const allNodes: MemoryEntityRecord[] = entityDocs.map((doc: any) => ({
      entityId: doc.entityId,
      userId: doc.userId?.toString() || String(doc.userId),
      kind: doc.kind,
      displayName: doc.displayName,
      normalizedName: doc.normalizedName,
      aliases: Array.isArray(doc.aliases) ? doc.aliases : [],
      summary: doc.summary || undefined,
      redirectToEntityId: doc.redirectToEntityId ?? null,
      pendingReview: Boolean(doc.pendingReview),
      candidateMergeIds: Array.isArray(doc.candidateMergeIds) ? doc.candidateMergeIds : [],
      firstSeenAt: doc.firstSeenAt ? new Date(doc.firstSeenAt).getTime() : Date.now(),
      lastSeenAt: doc.lastSeenAt ? new Date(doc.lastSeenAt).getTime() : Date.now(),
      mentionCount: typeof doc.mentionCount === "number" ? doc.mentionCount : 1,
      privacyTier: doc.privacyTier || "normal",
      schemaVersion: typeof doc.schemaVersion === "number" ? doc.schemaVersion : 2,
    }));

    const allEdges: MemoryEdgeRecord[] = edgeDocs.map((doc: any) => ({
      edgeId: doc.edgeId,
      userId: doc.userId?.toString() || String(doc.userId),
      fromEntityId: doc.fromEntityId,
      toEntityId: doc.toEntityId,
      relationType: doc.relationType,
      label: doc.label || undefined,
      confidence: typeof doc.confidence === "number" ? doc.confidence : 0.85,
      validFrom: doc.validFrom ? new Date(doc.validFrom).getTime() : Date.now(),
      validTo: doc.validTo ? new Date(doc.validTo).getTime() : null,
      txFrom: doc.txFrom ? new Date(doc.txFrom).getTime() : Date.now(),
      txTo: doc.txTo ? new Date(doc.txTo).getTime() : null,
      sourceMemoryIds: Array.isArray(doc.sourceMemoryIds) ? doc.sourceMemoryIds : [],
      sourceRecordId: doc.sourceRecordId || undefined,
      supersededByEdgeId: doc.supersededByEdgeId || undefined,
      lifecycleStatus: doc.lifecycleStatus || "active",
    }));

    if (!options.focalEntityId) {
      return { nodes: allNodes, edges: allEdges };
    }

    const hops = options.hops ?? 1;
    const includedIds = new Set<string>([options.focalEntityId]);
    let frontier = new Set<string>([options.focalEntityId]);
    const collectedEdges = new Map<string, MemoryEdgeRecord>();

    for (let h = 0; h < hops; h++) {
      const nextFrontier = new Set<string>();
      for (const edge of allEdges) {
        if (frontier.has(edge.fromEntityId) || frontier.has(edge.toEntityId)) {
          collectedEdges.set(edge.edgeId, edge);
          if (!includedIds.has(edge.fromEntityId)) {
            includedIds.add(edge.fromEntityId);
            nextFrontier.add(edge.fromEntityId);
          }
          if (!includedIds.has(edge.toEntityId)) {
            includedIds.add(edge.toEntityId);
            nextFrontier.add(edge.toEntityId);
          }
        }
      }
      frontier = nextFrontier;
      if (frontier.size === 0) break;
    }

    return {
      focalEntityId: options.focalEntityId,
      nodes: allNodes.filter((n) => includedIds.has(n.entityId)),
      edges: Array.from(collectedEdges.values()),
    };
  }
}
