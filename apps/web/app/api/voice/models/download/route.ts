import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { startVoiceModelDownload } from "@/server/voice/voiceModelManager";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    const isDev = process.env.NODE_ENV !== "production";
    if (!(session?.user as any)?.id && !isDev) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const target = body?.target;
    if (target !== "stt" && target !== "tts" && target !== "all") {
      return NextResponse.json(
        { error: "Invalid target. Expected 'stt', 'tts', or 'all'." },
        { status: 400 }
      );
    }

    const status = await startVoiceModelDownload(target);
    return NextResponse.json(status, { status: 202 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to start voice model download" },
      { status: 500 }
    );
  }
}
