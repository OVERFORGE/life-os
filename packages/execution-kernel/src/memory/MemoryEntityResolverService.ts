import mongoose from "mongoose";
import { generateId } from "../shared/ids";

export type MemoryEntityKind =
  | "person"
  | "project"
  | "goal"
  | "place"
  | "topic"
  | "skill"
  | "org";

export interface MemoryEntityRecord {
  entityId: string;
  userId: string;
  kind: MemoryEntityKind;
  displayName: string;
  normalizedName: string;
  aliases: string[];
  summary?: string;
  redirectToEntityId: string | null;
  pendingReview: boolean;
  candidateMergeIds: string[];
  firstSeenAt: number;
  lastSeenAt: number;
  mentionCount: number;
  privacyTier: "normal" | "sensitive" | "private_local_only";
  schemaVersion: number;
}

export interface MemoryEdgeRecord {
  edgeId: string;
  userId: string;
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  label?: string;
  confidence: number;
  validFrom: number;
  validTo: number | null;
  txFrom: number;
  txTo: number | null;
  sourceMemoryIds: string[];
  sourceRecordId?: string;
  supersededByEdgeId?: string;
  lifecycleStatus: "active" | "superseded" | "quarantined";
}

export type EntityResolutionOutcome =
  | { status: "RESOLVED" | "CREATED"; entity: MemoryEntityRecord }
  | {
    status: "AMBIGUOUS_PENDING_REVIEW";
    candidateEntityIds: string[];
    candidates: MemoryEntityRecord[];
  };

function castUserId(userId: string): mongoose.Types.ObjectId | string {
  return mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

/**
 * Pure, regex-free helper that extracts parenthetical abbreviations/aliases
 * (e.g. "Lovely Professional University (LPU)" -> base + "LPU" alias) for generic dedup.
 */
function extractGenericNameVariants(
  rawName: string,
  extraAliases?: string[]
): {
  canonicalDisplayName: string;
  normalizedName: string;
  lookupKeys: string[];
  storedAliases: string[];
} {
  const trimmed = rawName.trim();
  let canonicalDisplayName = trimmed;
  const variantList: string[] = [];

  if (trimmed.endsWith(")")) {
    const openIdx = trimmed.lastIndexOf(" (");
    if (openIdx > 0) {
      const base = trimmed.slice(0, openIdx).trim();
      const paren = trimmed.slice(openIdx + 2, -1).trim();
      if (base && paren) {
        canonicalDisplayName = base;
        variantList.push(paren, trimmed);
      }
    }
  }

  const normalizedName = canonicalDisplayName.toLowerCase();
  const nameLookupSet = new Set<string>();
  if (normalizedName) nameLookupSet.add(normalizedName);
  for (const v of variantList) {
    const lower = v.trim().toLowerCase();
    if (lower) nameLookupSet.add(lower);
  }

  const storedAliasSet = new Set<string>(nameLookupSet);
  for (const a of extraAliases || []) {
    const lower = a.trim().toLowerCase();
    if (lower) storedAliasSet.add(lower);
  }

  const lookupKeys = Array.from(nameLookupSet);
  const storedAliases = Array.from(storedAliasSet).filter((k) => k !== normalizedName);
  return { canonicalDisplayName, normalizedName, lookupKeys, storedAliases };
}

function mapEntityDoc(doc: any): MemoryEntityRecord {
  return {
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
  };
}

function mapEdgeDoc(doc: any): MemoryEdgeRecord {
  return {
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
  };
}

export class MemoryEntityResolverService {
  private static instance: MemoryEntityResolverService;

  static getInstance(): MemoryEntityResolverService {
    if (!MemoryEntityResolverService.instance) {
      MemoryEntityResolverService.instance = new MemoryEntityResolverService();
    }
    return MemoryEntityResolverService.instance;
  }

  async resolveOrCreateEntity(params: {
    userId: string;
    name: string;
    kind: MemoryEntityKind;
    aliases?: string[];
    summary?: string;
    disambiguationHint?: string;
    privacyTier?: "normal" | "sensitive" | "private_local_only";
  }): Promise<EntityResolutionOutcome> {
    if (!params.userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to resolve memory entity");
    }
    const {
      canonicalDisplayName: displayName,
      normalizedName,
      lookupKeys,
      storedAliases: normalizedAliases,
    } = extractGenericNameVariants(params.name, params.aliases);

    const { MemoryEntityModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEntityModel"
    );
    const tenantUserId = castUserId(params.userId);
    let matches = await MemoryEntityModel.find({
      userId: tenantUserId,
      kind: params.kind,
      redirectToEntityId: null,
      $or: [{ normalizedName: { $in: lookupKeys } }, { aliases: { $in: lookupKeys } }],
    }).lean();

    if (matches.length === 0 && lookupKeys.length > 0) {
      const crossMatches = await MemoryEntityModel.find({
        userId: tenantUserId,
        redirectToEntityId: null,
        $or: [{ normalizedName: { $in: lookupKeys } }, { aliases: { $in: lookupKeys } }],
      }).lean();
      if (crossMatches.length === 1) {
        matches = crossMatches;
      }
    }

    if (matches.length > 1) {
      const hint = params.disambiguationHint?.trim().toLowerCase();
      if (hint) {
        const hintMatches = matches.filter(
          (m) =>
            m.displayName.toLowerCase().includes(hint) ||
            (m.summary && m.summary.toLowerCase().includes(hint))
        );
        if (hintMatches.length === 1) {
          const updated = await MemoryEntityModel.findOneAndUpdate(
            { userId: tenantUserId, entityId: hintMatches[0].entityId },
            {
              $inc: { mentionCount: 1 },
              $set: { lastSeenAt: new Date() },
              ...(normalizedAliases.length > 0
                ? { $addToSet: { aliases: { $each: normalizedAliases } } }
                : {}),
            },
            { new: true }
          ).lean();
          return {
            status: "RESOLVED",
            entity: mapEntityDoc(updated || hintMatches[0]),
          };
        }
      }

      const candidateRecords = matches.map(mapEntityDoc);
      return {
        status: "AMBIGUOUS_PENDING_REVIEW",
        candidateEntityIds: candidateRecords.map((c) => c.entityId),
        candidates: candidateRecords,
      };
    }

    if (matches.length === 1) {
      const updated = await MemoryEntityModel.findOneAndUpdate(
        { userId: tenantUserId, entityId: matches[0].entityId },
        {
          $inc: { mentionCount: 1 },
          $set: {
            lastSeenAt: new Date(),
            ...(params.summary ? { summary: params.summary } : {}),
          },
          ...(normalizedAliases.length > 0
            ? { $addToSet: { aliases: { $each: normalizedAliases } } }
            : {}),
        },
        { new: true }
      ).lean();
      return {
        status: "RESOLVED",
        entity: mapEntityDoc(updated || matches[0]),
      };
    }

    const now = new Date();
    const created = await MemoryEntityModel.create({
      userId: tenantUserId,
      entityId: generateId("ment"),
      kind: params.kind,
      displayName,
      normalizedName,
      aliases: normalizedAliases,
      summary: params.summary,
      redirectToEntityId: null,
      pendingReview: false,
      candidateMergeIds: [],
      firstSeenAt: now,
      lastSeenAt: now,
      mentionCount: 1,
      privacyTier: params.privacyTier ?? "normal",
      schemaVersion: 2,
    });

    return {
      status: "CREATED",
      entity: mapEntityDoc(created.toObject()),
    };
  }

  /**
   * Resolves a unique existing entity by normalized name or alias regardless of kind,
   * avoiding duplicate "topic" nodes when a relationship references an existing person or place.
   */
  async findExistingEntityByName(
    userId: string,
    name: string
  ): Promise<MemoryEntityRecord | null> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to lookup memory entity");
    }
    const { lookupKeys } = extractGenericNameVariants(name);
    if (lookupKeys.length === 0) return null;

    const { MemoryEntityModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEntityModel"
    );
    const tenantUserId = castUserId(userId);
    const matches = await MemoryEntityModel.find({
      userId: tenantUserId,
      redirectToEntityId: null,
      $or: [{ normalizedName: { $in: lookupKeys } }, { aliases: { $in: lookupKeys } }],
    }).lean();

    if (matches.length !== 1) {
      return null;
    }

    const updated = await MemoryEntityModel.findOneAndUpdate(
      { userId: tenantUserId, entityId: matches[0].entityId },
      {
        $inc: { mentionCount: 1 },
        $set: { lastSeenAt: new Date() },
      },
      { new: true }
    ).lean();

    return mapEntityDoc(updated || matches[0]);
  }

  /**
   * Non-destructively merges sourceEntityId into targetEntityId, cleaning up any
   * resulting self-loops, duplicate active edges, and stale entityIds references.
   */
  async mergeEntities(
    userId: string,
    sourceEntityId: string,
    targetEntityId: string
  ): Promise<boolean> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to merge memory entities");
    }
    if (!sourceEntityId || !targetEntityId || sourceEntityId === targetEntityId) {
      return false;
    }

    const res = await this.resolveAmbiguousEntity(userId, sourceEntityId, {
      decision: "merge_into",
      targetEntityId,
    });
    if (!res.resolved) {
      return false;
    }

    const [{ MemoryEdgeModel }, { PersonalMemory }] = await Promise.all([
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/PersonalMemory"),
    ]);
    const tenantUserId = castUserId(userId);

    // Remove self-loops and stale sourceEntityId references on PersonalMemory
    await Promise.all([
      MemoryEdgeModel.deleteMany({
        userId: tenantUserId,
        fromEntityId: targetEntityId,
        toEntityId: targetEntityId,
      }),
      PersonalMemory.updateMany(
        {
          userId: tenantUserId,
          $or: [{ entityIds: sourceEntityId }, { relatedEntityIds: sourceEntityId }],
        },
        { $pull: { entityIds: sourceEntityId, relatedEntityIds: sourceEntityId } }
      ),
    ]);

    // Deduplicate identical active edges touching targetEntityId
    const activeEdges = await MemoryEdgeModel.find({
      userId: tenantUserId,
      lifecycleStatus: "active",
      validTo: null,
      txTo: null,
      $or: [{ fromEntityId: targetEntityId }, { toEntityId: targetEntityId }],
    })
      .sort({ txFrom: 1, edgeId: 1 })
      .lean();

    const seen = new Map<string, any>();
    const dupEdgeIds: string[] = [];
    for (const edge of activeEdges as any[]) {
      const a = edge.fromEntityId < edge.toEntityId ? edge.fromEntityId : edge.toEntityId;
      const b = edge.fromEntityId < edge.toEntityId ? edge.toEntityId : edge.fromEntityId;
      const normLabel = String(edge.label || "").trim().toLowerCase();
      const key = `${a}::${b}::${normLabel || edge.relationType}`;
      const kept = seen.get(key);
      if (!kept) {
        seen.set(key, edge);
      } else {
        dupEdgeIds.push(edge.edgeId);
        const extraMemIds = Array.isArray(edge.sourceMemoryIds) ? edge.sourceMemoryIds : [];
        if (extraMemIds.length > 0) {
          await MemoryEdgeModel.updateOne(
            { userId: tenantUserId, edgeId: kept.edgeId },
            { $addToSet: { sourceMemoryIds: { $each: extraMemIds } } }
          );
        }
      }
    }

    if (dupEdgeIds.length > 0) {
      await MemoryEdgeModel.deleteMany({
        userId: tenantUserId,
        edgeId: { $in: dupEdgeIds },
      });
    }

    return true;
  }

  async upsertBitemporalEdge(params: {
    userId: string;
    fromEntityId: string;
    toEntityId: string;
    relationType: string;
    label?: string;
    confidence?: number;
    validFrom?: number;
    validTo?: number | null;
    sourceMemoryId?: string;
    sourceRecordId?: string;
    supersedesPreviousRelation?: boolean;
  }): Promise<MemoryEdgeRecord> {
    if (!params.userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to upsert memory edge");
    }
    const { MemoryEdgeModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEdgeModel"
    );
    const tenantUserId = castUserId(params.userId);
    const nowMs = Date.now();
    const validFromMs = params.validFrom ?? nowMs;
    const newEdgeId = generateId("medge");

    if (params.supersedesPreviousRelation) {
      await MemoryEdgeModel.updateMany(
        {
          userId: tenantUserId,
          fromEntityId: params.fromEntityId,
          toEntityId: params.toEntityId,
          lifecycleStatus: "active",
          validTo: null,
        },
        {
          $set: {
            validTo: new Date(validFromMs),
            txTo: new Date(nowMs),
            lifecycleStatus: "superseded",
            supersededByEdgeId: newEdgeId,
          },
        }
      );
    } else {
      const existingCandidates = await MemoryEdgeModel.find({
        userId: tenantUserId,
        lifecycleStatus: "active",
        validTo: null,
        txTo: null,
        $or: [
          { fromEntityId: params.fromEntityId, toEntityId: params.toEntityId },
          { fromEntityId: params.toEntityId, toEntityId: params.fromEntityId },
        ],
      }).lean();

      const normNewLabel = (params.label || "").trim().toLowerCase();
      const duplicate = (existingCandidates as any[]).find((edge) => {
        const normExisting = String(edge.label || "").trim().toLowerCase();
        if (normNewLabel && normExisting) {
          return normNewLabel === normExisting;
        }
        return edge.relationType === params.relationType && normNewLabel === normExisting;
      });

      if (duplicate) {
        const reinforced = await MemoryEdgeModel.findOneAndUpdate(
          { userId: tenantUserId, edgeId: duplicate.edgeId },
          {
            $max: { confidence: params.confidence ?? 0.85 },
            ...(params.sourceMemoryId
              ? { $addToSet: { sourceMemoryIds: params.sourceMemoryId } }
              : {}),
          },
          { returnDocument: "after" }
        ).lean();
        return mapEdgeDoc(reinforced || duplicate);
      }
    }

    const created = await MemoryEdgeModel.create({
      edgeId: newEdgeId,
      userId: tenantUserId,
      fromEntityId: params.fromEntityId,
      toEntityId: params.toEntityId,
      relationType: params.relationType,
      label: params.label,
      confidence: params.confidence ?? 0.85,
      validFrom: new Date(validFromMs),
      validTo: params.validTo ? new Date(params.validTo) : null,
      txFrom: new Date(nowMs),
      txTo: null,
      sourceMemoryIds: params.sourceMemoryId ? [params.sourceMemoryId] : [],
      sourceRecordId: params.sourceRecordId,
      lifecycleStatus: "active",
    });

    return mapEdgeDoc(created.toObject());
  }

  async getEntityRoleAtTime(
    userId: string,
    fromEntityId: string,
    toEntityId: string,
    asOfMs: number = Date.now()
  ): Promise<MemoryEdgeRecord | null> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to query memory edge");
    }
    const { MemoryEdgeModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEdgeModel"
    );
    const asOfDate = new Date(asOfMs);
    const doc = await MemoryEdgeModel.findOne({
      userId: castUserId(userId),
      fromEntityId,
      toEntityId,
      lifecycleStatus: { $ne: "quarantined" },
      validFrom: { $lte: asOfDate },
      $or: [{ validTo: null }, { validTo: { $gt: asOfDate } }],
    })
      .sort({ validFrom: -1 })
      .lean();

    return doc ? mapEdgeDoc(doc) : null;
  }

  /**
   * Resolves an ambiguous pending-review entity by either confirming it is distinct
   * or non-destructively redirecting/merging it into an existing target entity.
   */
  async resolveAmbiguousEntity(
    userId: string,
    entityId: string,
    action:
      | { decision: "confirm_distinct" }
      | { decision: "merge_into"; targetEntityId: string }
  ): Promise<{ resolved: boolean; entity: MemoryEntityRecord | null }> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId required to resolve memory entity");
    }

    const [
      { MemoryEntityModel },
      { MemoryEdgeModel },
      { PersonalMemory },
    ] = await Promise.all([
      import("../../../../apps/web/server/db/models/MemoryEntityModel"),
      import("../../../../apps/web/server/db/models/MemoryEdgeModel"),
      import("../../../../apps/web/server/db/models/PersonalMemory"),
    ]);

    const tenantUserId = castUserId(userId);
    const source = await MemoryEntityModel.findOne({
      userId: tenantUserId,
      entityId,
    }).lean();

    if (!source) {
      return { resolved: false, entity: null };
    }

    if (action.decision === "confirm_distinct") {
      const updated = await MemoryEntityModel.findOneAndUpdate(
        { userId: tenantUserId, entityId },
        {
          $set: {
            pendingReview: false,
            candidateMergeIds: [],
          },
        },
        { new: true }
      ).lean();
      return {
        resolved: true,
        entity: updated ? mapEntityDoc(updated) : mapEntityDoc(source),
      };
    }

    if (!action.targetEntityId || action.targetEntityId === entityId) {
      throw new Error("A distinct targetEntityId is required to merge entities");
    }

    const target = await MemoryEntityModel.findOne({
      userId: tenantUserId,
      entityId: action.targetEntityId,
      redirectToEntityId: null,
    }).lean();
    if (!target) {
      return { resolved: false, entity: null };
    }

    const extraAliases = Array.from(
      new Set(
        [source.normalizedName, ...(source.aliases || [])]
          .map((a: string) => a?.trim().toLowerCase())
          .filter((a: string) => Boolean(a) && a !== target.normalizedName)
      )
    );

    const updatedTarget = await MemoryEntityModel.findOneAndUpdate(
      { userId: tenantUserId, entityId: target.entityId },
      {
        $inc: { mentionCount: Math.max(1, source.mentionCount || 1) },
        $set: {
          lastSeenAt: new Date(
            Math.max(
              new Date(target.lastSeenAt || 0).getTime(),
              new Date(source.lastSeenAt || 0).getTime()
            )
          ),
        },
        ...(extraAliases.length > 0
          ? { $addToSet: { aliases: { $each: extraAliases } } }
          : {}),
      },
      { new: true }
    ).lean();

    await Promise.all([
      MemoryEntityModel.updateOne(
        { userId: tenantUserId, entityId },
        {
          $set: {
            redirectToEntityId: target.entityId,
            pendingReview: false,
            candidateMergeIds: [],
          },
        }
      ),
      MemoryEdgeModel.updateMany(
        { userId: tenantUserId, fromEntityId: entityId },
        { $set: { fromEntityId: target.entityId } }
      ),
      MemoryEdgeModel.updateMany(
        { userId: tenantUserId, toEntityId: entityId },
        { $set: { toEntityId: target.entityId } }
      ),
      PersonalMemory.updateMany(
        { userId: tenantUserId, entityIds: entityId },
        { $addToSet: { entityIds: target.entityId } }
      ),
      PersonalMemory.updateMany(
        { userId: tenantUserId, relatedEntityIds: entityId },
        { $addToSet: { relatedEntityIds: target.entityId } }
      ),
    ]);

    return {
      resolved: true,
      entity: updatedTarget ? mapEntityDoc(updatedTarget) : mapEntityDoc(target),
    };
  }
}
