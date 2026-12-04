import mongoose from "mongoose";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { PersonalMemory } from "@/server/db/models/PersonalMemory";
import {
  MemoryRepository,
  MemoryDomain,
  MemoryType,
  MemoryFormationPipeline,
} from "@life-os/execution-kernel";
import { PostMemorySchema, sanitizeLeanMemoryForApi, sanitizeMemoryForApi } from "./memoryApiHelpers";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    await connectDB();

    const url = new URL(req.url);
    const domain = url.searchParams.get("domain") as MemoryDomain | null;
    const memoryType = url.searchParams.get("type") as MemoryType | null;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const searchQuery = url.searchParams.get("search");

    const repo = MemoryRepository.getInstance();

    if (searchQuery) {
      const searchResults = await repo.search({
        userId,
        queryText: searchQuery,
        domain: domain || undefined,
        memoryType: memoryType || undefined,
        includeArchived,
        limit: 20,
      });
      return apiSuccess({
        count: searchResults.length,
        memories: searchResults.map((r) => ({
          ...sanitizeMemoryForApi(r.memory),
          searchScore: r.finalScore,
          explanation: r.explanation,
        })),
      });
    }

    const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : userId;

    const filter: Record<string, any> = {
      userId: tenantUserId,
      lifecycleStatus: { $nin: ["quarantined", "superseded"] },
    };
    if (!includeArchived) {
      filter.isArchived = { $ne: true };
    }
    if (domain) filter.domain = domain;
    if (memoryType) filter.memoryType = memoryType;

    const docs = await PersonalMemory.find(filter)
      .select("-embedding -embedding384")
      .sort({ lastReinforcedAt: -1, createdAt: -1 })
      .limit(100)
      .lean();

    return apiSuccess({
      count: docs.length,
      memories: docs.map(sanitizeLeanMemoryForApi),
    });
  } catch (err: any) {
    console.error("GET /api/memory error:", err);
    return apiError(err.message || "Failed to retrieve memories", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    await connectDB();

    const rawBody = await req.json();
    const parsed = PostMemorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid memory payload", "BAD_REQUEST", 400);
    }

    const { content, summary, domain, memoryType, slotKey } = parsed.data;

    // User explicitly adding/correcting memory (epistemic source = explicit_user_statement)
    const pipeline = MemoryFormationPipeline.getInstance();
    const result = await pipeline.processConversationTurn({
      userId,
      userMessage: content,
      domainHint: domain,
      explicitMemory: {
        content,
        summary,
        domain,
        memoryType,
        ...(slotKey ? { slotKey } : {}),
      } as any,
    });

    return apiSuccess(result, 201);
  } catch (err: any) {
    console.error("POST /api/memory error:", err);
    return apiError(err.message || "Failed to create memory", "INTERNAL_ERROR", 500);
  }
}
