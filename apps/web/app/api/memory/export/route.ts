import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiError } from "@/lib/apiResponse";
import { MemoryOwnershipService } from "@life-os/execution-kernel";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = (session!.user as any).id;
    const rawFormat = new URL(req.url).searchParams.get("format") || "json";
    const format =
      rawFormat === "jsonl" || rawFormat === "markdown" ? rawFormat : "json";

    await connectDB();
    const exported = await MemoryOwnershipService.getInstance().buildUserMemoryExport(
      userId,
      format
    );

    return new Response(exported.body, {
      status: 200,
      headers: {
        "Content-Type": exported.contentType,
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("GET /api/memory/export error:", err);
    return apiError(err.message || "Failed to export memories", "INTERNAL_ERROR", 500);
  }
}
