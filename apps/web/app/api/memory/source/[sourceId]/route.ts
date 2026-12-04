import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemorySourceRecord } from "@/server/db/models/MemorySourceRecord";
import { MemoryOwnershipService } from "@life-os/execution-kernel";

interface RouteContext {
  params: Promise<{ sourceId: string }>;
}

export async function GET(_req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { sourceId } = await context.params;
    await connectDB();

    const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : userId;

    const record = await MemorySourceRecord.findOne({
      sourceRecordId: sourceId,
      userId: tenantUserId,
    }).lean();

    if (!record || record.isRedacted) {
      return apiError("Source record not found", "NOT_FOUND", 404);
    }

    return apiSuccess({
      sourceRecordId: record.sourceRecordId,
      sourceKind: record.sourceKind,
      sourceRefId: record.sourceRefId,
      conversationId: record.conversationId,
      excerpt: record.excerpt,
      occurredAt: record.occurredAt,
      learnedAt: record.learnedAt,
      privacyTier: record.privacyTier,
    });
  } catch (err: any) {
    console.error("GET /api/memory/source/[sourceId] error:", err);
    return apiError(err.message || "Failed to load source evidence", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(_req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = (session!.user as any).id;
    const { sourceId } = await context.params;
    await connectDB();

    const result = await MemoryOwnershipService.getInstance().deleteSourceEvidence(
      userId,
      sourceId
    );
    if (!result.redacted) {
      return apiError("Source record not found", "NOT_FOUND", 404);
    }

    return apiSuccess(result);
  } catch (err: any) {
    console.error("DELETE /api/memory/source/[sourceId] error:", err);
    return apiError(err.message || "Failed to delete source evidence", "INTERNAL_ERROR", 500);
  }
}
