import os from "node:os";
import path from "node:path";

export type VoiceModelId = "stt" | "tts";

export type VoiceModelState =
  | "not_installed"
  | "downloading"
  | "extracting"
  | "warming"
  | "ready"
  | "error";

export interface VoiceModelSpec {
  id: VoiceModelId;
  name: string;
  roleLabel: string;
  quantization: string;
  approxSizeBytes: number;
  modelUrl?: string;
  modelFilename?: string;
  hfRepoId?: string;
  dtype?: "q8" | "fp32" | "fp16" | "q4";
  defaultVoice?: string;
}

export interface KokoroVoiceOption {
  id: string;
  label: string;
  accent: string;
}

export const KOKORO_VOICE_OPTIONS: KokoroVoiceOption[] = [
  { id: "bm_george", label: "George", accent: "British" },
  { id: "bm_daniel", label: "Daniel", accent: "British" },
  { id: "bm_lewis", label: "Lewis", accent: "British" },
  { id: "af_heart", label: "Heart", accent: "American" },
  { id: "af_bella", label: "Bella", accent: "American" },
];

const LEGACY_VOICE_MAP: Record<string, string> = {
  "en-GB-RyanNeural": "bm_george",
  "en-GB-SoniaNeural": "af_heart",
};

const VALID_KOKORO_VOICES = new Set(KOKORO_VOICE_OPTIONS.map((v) => v.id));

/**
 * Resolves any voice identifier (cloud legacy or Kokoro ID) to a valid local Kokoro voice.
 */
export function resolveKokoroVoice(voiceId?: string | null): string {
  if (!voiceId) return "bm_george";
  if (VALID_KOKORO_VOICES.has(voiceId)) return voiceId;
  return LEGACY_VOICE_MAP[voiceId] || "bm_george";
}

/**
 * Canonical root directory for on-demand local voice models.
 * Uses LIFEOS_MODELS_DIR when provided (e.g., Electron userData), else ~/.lifeos/models/voice.
 */
export function getVoiceModelsDir(): string {
  const override = process.env.LIFEOS_MODELS_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".lifeos", "models", "voice");
}

export function getModelDir(id: VoiceModelId): string {
  return path.join(getVoiceModelsDir(), id);
}

export function getSttModelPath(): string {
  return path.join(getModelDir("stt"), "ggml-large-v3-turbo-q5_0.bin");
}

export function getSttBinDir(): string {
  return path.join(getModelDir("stt"), "bin");
}

export function getTtsCacheDir(): string {
  return path.join(getModelDir("tts"), "cache");
}

export function getReadyMarkerPath(id: VoiceModelId): string {
  return path.join(getModelDir(id), "ready.json");
}

/**
 * Selects the prebuilt whisper.cpp archive URL for the current OS & architecture.
 */
export function getWhisperRuntimeUrls(): { primary: string; fallback?: string; archiveType: "zip" | "tar.gz" } {
  const platform = process.platform;
  const arch = process.arch;

  if (platform === "win32") {
    if (arch === "arm64") {
      return {
        primary: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cpu-arm64.zip",
        archiveType: "zip",
      };
    }
    return {
      primary: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-blas-bin-x64.zip",
      fallback: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
      archiveType: "zip",
    };
  }

  if (platform === "linux") {
    if (arch === "arm64") {
      return {
        primary: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-arm64.tar.gz",
        archiveType: "tar.gz",
      };
    }
    return {
      primary: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz",
      archiveType: "tar.gz",
    };
  }

  return {
    primary: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    archiveType: "zip",
  };
}

export const VOICE_MODEL_REGISTRY: Record<VoiceModelId, VoiceModelSpec> = {
  stt: {
    id: "stt",
    name: "Whisper Large-v3-Turbo",
    roleLabel: "Speech recognition",
    quantization: "Q5_0",
    approxSizeBytes: 596_000_000,
    modelUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
    modelFilename: "ggml-large-v3-turbo-q5_0.bin",
  },
  tts: {
    id: "tts",
    name: "Kokoro 82M",
    roleLabel: "Voice synthesis",
    quantization: "Q8 ONNX",
    approxSizeBytes: 96_000_000,
    hfRepoId: "onnx-community/Kokoro-82M-v1.0-ONNX",
    dtype: "q8",
    defaultVoice: "bm_george",
  },
};
