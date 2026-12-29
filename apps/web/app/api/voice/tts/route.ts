import { NextRequest } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const dynamic = "force-dynamic";

/**
 * Sanitizes markdown, code blocks, XML tags, and formatting artifacts
 * so the neural voice reads clean, natural conversational English.
 */
function sanitizeForSpeech(rawText: string): string {
  if (!rawText) return "";

  let text = rawText;

  // 1. Remove XML/HTML tags, thinking blocks, DAG artifacts
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  text = text.replace(/<planning>[\s\S]*?<\/planning>/gi, "");
  text = text.replace(/<[^>]+>/g, "");

  // 2. Remove code blocks entirely
  text = text.replace(/```[\s\S]*?```/g, "");

  // 3. Remove inline code backticks
  text = text.replace(/`([^`]+)`/g, "$1");

  // 4. Convert markdown links [title](url) to just title
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // 5. Remove bold and italics formatting (* or _)
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/\*([^*]+)\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/_([^_]+)_/g, "$1");

  // 6. Strip Markdown table structures cleanly so they don't corrupt speech
  text = text.replace(/\|[\s\-:|]+\|/g, " "); // Strip header/divider rows |---|---|
  text = text.replace(/\|/g, ", ");           // Convert cell separators to natural pauses

  // 7. Remove header markers, list bullets, blockquotes
  text = text.replace(/^[#>-]+\s+/gm, "");
  text = text.replace(/^[\s*\-•]+\s*/gm, "");
  text = text.replace(/^\s*\d+\.\s+/gm, "");

  // 8. Remove divider lines (---, ===, ***)
  text = text.replace(/^[-=*]{3,}\s*$/gm, "");

  // 9. Clean up repeated commas and whitespace
  text = text.replace(/,\s*,+/g, ",");
  text = text.replace(/\s+/g, " ").trim();

  return text;
}

import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { isTtsReady, synthesizeLocal } from "@/server/voice/localVoiceRuntime";

const PHONETIC_CACHE_TTL_MS = 5 * 60 * 1000;
const phoneticNameCache = new Map<string, { phoneticName?: string; name?: string; expiresAt: number }>();

/**
 * Universal Phonetic Name Projection
 * Replaces orthographic names with their English phonetic equivalents
 * so British neural voices articulate any cultural name authentically.
 */
function applyPhoneticNames(text: string, customPhoneticName?: string, originalName?: string): string {
  let result = text;

  // 1. Apply user's explicit custom phonetic name preference
  if (customPhoneticName && originalName) {
    const escaped = originalName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(`\\b${escaped}\\b`, "gi"), customPhoneticName);
  }

  // 2. Universal linguistic phonetics for cross-cultural names
  // Ensures natural pronunciation across Slavic, Indian, Gaelic, Arabic, French origins
  const LINGUISTIC_PHONETICS: Record<string, string> = {
    daksh: "Duksh",
    krzysztof: "Kshee-shtoff",
    siobhan: "Shi-vawn",
    niamh: "Neev",
    tariq: "Tah-reek",
    nguyen: "Win",
    xavier: "Zay-vee-er",
    chao: "Ch-ow",
  };

  for (const [key, phonetic] of Object.entries(LINGUISTIC_PHONETICS)) {
    if (!customPhoneticName || !originalName?.toLowerCase().includes(key)) {
      result = result.replace(new RegExp(`\\b${key}\\b`, "gi"), phonetic);
    }
  }

  return result;
}

// Supported high-quality neural voices (Aven Voice - Cloud Edge TTS mapping for all Kokoro presets)
const DEFAULT_VOICE = "en-GB-RyanNeural";
const ALLOWED_VOICES = new Set([
  "en-GB-RyanNeural",
  "en-GB-ThomasNeural",
  "en-US-AndrewNeural",
  "en-US-AvaNeural",
  "en-GB-SoniaNeural",
]);
const KOKORO_TO_EDGE_VOICE: Record<string, string> = {
  bm_george: "en-GB-RyanNeural",
  bm_daniel: "en-GB-ThomasNeural",
  bm_lewis: "en-US-AndrewNeural",
  af_heart: "en-US-AvaNeural",
  af_bella: "en-GB-SoniaNeural",
};

async function handleSynthesize(
  text: string,
  voice?: string,
  rate?: string,
  pitch?: string,
  userPhoneticName?: string,
  userName?: string,
  engine?: string,
  localVoice?: string,
  format?: string
) {
  let cleanText = sanitizeForSpeech(text);

  if (!cleanText) {
    return new Response(JSON.stringify({ error: "Empty or invalid text after sanitization" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Resolve user phonetic preference from short-lived cache or session if not explicitly provided
  let customPhoneticName = userPhoneticName;
  let originalName = userName;

  if (!customPhoneticName) {
    try {
      const session = await getAuthSession();
      const userId = (session?.user as any)?.id;
      if (userId) {
        const cached = phoneticNameCache.get(userId);
        if (cached && cached.expiresAt > Date.now()) {
          customPhoneticName = cached.phoneticName;
          originalName = originalName || cached.name;
        } else {
          await connectDB();
          const { User } = await import("@/server/db/models/User");
          const user = await User.findById(userId).select("name preferences.phoneticName").lean();
          if (user) {
            customPhoneticName = (user as any)?.preferences?.phoneticName;
            originalName = originalName || (user as any)?.name;
            phoneticNameCache.set(userId, {
              phoneticName: customPhoneticName,
              name: (user as any)?.name,
              expiresAt: Date.now() + PHONETIC_CACHE_TTL_MS,
            });
          }
        }
      }
    } catch (_) { }
  }

  cleanText = applyPhoneticNames(cleanText, customPhoneticName, originalName);
  const wantPcm = format === "pcm";

  // 1. Optional ultra-low-latency Deepgram Aura-2 raw 24kHz PCM stream (when DEEPGRAM_API_KEY is configured)
  const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (deepgramKey && engine !== "local" && (wantPcm || engine === "deepgram")) {
    try {
      const isFemale = localVoice === "af_heart" || localVoice === "af_bella" || voice?.includes("Ava") || voice?.includes("Sonia");
      const dgModel = isFemale ? "aura-2-thalia-en" : "aura-2-arcas-en";
      const dgUrl = `https://api.deepgram.com/v1/speak?model=${dgModel}&encoding=linear16&sample_rate=24000&container=none`;
      const dgRes = await fetch(dgUrl, {
        method: "POST",
        headers: {
          Authorization: `Token ${deepgramKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: cleanText }),
      });
      if (dgRes.ok && dgRes.body) {
        return new Response(dgRes.body, {
          status: 200,
          headers: {
            "Content-Type": "audio/pcm; rate=24000; channels=1; encoding=signed-integer; bits=16",
            "Cache-Control": "private, no-store",
            "X-Accel-Buffering": "no",
            "x-lifeos-voice": dgModel,
            "x-lifeos-voice-engine": "cloud",
            "x-lifeos-audio-format": "pcm",
          },
        });
      }
    } catch (dgErr: any) {
      console.warn("[TTS] Deepgram Aura stream failed, falling back to EdgeTTS:", dgErr?.message || dgErr);
    }
  }

  // 2. Prefer warm local Kokoro-82M Q8 ONNX only when explicitly requested (skip on low-latency streaming cloud requests)
  if (!wantPcm && engine !== "cloud" && isTtsReady()) {
    try {
      const { buffer, voice: resolvedLocalVoice } = await synthesizeLocal(cleanText, localVoice || voice);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "audio/wav",
          "Content-Length": String(buffer.length),
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
          "x-lifeos-voice": resolvedLocalVoice,
          "x-lifeos-voice-engine": "local",
          "x-lifeos-audio-format": "wav",
        },
      });
    } catch (localErr: any) {
      console.warn("[TTS] Local Kokoro synthesis failed, falling back to cloud:", localErr?.message || localErr);
    }
  }

  const mappedCloudVoice = (localVoice && KOKORO_TO_EDGE_VOICE[localVoice]) || (voice && KOKORO_TO_EDGE_VOICE[voice]);
  const selectedVoice =
    mappedCloudVoice ||
    (voice && ALLOWED_VOICES.has(voice) ? voice : DEFAULT_VOICE);

  try {
    // Isolated MsEdgeTTS instance per synthesis to prevent concurrent WebSocket collision
    const tts = new MsEdgeTTS();
    await tts.setMetadata(selectedVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

    const { audioStream } = tts.toStream(cleanText, {
      rate: rate || "+6%",
      pitch: pitch || "+0Hz",
    });

    // Stream MP3 chunks immediately as they arrive instead of buffering the entire utterance
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const finish = () => {
          if (closed) return;
          closed = true;
          clearTimeout(stallTimer);
          try { tts.close(); } catch (_) {}
          try { controller.close(); } catch (_) {}
        };
        const fail = (err: any) => {
          if (closed) return;
          closed = true;
          clearTimeout(stallTimer);
          try { tts.close(); } catch (_) {}
          try { controller.error(err); } catch (_) {}
        };
        let stallTimer = setTimeout(() => {
          fail(new Error("TTS stream timed out"));
        }, 10000);

        audioStream.on("data", (chunk: Buffer) => {
          if (closed) return;
          clearTimeout(stallTimer);
          stallTimer = setTimeout(() => fail(new Error("TTS stream stalled")), 10000);
          try {
            controller.enqueue(new Uint8Array(chunk));
          } catch (_) {
            finish();
          }
        });
        audioStream.on("end", finish);
        audioStream.on("error", fail);
      },
      cancel() {
        try { tts.close(); } catch (_) {}
      },
    });

    return new Response(readable, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, no-store",
        "X-Accel-Buffering": "no",
        "x-lifeos-voice": selectedVoice,
        "x-lifeos-voice-engine": "cloud",
        "x-lifeos-audio-format": "mp3",
      },
    });
  } catch (err: any) {
    console.error("[TTS_ERROR] Synthesis failed:", err);
    return new Response(JSON.stringify({ error: "TTS synthesis failed", details: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

/**
 * GET /api/voice/tts?text=...&voice=...&format=pcm|mp3
 * Streaming endpoint ideal for HTML Audio, persistent AudioContext, and Android AudioTrack
 */
export async function GET(req: NextRequest) {
  const session = await getAuthSession();
  if (!(session?.user as any)?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
    });
  }

  const { searchParams } = new URL(req.url);
  const text = (searchParams.get("text") || "").slice(0, 4000);
  const voice = searchParams.get("voice") || undefined;
  const rate = searchParams.get("rate") || undefined;
  const pitch = searchParams.get("pitch") || undefined;
  const phoneticName = searchParams.get("phoneticName") || req.headers.get("x-user-phonetic-name") || undefined;
  const userName = searchParams.get("userName") || req.headers.get("x-user-name") || undefined;
  const engine = searchParams.get("engine") || undefined;
  const localVoice = searchParams.get("localVoice") || undefined;
  const format = searchParams.get("format") || undefined;

  return handleSynthesize(text, voice, rate, pitch, phoneticName, userName, engine, localVoice, format);
}

/**
 * POST /api/voice/tts
 * Body: { text: string, voice?: string, rate?: string, pitch?: string, phoneticName?: string, userName?: string, engine?: string, localVoice?: string, format?: "pcm" | "mp3" }
 */
export async function POST(req: NextRequest) {
  const session = await getAuthSession();
  if (!(session?.user as any)?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
    });
  }

  try {
    const body = await req.json();
    const { text, voice, rate, pitch, phoneticName, userName, engine, localVoice, format } = body;
    const boundedText = typeof text === "string" ? text.slice(0, 4000) : "";
    return handleSynthesize(boundedText, voice, rate, pitch, phoneticName, userName, engine, localVoice, format);
  } catch (err: any) {
    return new Response(JSON.stringify({ error: "Invalid JSON payload" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
}
