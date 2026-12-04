import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryOwnershipService } from "@life-os/execution-kernel";

export async function GET() {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = (session!.user as any).id;
    await connectDB();
    const stats = await MemoryOwnershipService.getInstance().getUserMemoryStats(userId);
    return apiSuccess(stats);
  } catch (err: any) {
    console.error("GET /api/memory/stats error:", err);
    return apiError(err.message || "Failed to load memory stats", "INTERNAL_ERROR", 500);
  }
}
