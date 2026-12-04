import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import {
  getModelDir,
  getReadyMarkerPath,
  getSttBinDir,
  getSttModelPath,
  getTtsCacheDir,
  resolveKokoroVoice,
  VOICE_MODEL_REGISTRY,
} from "./voiceModelRegistry";

const execFileAsync = promisify(execFile);

interface SttReadyMarker {
  modelFile: string;
  serverBinaryPath: string | null;
  cliBinaryPath: string | null;
}

interface GlobalRuntimeState {
  sttProcess: ChildProcess | null;
  sttPort: number | null;
  sttStartPromise: Promise<number> | null;
  ttsInstance: any | null;
  ttsLoadPromise: Promise<any> | null;
  ttsQueue: Promise<unknown>;
  hooksRegistered: boolean;
}

const g = globalThis as unknown as {
  __lifeosLocalVoiceRuntime?: GlobalRuntimeState;
};

function getState(): GlobalRuntimeState {
  if (!g.__lifeosLocalVoiceRuntime) {
    g.__lifeosLocalVoiceRuntime = {
      sttProcess: null,
      sttPort: null,
      sttStartPromise: null,
      ttsInstance: null,
      ttsLoadPromise: null,
      ttsQueue: Promise.resolve(),
      hooksRegistered: false,
    };
  }
  if (!g.__lifeosLocalVoiceRuntime.hooksRegistered) {
    g.__lifeosLocalVoiceRuntime.hooksRegistered = true;
    const cleanup = () => {
      stopSttServer();
    };
    process.once("exit", cleanup);
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
  }
  return g.__lifeosLocalVoiceRuntime;
}

function readSttMarker(): SttReadyMarker | null {
  try {
    const markerPath = getReadyMarkerPath("stt");
    if (!fs.existsSync(markerPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(markerPath, "utf8")) as SttReadyMarker;
    if (!parsed.modelFile || !fs.existsSync(parsed.modelFile)) return null;
    const hasServer = Boolean(parsed.serverBinaryPath && fs.existsSync(parsed.serverBinaryPath));
    const hasCli = Boolean(parsed.cliBinaryPath && fs.existsSync(parsed.cliBinaryPath));
    if (!hasServer && !hasCli) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isSttReady(): boolean {
  return readSttMarker() !== null;
}

export function isTtsReady(): boolean {
  try {
    const markerPath = getReadyMarkerPath("tts");
    const cacheDir = getTtsCacheDir();
    return fs.existsSync(markerPath) && fs.existsSync(cacheDir);
  } catch {
    return false;
  }
}

/**
 * Finds an available localhost TCP port for whisper-server.
 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") {
        const port = address.port;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error("Failed to allocate local port")));
      }
    });
  });
}

async function waitForHttpReady(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.status < 500) return;
    } catch {
      // Server still loading weights into memory
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Local Whisper server timed out during startup");
}

async function ensureSttServerRunning(marker: SttReadyMarker): Promise<number> {
  const state = getState();
  if (state.sttProcess && !state.sttProcess.killed && state.sttPort) {
    return state.sttPort;
  }
  if (state.sttStartPromise) {
    return state.sttStartPromise;
  }
  if (!marker.serverBinaryPath) {
    throw new Error("No whisper-server binary found");
  }

  state.sttStartPromise = (async () => {
    const port = await findFreePort();
    const threads = Math.max(4, Math.min(8, os.cpus().length - 2));
    const binDir = path.dirname(marker.serverBinaryPath!);

    const child = spawn(
      marker.serverBinaryPath!,
      [
        "-m",
        marker.modelFile,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "-t",
        String(threads),
        "-l",
        "en",
        "--no-timestamps",
      ],
      {
        cwd: binDir,
        stdio: "ignore",
        windowsHide: true,
      }
    );

    child.on("exit", () => {
      const current = getState();
      if (current.sttProcess === child) {
        current.sttProcess = null;
        current.sttPort = null;
      }
    });

    state.sttProcess = child;
    state.sttPort = port;

    await waitForHttpReady(port, 25000);
    return port;
  })();

  try {
    return await state.sttStartPromise;
  } finally {
    state.sttStartPromise = null;
  }
}

export function stopSttServer(): void {
  const state = g.__lifeosLocalVoiceRuntime;
  if (!state) return;
  if (state.sttProcess) {
    try {
      state.sttProcess.kill();
    } catch {
      // Ignore cleanup errors
    }
    state.sttProcess = null;
    state.sttPort = null;
  }
}

export function unloadTts(): void {
  const state = g.__lifeosLocalVoiceRuntime;
  if (!state) return;
  state.ttsInstance = null;
  state.ttsLoadPromise = null;
}

export function setWarmTtsInstance(instance: any): void {
  const state = getState();
  state.ttsInstance = instance;
}

/**
 * Transcribes 16kHz WAV audio locally using warm whisper-server (or whisper-cli fallback).
 */
export async function transcribeLocal(audioBuffer: Buffer): Promise<string> {
  const marker = readSttMarker();
  if (!marker) {
    throw new Error("Local STT model is not installed");
  }

  if (marker.serverBinaryPath && fs.existsSync(marker.serverBinaryPath)) {
    const port = await ensureSttServerRunning(marker);
    const formData = new FormData();
    formData.append("file", new Blob([new Uint8Array(audioBuffer)], { type: "audio/wav" }), "audio.wav");
    formData.append("temperature", "0.0");
    formData.append("response_format", "json");

    const res = await fetch(`http://127.0.0.1:${port}/inference`, {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      throw new Error(`Local whisper-server returned ${res.status}`);
    }

    const payload = (await res.json()) as { text?: string };
    return (payload.text || "").trim();
  }

  if (marker.cliBinaryPath && fs.existsSync(marker.cliBinaryPath)) {
    const tmpFile = path.join(os.tmpdir(), `lifeos-stt-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
    await fsp.writeFile(tmpFile, audioBuffer);
    try {
      const threads = Math.max(4, Math.min(8, os.cpus().length - 2));
      const { stdout } = await execFileAsync(
        marker.cliBinaryPath,
        [
          "-m",
          marker.modelFile,
          "-f",
          tmpFile,
          "-t",
          String(threads),
          "-l",
          "en",
          "--no-timestamps",
          "-nt",
        ],
        { cwd: getSttBinDir(), windowsHide: true }
      );
      return (stdout || "").trim();
    } finally {
      await fsp.unlink(tmpFile).catch(() => {});
    }
  }

  throw new Error("No local whisper binary available");
}

async function getOrLoadTtsInstance(): Promise<any> {
  const state = getState();
  if (state.ttsInstance) return state.ttsInstance;
  if (state.ttsLoadPromise) return state.ttsLoadPromise;

  state.ttsLoadPromise = (async () => {
    const spec = VOICE_MODEL_REGISTRY.tts;
    const { KokoroTTS, env } = await import("kokoro-js");
    const hfEnv = env as unknown as Record<string, unknown>;
    hfEnv.cacheDir = getTtsCacheDir();
    hfEnv.allowLocalModels = true;
    hfEnv.allowRemoteModels = false;
    hfEnv.useBrowserCache = false;
    hfEnv.useFSCache = true;

    const instance = await KokoroTTS.from_pretrained(spec.hfRepoId!, {
      dtype: spec.dtype || "q8",
      device: "cpu",
    });

    state.ttsInstance = instance;
    return instance;
  })();

  try {
    return await state.ttsLoadPromise;
  } finally {
    state.ttsLoadPromise = null;
  }
}

/**
 * Synthesizes clean spoken text into a WAV Buffer locally using warm Kokoro-82M Q8.
 */
export async function synthesizeLocal(text: string, voiceId?: string): Promise<{ buffer: Buffer; voice: string }> {
  if (!isTtsReady()) {
    throw new Error("Local TTS model is not installed");
  }

  const state = getState();
  const resolvedVoice = resolveKokoroVoice(voiceId);

  const run = state.ttsQueue.then(async () => {
    const tts = await getOrLoadTtsInstance();
    const audio = await tts.generate(text, { voice: resolvedVoice });
    const wavRaw = audio.toWav();
    const buffer = Buffer.from(wavRaw instanceof ArrayBuffer ? new Uint8Array(wavRaw) : wavRaw);
    return { buffer, voice: resolvedVoice };
  });

  state.ttsQueue = run.catch(() => {});
  return run;
}

/**
 * Locates whisper-server / whisper-cli executables inside extracted bin directory.
 */
export async function findWhisperBinaries(rootDir: string): Promise<{
  serverBinaryPath: string | null;
  cliBinaryPath: string | null;
}> {
  let serverBinaryPath: string | null = null;
  let cliBinaryPath: string | null = null;

  async function walk(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      const lower = entry.name.toLowerCase();
      if (lower === "whisper-server.exe" || lower === "whisper-server") {
        serverBinaryPath = fullPath;
      } else if (lower === "whisper-cli.exe" || lower === "whisper-cli" || lower === "main.exe") {
        cliBinaryPath = fullPath;
      }
    }
  }

  if (fs.existsSync(rootDir)) {
    await walk(rootDir);
  }
  return { serverBinaryPath, cliBinaryPath };
}

export function getLocalModelRoot(id: "stt" | "tts"): string {
  return getModelDir(id);
}
