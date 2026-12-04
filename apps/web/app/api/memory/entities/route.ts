import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryEntityModel } from "@/server/db/models/MemoryEntityModel";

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
    const kind = url.searchParams.get("kind");
    const q = url.searchParams.get("q")?.trim();
    const pendingReviewOnly = url.searchParams.get("pendingReview") === "true";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 100);

    const filter: Record<string, any> = {
      userId: tenantUserId,
      redirectToEntityId: null,
    };
    if (kind) filter.kind = kind;
    if (pendingReviewOnly) filter.pendingReview = true;
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { displayName: { $regex: escaped, $options: "i" } },
        { aliases: { $regex: escaped, $options: "i" } },
        { summary: { $regex: escaped, $options: "i" } },
      ];
    }

    const entities = await MemoryEntityModel.find(filter)
      .sort({ mentionCount: -1, lastSeenAt: -1 })
      .limit(limit)
      .lean();

    return apiSuccess({
      count: entities.length,
      entities: (entities as any[]).map((e) => ({
        entityId: e.entityId,
        kind: e.kind,
        displayName: e.displayName,
        aliases: e.aliases || [],
        summary: e.summary,
        pendingReview: Boolean(e.pendingReview),
        candidateMergeIds: e.candidateMergeIds || [],
        mentionCount: e.mentionCount ?? 1,
        firstSeenAt: e.firstSeenAt,
        lastSeenAt: e.lastSeenAt,
      })),
    });
  } catch (err: any) {
    console.error("GET /api/memory/entities error:", err);
    return apiError(err.message || "Failed to load people and projects", "INTERNAL_ERROR", 500);
  }
}
