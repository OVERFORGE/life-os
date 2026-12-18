import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { LifeOSApplication } from "@life-os/execution-kernel";
import { apiSuccess, apiError } from "@/lib/apiResponse";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    const userId = (session!.user as any).id;
    const { searchParams } = new URL(req.url);
    const conversationId = searchParams.get("conversationId") || "default";

    await connectDB();

    const conversationDTO = await LifeOSApplication.conversation.getConversation(conversationId, userId);
    return apiSuccess(conversationDTO);
  } catch (err: any) {
    console.error("GET /api/conversation Error:", err);
    return apiError(err.message || "Failed to fetch conversation DTO", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    let userName = (session?.user as any)?.name;

    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!userName && userId) {
      try {
        const { User } = await import("@/server/db/models/User");
        const user = await User.findById(userId).select("name").lean();
        if (user && (user as any).name) {
          userName = (user as any).name;
        }
      } catch (_) { }
    }

    const body = await req.json();
    const {
      message,
      conversationId,
      model,
      mode = "general",
      streamFormat,
      surfaceContext,
      incognito,
      interactionChannel,
      voiceTurnContext,
      requestId: bodyRequestId,
    } = body;
    const requestId =
      (typeof bodyRequestId === "string" && bodyRequestId.trim()) ||
      req.headers.get("x-request-id") ||
      undefined;

    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return apiError("Message string is required", "BAD_REQUEST", 400);
    }

    await connectDB();

    let userTimezone = body.timezone || req.headers.get("x-timezone") || undefined;
    if (userId) {
      try {
        const { User } = await import("@/server/db/models/User");
        const user = await User.findById(userId).select("name settings").lean();
        if (user) {
          if (!userName && (user as any).name) {
            userName = (user as any).name;
          }
          if (!userTimezone && (user as any).settings?.timezone) {
            userTimezone = (user as any).settings.timezone;
          } else if (userTimezone && !(user as any).settings?.timezone) {
            await User.updateOne({ _id: userId }, { $set: { "settings.timezone": userTimezone } });
          }
        }
      } catch (_) { }
    }

    // Stream execution response directly from LifeOSApplication.conversation
    return await LifeOSApplication.conversation.executeUserRequest({
      userId,
      userName,
      conversationId: typeof conversationId === "string" && conversationId.trim() ? conversationId.trim() : undefined,
      requestId,
      message,
      model,
      mode,
      surfaceContext,
      incognito: typeof incognito === "boolean" ? incognito : undefined,
      interactionChannel: interactionChannel === "voice" ? "voice" : "text",
      voiceTurnContext,
      timezone: userTimezone || "UTC",
      referenceTimeMs: Date.now(),
      abortSignal: req.signal,
      streamFormat: streamFormat || (req.headers.get("accept")?.includes("text/event-stream") ? "events" : "raw"),
    });
  } catch (err: any) {
    console.error("POST /api/conversation Error:", err);
    return apiError(err.message || "Failed to execute conversation request", "INTERNAL_ERROR", 500);
  }
}