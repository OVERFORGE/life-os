import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { LifeOSApplication } from "@life-os/execution-kernel";
import { apiSuccess, apiError } from "@/lib/apiResponse";

export async function GET() {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const learningDTO = await LifeOSApplication.learning.getLearningForUser(String(userId));
    return apiSuccess(learningDTO);
  } catch (err: any) {
    console.error("GET /api/learning Error:", err);
    return apiError(err.message || "Failed to fetch learning DTO", "INTERNAL_ERROR", 500);
  }
}
