import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { removeVoiceModel } from "@/server/voice/voiceModelManager";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAuthSession();
    const isDev = process.env.NODE_ENV !== "production";
    if (!(session?.user as any)?.id && !isDev) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (id !== "stt" && id !== "tts") {
      return NextResponse.json(
        { error: "Invalid model id. Expected 'stt' or 'tts'." },
        { status: 400 }
      );
    }

    const status = await removeVoiceModel(id);
    return NextResponse.json(status);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to remove voice model" },
      { status: 500 }
    );
  }
}
