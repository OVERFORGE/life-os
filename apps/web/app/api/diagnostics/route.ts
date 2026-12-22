import { getAuthSession } from "@/lib/auth";
import { computeRealSystemHealth } from "@life-os/execution-kernel";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const { searchParams } = new URL(req.url);
    const windowHours = Math.min(168, Math.max(1, Number(searchParams.get("windowHours") || 24)));
    const realHealth = await computeRealSystemHealth(windowHours);
    return apiSuccess(realHealth);
  } catch (err: any) {
    console.error("GET /api/diagnostics Error:", err);
    return apiError(err.message || "Failed to fetch diagnostics", "INTERNAL_ERROR", 500);
  }
}
