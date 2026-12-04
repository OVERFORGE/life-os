import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { PersonalMemory } from "@/server/db/models/PersonalMemory";
import { MemoryEntityModel } from "@/server/db/models/MemoryEntityModel";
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

    const [pendingMemoryDocs, ambiguousEntityDocs, activeEntities] = await Promise.all([
      PersonalMemory.find({
        userId: tenantUserId,
        lifecycleStatus: "quarantined",
      })
        .select("-embedding -embedding384")
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      MemoryEntityModel.find({
        userId: tenantUserId,
        redirectToEntityId: null,
        pendingReview: true,
      })
        .sort({ lastSeenAt: -1 })
        .limit(30)
        .lean(),
      MemoryEntityModel.find({
        userId: tenantUserId,
        redirectToEntityId: null,
        pendingReview: { $ne: true },
      })
        .select("entityId kind displayName normalizedName summary mentionCount")
        .lean(),
    ]);

    const ambiguousEntities = (ambiguousEntityDocs as any[]).map((entity) => {
      const candidates = (activeEntities as any[])
        .filter(
          (other) =>
            other.entityId !== entity.entityId &&
            other.kind === entity.kind &&
            ((entity.candidateMergeIds || []).includes(other.entityId) ||
              other.normalizedName.includes(entity.normalizedName) ||
              entity.normalizedName.includes(other.normalizedName))
        )
        .slice(0, 5)
        .map((c) => ({
          entityId: c.entityId,
          displayName: c.displayName,
          summary: c.summary,
          mentionCount: c.mentionCount ?? 1,
        }));

      return {
        entityId: entity.entityId,
        kind: entity.kind,
        displayName: entity.displayName,
        summary: entity.summary,
        mentionCount: entity.mentionCount ?? 1,
        candidates,
      };
    });

    return apiSuccess({
      pendingMemories: pendingMemoryDocs.map(sanitizeLeanMemoryForApi),
      ambiguousEntities,
    });
  } catch (err: any) {
    console.error("GET /api/memory/review error:", err);
    return apiError(err.message || "Failed to load review inbox", "INTERNAL_ERROR", 500);
  }
}
