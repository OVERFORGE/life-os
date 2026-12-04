import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import {
  MemoryRepository,
  MemoryOwnershipService,
} from "@life-os/execution-kernel";
import { ReviewDecisionSchema, sanitizeMemoryForApi } from "../../memoryApiHelpers";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { id } = await context.params;
    await connectDB();

    const rawBody = await req.json();
    const parsed = ReviewDecisionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid review decision",
        "BAD_REQUEST",
        400
      );
    }

    const repo = MemoryRepository.getInstance();
    const existing = await repo.getById(id, userId);
    if (!existing) {
      return apiError("Memory not found", "NOT_FOUND", 404);
    }

    if (parsed.data.decision === "dismiss") {
      const deleted = await MemoryOwnershipService.getInstance().hardDeleteMemory(
        userId,
        id,
        { deleteOrphanSource: true }
      );
      return apiSuccess({ decision: "dismissed", ...deleted });
    }

    const updated = await repo.update(id, userId, {
      lifecycleStatus: "verified",
      ...(parsed.data.content ? { content: parsed.data.content } : {}),
      ...(parsed.data.summary ? { summary: parsed.data.summary } : {}),
    });

    if (!updated) {
      return apiError("Memory not found", "NOT_FOUND", 404);
    }

    return apiSuccess({
      decision: parsed.data.decision,
      memory: sanitizeMemoryForApi(updated),
    });
  } catch (err: any) {
    console.error("POST /api/memory/review/[id] error:", err);
    return apiError(err.message || "Failed to process review decision", "INTERNAL_ERROR", 500);
  }
}
