import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryRepository, PersonalMemoryRecord, MemoryOwnershipService } from "@life-os/execution-kernel";
import { PatchMemorySchema, sanitizeMemoryForApi } from "../memoryApiHelpers";

interface RouteContext {
  params: Promise<{
    id: string;
  }>;
}

export async function GET(req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    const { id } = await context.params;
    await connectDB();

    const repo = MemoryRepository.getInstance();
    const memory = await repo.getById(id, userId);

    if (!memory) {
      return apiError("Memory not found or access denied", "NOT_FOUND", 404);
    }

    return apiSuccess(sanitizeMemoryForApi(memory));
  } catch (err: any) {
    console.error("GET /api/memory/[id] error:", err);
    return apiError(err.message || "Failed to fetch memory", "INTERNAL_ERROR", 500);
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
    const parsed = PatchMemorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid or disallowed update field",
        "BAD_REQUEST",
        400
      );
    }

    const updates: Partial<PersonalMemoryRecord> = {
      ...(parsed.data.content !== undefined ? { content: parsed.data.content } : {}),
      ...(parsed.data.summary !== undefined ? { summary: parsed.data.summary } : {}),
      ...(parsed.data.domain !== undefined ? { domain: parsed.data.domain } : {}),
      ...(parsed.data.memoryType !== undefined ? { memoryType: parsed.data.memoryType } : {}),
      ...(parsed.data.isArchived !== undefined ? { isArchived: parsed.data.isArchived } : {}),
      ...(parsed.data.validFrom !== undefined
        ? { validFrom: typeof parsed.data.validFrom === "string" ? Date.parse(parsed.data.validFrom) : parsed.data.validFrom }
        : {}),
      ...(parsed.data.validTo !== undefined
        ? {
          validTo:
            parsed.data.validTo === null
              ? null
              : typeof parsed.data.validTo === "string"
                ? Date.parse(parsed.data.validTo)
                : parsed.data.validTo,
        }
        : {}),
    };

    const repo = MemoryRepository.getInstance();
    const updated = await repo.update(id, userId, updates);
    if (!updated) {
      return apiError("Memory not found or update unauthorized", "NOT_FOUND", 404);
    }

    return apiSuccess(sanitizeMemoryForApi(updated));
  } catch (err: any) {
    console.error("PATCH /api/memory/[id] error:", err);
    return apiError(err.message || "Failed to update memory", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = (session!.user as any).id;
    const { id } = await context.params;
    await connectDB();

    const mode = new URL(req.url).searchParams.get("mode");
    if (mode === "hard") {
      const hardRes = await MemoryOwnershipService.getInstance().hardDeleteMemory(userId, id, {
        deleteOrphanSource: true,
      });
      if (!hardRes.deleted) {
        return apiError("Memory not found or delete unauthorized", "NOT_FOUND", 404);
      }
      return apiSuccess({
        mode: "hard",
        id,
        ...hardRes,
      });
    }

    const repo = MemoryRepository.getInstance();
    const success = await repo.archive(id, userId);

    if (!success) {
      return apiError("Memory not found or delete unauthorized", "NOT_FOUND", 404);
    }

    return apiSuccess({
      archived: true,
      id,
      message: "Memory successfully archived and excluded from future retrieval.",
    });
  } catch (err: any) {
    console.error("DELETE /api/memory/[id] error:", err);
    return apiError(err.message || "Failed to archive memory", "INTERNAL_ERROR", 500);
  }
}
