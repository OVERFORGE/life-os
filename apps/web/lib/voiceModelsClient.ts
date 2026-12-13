export type VoiceModelState =
  | "not_installed"
  | "downloading"
  | "extracting"
  | "warming"
  | "ready"
  | "error";

export interface VoiceModelStatusItem {
  id: "stt" | "tts";
  name: string;
  roleLabel: string;
  quantization: string;
  approxSizeBytes: number;
  state: VoiceModelState;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  diskBytes: number;
  error?: string;
}

export interface VoiceModelsStatusSnapshot {
  supported?: boolean;
  reason?: string;
  modelsDir: string;
  platform: string;
  stt: VoiceModelStatusItem;
  tts: VoiceModelStatusItem;
  allReady: boolean;
  anyDownloading: boolean;
}

function getDesktopVoiceBridge() {
  if (typeof window !== "undefined" && window.lifeosDesktop?.voiceModels) {
    return window.lifeosDesktop.voiceModels;
  }
  return null;
}

export async function fetchVoiceModelsStatus(): Promise<VoiceModelsStatusSnapshot | null> {
  const bridge = getDesktopVoiceBridge();
  if (bridge) {
    return bridge.getStatus();
  }
  const res = await fetch("/api/voice/models/status", { cache: "no-store" });
  if (!res.ok) return null;
  return res.json();
}

export async function startVoiceModelDownloadClient(
  target: "stt" | "tts" | "all"
): Promise<VoiceModelsStatusSnapshot | null> {
  const bridge = getDesktopVoiceBridge();
  if (bridge) {
    return bridge.download(target);
  }
  const res = await fetch("/api/voice/models/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  });
  if (!res.ok) return null;
  return res.json();
}

export async function cancelVoiceModelDownloadClient(
  target: "stt" | "tts" | "all"
): Promise<VoiceModelsStatusSnapshot | null> {
  const bridge = getDesktopVoiceBridge();
  if (bridge) {
    return bridge.cancel(target);
  }
  const res = await fetch("/api/voice/models/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  });
  if (!res.ok) return null;
  return res.json();
}

export async function removeVoiceModelClient(
  id: "stt" | "tts"
): Promise<VoiceModelsStatusSnapshot | null> {
  const bridge = getDesktopVoiceBridge();
  if (bridge) {
    return bridge.remove(id);
  }
  const res = await fetch(`/api/voice/models/${id}`, { method: "DELETE" });
  if (!res.ok) return null;
  return res.json();
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read audio blob"));
    reader.readAsDataURL(blob);
  });
}

export function base64ToWavBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "audio/wav" });
}
