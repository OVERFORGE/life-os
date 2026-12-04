import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import {
  MemoryTimelineProjectionService,
  MemoryDomain,
} from "@life-os/execution-kernel";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = String((session!.user as any).id);
    await connectDB();

    const url = new URL(req.url);
    const domainParam = url.searchParams.get("domain") as MemoryDomain | null;
    const entityId = url.searchParams.get("entityId") || undefined;
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const includeSuperseded = url.searchParams.get("includeSuperseded") !== "false";
    const limitParam = Number(url.searchParams.get("limit") || 100);

    const fromMs = fromParam ? Number(fromParam) || Date.parse(fromParam) : undefined;
    const toMs = toParam ? Number(toParam) || Date.parse(toParam) : undefined;

    const rawItems = await MemoryTimelineProjectionService.getInstance().getUnifiedTimeline(
      userId,
      {
        domain: domainParam || undefined,
        entityId,
        fromMs: Number.isFinite(fromMs) ? fromMs : undefined,
        toMs: Number.isFinite(toMs) ? toMs : undefined,
        limit: Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 100,
      }
    );

    const items = includeSuperseded
      ? rawItems
      : rawItems.filter((item) => item.lifecycleStatus !== "superseded");

    return apiSuccess({
      count: items.length,
      items,
    });
  } catch (err: any) {
    console.error("GET /api/memory/timeline error:", err);
    return apiError(err.message || "Failed to load memory timeline", "INTERNAL_ERROR", 500);
  }
}
