import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { KernelCapabilityService } from "@life-os/execution-kernel";

const ALLOWED_COMMANDS = new Set(["play", "pause", "resume", "next", "previous"]);

export async function POST(req: NextRequest) {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id as string | undefined;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const command = String(body?.command || "").toLowerCase().trim();
  if (!ALLOWED_COMMANDS.has(command)) {
    return NextResponse.json({ error: "Unsupported playback command" }, { status: 400 });
  }

  await connectDB();

  const proposal: any = {
    id: `act_spotify_${crypto.randomUUID()}`,
    domain: "wellness",
    actionType: "external_capability_action",
    rationale: `Spotify playback control: ${command}`,
    reversibility: "atomic_single_doc",
    idempotencyKey: `spotify_ui_${userId}_${command}_${Date.now()}`,
    payload: {
      capabilityURN: "wellness.media.playback_control",
      providerId: "spotify",
      parameters: {
        command,
        ...(body?.query ? { query: String(body.query) } : {}),
        ...(body?.targetType ? { targetType: String(body.targetType) } : {}),
      },
    },
  };

  const result = await KernelCapabilityService.getInstance().executeAction(userId, proposal);
  if (!result.success) {
    return NextResponse.json(
      { error: result.error || "Spotify playback command failed", result },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true, result: result.data });
}
