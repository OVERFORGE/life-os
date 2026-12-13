import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import Groq from "groq-sdk";
import { isSttReady, transcribeLocal } from "@/server/voice/localVoiceRuntime";

export const dynamic = "force-dynamic";

function cleanTranscript(rawText: string): string {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return "";
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("(") && trimmed.endsWith(")"))
  ) {
    return "";
  }
  return trimmed;
}

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_AUDIO_EXT = /\.(wav|mp3|mpeg|mp4|m4a|webm|ogg|aac)$/i;

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return NextResponse.json(
        { error: "Unauthorized. Please log in to transcribe voice." },
        { status: 401 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const engineParam = String(formData.get("engine") || new URL(req.url).searchParams.get("engine") || "auto");

    if (!file || file.size === 0) {
      return NextResponse.json({ error: "No audio file provided or audio file is empty" }, { status: 400 });
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "Audio file exceeds 10 MB limit" }, { status: 413 });
    }
    const validType = (file.type && file.type.startsWith("audio/")) || ALLOWED_AUDIO_EXT.test(file.name || "");
    if (!validType) {
      return NextResponse.json({ error: "Unsupported audio format" }, { status: 400 });
    }

    const t0 = Date.now();
    const isWavFile = file.type.includes("wav") || file.name.toLowerCase().endsWith(".wav");

    // 1. Prefer warm local Whisper Large-v3-Turbo Q5_0 when installed and audio is WAV
    if (engineParam !== "cloud" && isWavFile && isSttReady()) {
      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        const localRaw = await transcribeLocal(buffer);
        const text = cleanTranscript(localRaw);
        const durationMs = Date.now() - t0;
        console.log(`[VOICE_TRANSCRIBE] Local Whisper completed in ${durationMs}ms (chars=${text.length})`);
        return NextResponse.json(
          { text, durationMs, engine: "local" },
          { headers: { "x-lifeos-voice-engine": "local" } }
        );
      } catch (localErr: any) {
        console.warn("[VOICE_TRANSCRIBE] Local STT failed, falling back to cloud:", localErr?.message || localErr);
      }
    }

    // 2. Cloud fallback via Groq Whisper Large-v3-Turbo
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Local STT is not installed and GROQ_API_KEY is not configured." },
        { status: 500 }
      );
    }

    const groq = new Groq({ apiKey });
    console.log(`[VOICE_TRANSCRIBE] Cloud Whisper ingesting audio (${file.size} bytes, type: ${file.type || "unknown"})`);

    const transcription = await groq.audio.transcriptions.create({
      file,
      model: process.env.WHISPER_MODEL || "whisper-large-v3-turbo",
      response_format: "json",
      language: "en",
      temperature: 0,
      prompt: "LifeOS AI assistant conversation between user and Aven.",
    });

    const durationMs = Date.now() - t0;
    const text = cleanTranscript(transcription.text || "");
    console.log(`[VOICE_TRANSCRIBE] Cloud Whisper completed in ${durationMs}ms (chars=${text.length})`);

    return NextResponse.json(
      { text, durationMs, engine: "cloud" },
      { headers: { "x-lifeos-voice-engine": "cloud" } }
    );
  } catch (error: any) {
    console.warn("[VOICE_TRANSCRIBE_ERROR]:", error?.message || error);
    return NextResponse.json({
      text: "",
      durationMs: 0,
      error: error?.message || "Audio processing failed",
    });
  }
}

