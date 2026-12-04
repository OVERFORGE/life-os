import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryEntityModel } from "@/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "@/server/db/models/MemoryEdgeModel";
import { MemoryGraphProjectionService } from "@life-os/execution-kernel";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    await connectDB();

    const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : userId;

    const url = new URL(req.url);
    const mode = url.searchParams.get("mode") || "focal";
    const requestedFocalId = url.searchParams.get("focalEntityId") || undefined;
    const hopsParam = Number(url.searchParams.get("hops") || 1);
    const hops: 1 | 2 = hopsParam >= 2 ? 2 : 1;
    const asOfParam = url.searchParams.get("asOf");
    const includePast = url.searchParams.get("includePast") === "true";

    const asOfMs = asOfParam
      ? Number(asOfParam) || Date.parse(asOfParam) || Date.now()
      : Date.now();

    const availableEntities = await MemoryEntityModel.find({
      userId: tenantUserId,
      redirectToEntityId: null,
    })
      .sort({ mentionCount: -1, lastSeenAt: -1 })
      .limit(50)
      .select("entityId kind displayName summary mentionCount")
      .lean();

    const focalEntityId =
      requestedFocalId || (availableEntities[0] as any)?.entityId || undefined;

    if (mode === "all") {
      const entityList = (availableEntities as any[]).slice(0, 40);
      const entityIds = entityList.map((e) => e.entityId);
      const edgeFilter: Record<string, any> = {
        userId: tenantUserId,
        fromEntityId: { $in: entityIds },
        toEntityId: { $in: entityIds },
        txTo: null,
      };
      if (!includePast) {
        edgeFilter.lifecycleStatus = { $in: ["active", "disputed"] };
        edgeFilter.$or = [{ validTo: null }, { validTo: { $gt: asOfMs } }];
      }
      const rawEdges =
        entityIds.length > 0
          ? await MemoryEdgeModel.find(edgeFilter)
              .sort({ validFrom: -1 })
              .limit(120)
              .lean()
          : [];

      return apiSuccess({
        focalEntityId: focalEntityId || null,
        hops,
        asOfMs,
        includePast,
        nodes: entityList.map((e) => ({
          entityId: e.entityId,
          kind: e.kind,
          displayName: e.displayName,
          summary: e.summary,
          mentionCount: e.mentionCount ?? 1,
        })),
        edges: (rawEdges as any[]).map((edge) => ({
          edgeId: edge.edgeId,
          fromEntityId: edge.fromEntityId,
          toEntityId: edge.toEntityId,
          relationType: edge.relationType,
          label: edge.label,
          lifecycleStatus: edge.lifecycleStatus,
          validFrom: edge.validFrom,
          validTo: edge.validTo ?? null,
          confidence: edge.confidence ?? 0.8,
        })),
        availableEntities: entityList.map((e) => ({
          entityId: e.entityId,
          kind: e.kind,
          displayName: e.displayName,
          mentionCount: e.mentionCount ?? 1,
        })),
      });
    }

    const graph = await MemoryGraphProjectionService.getInstance().getEgoGraph(userId, {
      focalEntityId,
      hops,
      asOfMs,
      includeHistoricalEdges: includePast,
    });

    return apiSuccess({
      focalEntityId: graph.focalEntityId || focalEntityId || null,
      hops,
      asOfMs,
      includePast,
      nodes: graph.nodes.slice(0, 19),
      edges: graph.edges,
      availableEntities: (availableEntities as any[]).map((e) => ({
        entityId: e.entityId,
        kind: e.kind,
        displayName: e.displayName,
        mentionCount: e.mentionCount ?? 1,
      })),
    });
  } catch (err: any) {
    console.error("GET /api/memory/graph error:", err);
    return apiError(err.message || "Failed to load connection map", "INTERNAL_ERROR", 500);
  }
}
