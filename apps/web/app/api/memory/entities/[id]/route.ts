import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryEntityModel } from "@/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "@/server/db/models/MemoryEdgeModel";
import { PersonalMemory } from "@/server/db/models/PersonalMemory";
import { MemoryEntityResolverService } from "@life-os/execution-kernel";
import { EntityResolveSchema, sanitizeLeanMemoryForApi } from "../../memoryApiHelpers";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { id } = await context.params;
    await connectDB();

    const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : userId;

    const entity = await MemoryEntityModel.findOne({
      userId: tenantUserId,
      entityId: id,
    }).lean();

    if (!entity) {
      return apiError("Person or project not found", "NOT_FOUND", 404);
    }

    const [edges, linkedMemories] = await Promise.all([
      MemoryEdgeModel.find({
        userId: tenantUserId,
        lifecycleStatus: { $ne: "quarantined" },
        $or: [{ fromEntityId: id }, { toEntityId: id }],
      })
        .sort({ validFrom: -1 })
        .limit(100)
        .lean(),
      PersonalMemory.find({
        userId: tenantUserId,
        lifecycleStatus: { $ne: "quarantined" },
        $or: [
          { entityIds: id },
          { relatedEntityIds: id },
          {
            content: {
              $regex: String((entity as any).displayName || "").replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
              ),
              $options: "i",
            },
          },
        ],
      })
        .select("-embedding -embedding384")
        .sort({ lastObservedAt: -1, createdAt: -1 })
        .limit(40)
        .lean(),
    ]);

    const relatedEntityIds = Array.from(
      new Set(
        (edges as any[])
          .flatMap((e) => [e.fromEntityId, e.toEntityId])
          .filter((eid) => eid && eid !== id)
      )
    );

    const relatedEntities =
      relatedEntityIds.length > 0
        ? await MemoryEntityModel.find({
            userId: tenantUserId,
            entityId: { $in: relatedEntityIds },
          })
            .select("entityId kind displayName summary")
            .lean()
        : [];

    const entityLookup = new Map(
      (relatedEntities as any[]).map((re) => [
        re.entityId,
        {
          entityId: re.entityId,
          kind: re.kind,
          displayName: re.displayName,
          summary: re.summary,
        },
      ])
    );

    return apiSuccess({
      entity: {
        entityId: (entity as any).entityId,
        kind: (entity as any).kind,
        displayName: (entity as any).displayName,
        aliases: (entity as any).aliases || [],
        summary: (entity as any).summary,
        pendingReview: Boolean((entity as any).pendingReview),
        redirectToEntityId: (entity as any).redirectToEntityId ?? null,
        mentionCount: (entity as any).mentionCount ?? 1,
        firstSeenAt: (entity as any).firstSeenAt,
        lastSeenAt: (entity as any).lastSeenAt,
      },
      relationships: (edges as any[]).map((edge) => {
        const isOutgoing = edge.fromEntityId === id;
        const counterpartId = isOutgoing ? edge.toEntityId : edge.fromEntityId;
        const counterpart = entityLookup.get(counterpartId);
        return {
          edgeId: edge.edgeId,
          direction: isOutgoing ? "outgoing" : "incoming",
          relationType: edge.relationType,
          label: edge.label,
          lifecycleStatus: edge.lifecycleStatus,
          validFrom: edge.validFrom,
          validTo: edge.validTo,
          counterpartId,
          counterpartName: counterpart?.displayName || counterpartId,
          counterpartKind: counterpart?.kind || "topic",
        };
      }),
      memories: linkedMemories.map(sanitizeLeanMemoryForApi),
    });
  } catch (err: any) {
    console.error("GET /api/memory/entities/[id] error:", err);
    return apiError(err.message || "Failed to load dossier", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { id } = await context.params;
    await connectDB();

    const rawBody = await req.json();
    const parsed = EntityResolveSchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid resolution payload",
        "BAD_REQUEST",
        400
      );
    }

    const result = await MemoryEntityResolverService.getInstance().resolveAmbiguousEntity(
      userId,
      id,
      parsed.data.decision === "confirm_distinct"
        ? { decision: "confirm_distinct" }
        : { decision: "merge_into", targetEntityId: parsed.data.targetEntityId! }
    );

    if (!result.resolved) {
      return apiError("Entity not found", "NOT_FOUND", 404);
    }

    return apiSuccess(result);
  } catch (err: any) {
    console.error("PATCH /api/memory/entities/[id] error:", err);
    return apiError(err.message || "Failed to resolve entity", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(_req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { id } = await context.params;
    await connectDB();

    const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : userId;

    const entity = await MemoryEntityModel.findOne({
      userId: tenantUserId,
      entityId: id,
    }).lean();

    if (!entity) {
      return apiError("Person or project not found", "NOT_FOUND", 404);
    }

    if (String((entity as any).normalizedName || "").toLowerCase() === "me") {
      return apiError("Cannot remove your own profile node", "BAD_REQUEST", 400);
    }

    const [, edgeRes] = await Promise.all([
      MemoryEntityModel.deleteOne({ userId: tenantUserId, entityId: id }),
      MemoryEdgeModel.deleteMany({
        userId: tenantUserId,
        $or: [{ fromEntityId: id }, { toEntityId: id }],
      }),
      PersonalMemory.updateMany(
        {
          userId: tenantUserId,
          $or: [{ entityIds: id }, { relatedEntityIds: id }],
        },
        { $pull: { entityIds: id, relatedEntityIds: id } }
      ),
    ]);

    return apiSuccess({
      deleted: true,
      entityId: id,
      removedEdges: edgeRes.deletedCount || 0,
    });
  } catch (err: any) {
    console.error("DELETE /api/memory/entities/[id] error:", err);
    return apiError(err.message || "Failed to remove entity", "INTERNAL_ERROR", 500);
  }
}
