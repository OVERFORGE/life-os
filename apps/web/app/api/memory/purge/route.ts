import { z } from "zod";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { MemoryOwnershipService } from "@life-os/execution-kernel";

const PurgeSchema = z
  .object({
    confirm: z.literal(true),
    includeConversations: z.boolean().optional(),
  })
  .strict();

export async function DELETE(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const body = await req.json().catch(() => null);
    const parsed = PurgeSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("Confirmation { confirm: true } is required", "BAD_REQUEST", 400);
    }

    const userId = (session!.user as any).id;
    await connectDB();
    const result = await MemoryOwnershipService.getInstance().purgeAllUserMemory(userId, {
      includeConversations: parsed.data.includeConversations,
    });

    return apiSuccess(result);
  } catch (err: any) {
    console.error("DELETE /api/memory/purge error:", err);
    return apiError(err.message || "Failed to purge personal memory", "INTERNAL_ERROR", 500);
  }
}
