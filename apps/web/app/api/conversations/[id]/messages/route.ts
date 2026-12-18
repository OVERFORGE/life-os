import { NextRequest } from "next/server";
import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { Conversation } from "@/server/db/models/Conversation";
import "@/server/db/models/UserProviderConnection";
import { Kernel } from "@life-os/execution-kernel";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/conversations/[id]/messages
 * Primary message endpoint for a specific conversation.
 */
export async function POST(req: NextRequest, props: RouteParams) {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id;

  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const { id: conversationId } = await props.params;
  const {
    message,
    model,
    mode = "general",
    streamFormat,
    requestId: bodyRequestId,
    incognito: bodyIncognito,
    interactionChannel,
    voiceTurnContext,
  } = await req.json();
  const requestId =
    (typeof bodyRequestId === "string" && bodyRequestId.trim()) ||
    req.headers.get("x-request-id") ||
    undefined;

  if (!message) {
    return Response.json({ error: "Message is required" }, { status: 400 });
  }

  // Verify conversation exists and belongs to user (auto-create if missing)
  let conversation = await Conversation.findOne({ conversationId, userId });
  if (!conversation) {
    conversation = await Conversation.create({
      conversationId,
      userId,
      title: bodyIncognito ? "Private Chat" : "Voice Conversation",
      incognito: Boolean(bodyIncognito),
    });
  }
  const isIncognito = Boolean(bodyIncognito ?? (conversation as any)?.incognito);

  // Update lastMessageAt timestamp on conversation
  await Conversation.updateOne(
    { conversationId, userId },
    { $set: { lastMessageAt: new Date() } }
  );

  let userTimezone = req.headers.get("x-timezone") || undefined;
  let userName = (session?.user as any)?.name;
  if (userId) {
    try {
      const { User } = await import("@/server/db/models/User");
      const userDoc = await User.findById(userId).select("name settings").lean();
      if (userDoc) {
        if (!userName && (userDoc as any).name) {
          userName = (userDoc as any).name;
        }
        if (!userTimezone && (userDoc as any).settings?.timezone) {
          userTimezone = (userDoc as any).settings.timezone;
        }
      }
    } catch (_) { }
  }

  // Delegate processing to the execution kernel conversation service
  try {
    const { LifeOSApplication } = await import("@life-os/execution-kernel");
    return await LifeOSApplication.conversation.executeUserRequest({
      userId,
      userName,
      conversationId,
      requestId,
      message,
      model,
      mode,
      incognito: isIncognito,
      interactionChannel: interactionChannel === "voice" ? "voice" : "text",
      voiceTurnContext,
      timezone: userTimezone || "UTC",
      referenceTimeMs: Date.now(),
      abortSignal: req.signal,
      streamFormat: streamFormat || (req.headers.get("accept")?.includes("text/event-stream") ? "events" : "raw"),
    });
  } catch (err: any) {
    console.error("POST /api/conversations/[id]/messages Error:", err);
    return Response.json(
      { error: err.message || "Failed to process message" },
      { status: 500 }
    );
  }
}

