import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { PersonalMemory } from "@/server/db/models/PersonalMemory";
import { CoreMemoryBlockModel } from "@/server/db/models/CoreMemoryBlockModel";
import { MemoryEntityModel } from "@/server/db/models/MemoryEntityModel";
import { MemoryOwnershipService } from "@life-os/execution-kernel";
import { sanitizeLeanMemoryForApi } from "../memoryApiHelpers";

export async function GET() {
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

    const [
      stats,
      coreBlocks,
      quarantinedCount,
      ambiguousEntityCount,
      recentHighlightDocs,
      topPeople,
      topProjects,
    ] = await Promise.all([
      MemoryOwnershipService.getInstance().getUserMemoryStats(userId),
      CoreMemoryBlockModel.find({ userId: tenantUserId })
        .sort({ updatedAt: -1 })
        .lean(),
      PersonalMemory.countDocuments({
        userId: tenantUserId,
        lifecycleStatus: "quarantined",
      }),
      MemoryEntityModel.countDocuments({
        userId: tenantUserId,
        redirectToEntityId: null,
        pendingReview: true,
      }),
      PersonalMemory.find({
        userId: tenantUserId,
        isArchived: { $ne: true },
        lifecycleStatus: { $nin: ["quarantined", "superseded"] },
      })
        .select("-embedding -embedding384")
        .sort({ lastObservedAt: -1, createdAt: -1 })
        .limit(8)
        .lean(),
      MemoryEntityModel.find({
        userId: tenantUserId,
        kind: "person",
        redirectToEntityId: null,
        normalizedName: { $ne: "me" },
      })
        .sort({ mentionCount: -1, lastSeenAt: -1 })
        .limit(12)
        .lean(),
      MemoryEntityModel.find({
        userId: tenantUserId,
        kind: "project",
        redirectToEntityId: null,
      })
        .sort({ mentionCount: -1, lastSeenAt: -1 })
        .limit(12)
        .lean(),
    ]);

    return apiSuccess({
      stats,
      coreBlocks: (coreBlocks as any[]).map((b) => ({
        blockId: b.blockId || String(b._id),
        blockKey: b.blockKey,
        title: b.title,
        content: b.content,
        updatedAt: b.updatedAt,
      })),
      reviewCount: quarantinedCount + ambiguousEntityCount,
      quarantinedCount,
      ambiguousEntityCount,
      recentHighlights: recentHighlightDocs.map(sanitizeLeanMemoryForApi),
      topPeople: (topPeople as any[]).map((e) => ({
        entityId: e.entityId,
        kind: e.kind,
        displayName: e.displayName,
        summary: e.summary,
        mentionCount: e.mentionCount ?? 1,
        lastSeenAt: e.lastSeenAt,
      })),
      topProjects: (topProjects as any[]).map((e) => ({
        entityId: e.entityId,
        kind: e.kind,
        displayName: e.displayName,
        summary: e.summary,
        mentionCount: e.mentionCount ?? 1,
        lastSeenAt: e.lastSeenAt,
      })),
    });
  } catch (err: any) {
    console.error("GET /api/memory/overview error:", err);
    return apiError(err.message || "Failed to load memory overview", "INTERNAL_ERROR", 500);
  }
}
