import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { getVoiceModelsStatus } from "@/server/voice/voiceModelManager";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getAuthSession();
    const isDev = process.env.NODE_ENV !== "production";
    if (!(session?.user as any)?.id && !isDev) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const status = await getVoiceModelsStatus();
    return NextResponse.json(status);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to read voice model status" },
      { status: 500 }
    );
  }
}
