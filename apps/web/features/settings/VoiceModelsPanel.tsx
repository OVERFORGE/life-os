"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Cpu, Download, Loader2, Trash2, Volume2, X } from "lucide-react";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByTags,
  setCacheEntry,
} from "@/lib/clientCache";
import { broadcastStateChange } from "@/lib/desktopBridge";
import {
  base64ToWavBlob,
  cancelVoiceModelDownloadClient,
  fetchVoiceModelsStatus,
  removeVoiceModelClient,
  startVoiceModelDownloadClient,
  type VoiceModelsStatusSnapshot,
  type VoiceModelStatusItem,
} from "@/lib/voiceModelsClient";

export type { VoiceModelsStatusSnapshot, VoiceModelStatusItem };
export type { VoiceModelState } from "@/lib/voiceModelsClient";

const KOKORO_VOICES = [
  { id: "bm_george", label: "George" },
  { id: "bm_daniel", label: "Daniel" },
  { id: "bm_lewis", label: "Lewis" },
  { id: "af_heart", label: "Heart" },
  { id: "af_bella", label: "Bella" },
];

function formatMB(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

function getStateLabel(item: VoiceModelStatusItem): string {
  switch (item.state) {
    case "ready":
      return "Ready";
    case "downloading":
      return `Downloading ${item.percent}%`;
    case "extracting":
      return "Extracting";
    case "warming":
      return "Warming up";
    case "error":
      return "Failed";
    default:
      return "Not installed";
  }
}

export function VoiceModelsPanel() {
  const [status, setStatus] = useState<VoiceModelsStatusSnapshot | null>(() => {
    return getCacheEntry<VoiceModelsStatusSnapshot>("settings:voice-models")?.data || null;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    return !getCacheEntry<VoiceModelsStatusSnapshot>("settings:voice-models")?.data;
  });
  const [preferLocal, setPreferLocal] = useState<boolean>(true);
  const [selectedVoice, setSelectedVoice] = useState<string>("bm_george");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewingVoice, setPreviewingVoice] = useState<boolean>(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    try {
      const savedPrefer = localStorage.getItem("lifeos_voice_prefer_local");
      if (savedPrefer !== null) setPreferLocal(savedPrefer !== "false");
      const savedVoice = localStorage.getItem("lifeos_voice_kokoro_id");
      if (savedVoice) setSelectedVoice(savedVoice);
    } catch {
      // Ignore storage access errors
    }
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  const fetchStatus = useCallback(async (force = false) => {
    if (!force) {
      const cached = getCacheEntry<VoiceModelsStatusSnapshot>("settings:voice-models");
      if (cached && cached.isFresh && !cached.data.anyDownloading) {
        setStatus(cached.data);
        setLoading(false);
        return;
      }
    }
    try {
      const data = await fetchVoiceModelsStatus();
      if (!data) return;
      setStatus(data);
      setCacheEntry("settings:voice-models", data, {
        ...CACHE_TTLS.settings,
        tags: ["settings", "voice-models"],
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus(true);
  }, [fetchStatus]);

  useEffect(() => {
    if (!status?.anyDownloading) return;
    const timer = setInterval(() => {
      void fetchStatus(true);
    }, 600);
    return () => clearInterval(timer);
  }, [status?.anyDownloading, fetchStatus]);

  const isSupported = status?.supported !== false;

  const handleDownload = async (target: "stt" | "tts" | "all") => {
    if (!isSupported) return;
    setBusyId(target);
    try {
      const next = await startVoiceModelDownloadClient(target);
      if (next) {
        setStatus(next);
        invalidateCacheByTags(["settings", "voice-models"]);
        void broadcastStateChange({ tags: ["settings", "voice-models"], deliverySeq: Date.now() });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (target: "stt" | "tts") => {
    setBusyId(target);
    try {
      const next = await cancelVoiceModelDownloadClient(target);
      if (next) {
        setStatus(next);
        invalidateCacheByTags(["settings", "voice-models"]);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id: "stt" | "tts") => {
    setBusyId(id);
    try {
      const next = await removeVoiceModelClient(id);
      if (next) {
        setStatus(next);
        setCacheEntry("settings:voice-models", next, {
          ...CACHE_TTLS.settings,
          tags: ["settings", "voice-models"],
        });
        invalidateCacheByTags(["settings", "voice-models"]);
        void broadcastStateChange({ tags: ["settings", "voice-models"], deliverySeq: Date.now() });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePreferLocal = (nextValue: boolean) => {
    setPreferLocal(nextValue);
    try {
      localStorage.setItem("lifeos_voice_prefer_local", String(nextValue));
    } catch {}
    void broadcastStateChange({
      tags: ["settings", "voice-models"],
      deliverySeq: Date.now(),
      event: "lifeos:voice-changed",
      data: { voiceId: selectedVoice, preferLocal: nextValue },
    });
  };

  const handleSelectVoice = (voiceId: string) => {
    setSelectedVoice(voiceId);
    try {
      localStorage.setItem("lifeos_voice_kokoro_id", voiceId);
    } catch {}
    void broadcastStateChange({
      tags: ["settings", "voice-models"],
      deliverySeq: Date.now(),
      event: "lifeos:voice-changed",
      data: { voiceId, preferLocal },
    });
  };

  const handlePreviewVoice = async () => {
    if (previewingVoice) return;
    setPreviewingVoice(true);
    try {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }

      let audioBlob: Blob | null = null;
      const desktopVoice = typeof window !== "undefined" ? window.lifeosDesktop?.voiceModels : null;
      if (preferLocal && desktopVoice && status?.tts?.state === "ready") {
        try {
          const res = await desktopVoice.synthesize("Hi, this is Aven.", selectedVoice);
          audioBlob = base64ToWavBlob(res.wavBase64);
        } catch {}
      }

      if (!audioBlob) {
        const params = new URLSearchParams({
          text: "Hi, this is Aven.",
          localVoice: selectedVoice,
          engine: "cloud",
        });
        const res = await fetch(`/api/voice/tts?${params.toString()}`);
        if (res.ok) {
          audioBlob = await res.blob();
        }
      }

      if (audioBlob) {
        const url = URL.createObjectURL(audioBlob);
        const audio = new Audio(url);
        previewAudioRef.current = audio;
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
      }
    } finally {
      setPreviewingVoice(false);
    }
  };

  const items: VoiceModelStatusItem[] = status ? [status.stt, status.tts] : [];
  const totalDiskBytes = items.reduce((sum, item) => sum + (item.diskBytes || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#23242A]">
        <div>
          <h2 className="text-lg font-semibold text-[#F7F5F0] tracking-tight">Voice Models</h2>
          <p className="text-xs text-[#85827A] mt-0.5">
            Local speech recognition and voice synthesis.
          </p>
        </div>

        {status?.allReady ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-medium">
            <Check className="w-3.5 h-3.5" />
            Local ready
          </span>
        ) : (
          <button
            type="button"
            disabled={!isSupported || loading || Boolean(status?.anyDownloading) || busyId === "all"}
            onClick={() => handleDownload("all")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D98B2B] hover:bg-[#eaa13f] disabled:opacity-45 text-[#111113] text-xs font-semibold transition cursor-pointer"
          >
            {status?.anyDownloading || busyId === "all" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{status?.anyDownloading ? "Downloading..." : "Download all"}</span>
          </button>
        )}
      </div>

      {!isSupported && (
        <div className="rounded-xl bg-[#17171A] border border-[#23242A] px-4 py-3 text-xs text-[#C5C2BA]">
          Local models require the LifeOS Desktop app. Cloud voices still apply below.
        </div>
      )}

      {/* Model Cards */}
      {loading && !status ? (
        <div className="space-y-3">
          <div className="h-20 rounded-xl bg-[#17171A] border border-[#23242A] animate-pulse" />
          <div className="h-20 rounded-xl bg-[#17171A] border border-[#23242A] animate-pulse" />
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isWorking =
              item.state === "downloading" ||
              item.state === "extracting" ||
              item.state === "warming";
            const sizeText =
              item.state === "ready" && item.diskBytes > 0
                ? formatMB(item.diskBytes)
                : formatMB(item.approxSizeBytes);

            return (
              <div
                key={item.id}
                className="rounded-xl bg-[#17171A] border border-[#23242A] p-4 transition"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-sm font-medium text-[#F7F5F0]">{item.name}</span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-md border font-mono ${
                          item.state === "ready"
                            ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                            : isWorking
                            ? "bg-[#D98B2B]/15 border-[#D98B2B]/30 text-[#ffb86c]"
                            : item.state === "error"
                            ? "bg-[#D98B2B]/15 border-[#D98B2B]/40 text-[#ffb86c]"
                            : "bg-[#111113] border-[#23242A] text-[#85827A]"
                        }`}
                      >
                        {getStateLabel(item)}
                      </span>
                    </div>
                    <p className="text-xs text-[#85827A] mt-1 font-mono">
                      {item.roleLabel} · {item.quantization} · {sizeText}
                    </p>
                  </div>

                  <div className="shrink-0">
                    {item.state === "ready" ? (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleRemove(item.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#C5C2BA] hover:text-[#F7F5F0] transition cursor-pointer"
                      >
                        {busyId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>Remove</span>
                      </button>
                    ) : isWorking ? (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleCancel(item.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#C5C2BA] transition cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isSupported || busyId === item.id}
                        onClick={() => handleDownload(item.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E1F24] hover:bg-[#25262C] disabled:opacity-45 border border-[#2E3038] text-xs font-medium text-[#F7F5F0] transition cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-[#ffb86c]" />
                        <span>Download</span>
                      </button>
                    )}
                  </div>
                </div>

                {isWorking && (
                  <div className="mt-3 space-y-1.5">
                    <div className="h-1.5 w-full rounded-full bg-[#111113] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#D98B2B] transition-all duration-200"
                        style={{ width: `${Math.max(3, item.percent)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#85827A]">
                      <span>
                        {item.state === "extracting"
                          ? "Extracting runtime..."
                          : item.state === "warming"
                          ? "Caching voice..."
                          : `${formatMB(item.downloadedBytes)} / ${formatMB(item.totalBytes)}`}
                      </span>
                      <span>{item.percent}%</span>
                    </div>
                  </div>
                )}

                {item.state === "error" && item.error && (
                  <p className="mt-2 text-xs text-[#ffb86c]">{item.error}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Runtime Preferences */}
      <div className="rounded-xl bg-[#17171A] border border-[#23242A] p-4 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-[#F7F5F0]">Use local models when installed</p>
            <p className="text-xs text-[#85827A] mt-0.5">
              Falls back to cloud automatically when unavailable.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferLocal}
            onClick={() => handleTogglePreferLocal(!preferLocal)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition cursor-pointer ${
              preferLocal
                ? "bg-[#D98B2B] border-[#D98B2B]"
                : "bg-[#111113] border-[#2E3038]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#F7F5F0] transition ${
                preferLocal ? "translate-x-4" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="pt-3 border-t border-[#23242A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#C5C2BA]">
            <Cpu className="w-3.5 h-3.5 text-[#85827A]" />
            <span>Aven voice</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {KOKORO_VOICES.map((voice) => {
              const active = selectedVoice === voice.id;
              return (
                <button
                  key={voice.id}
                  type="button"
                  onClick={() => handleSelectVoice(voice.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono border transition cursor-pointer ${
                    active
                      ? "bg-[#D98B2B]/15 border-[#D98B2B]/40 text-[#ffb86c]"
                      : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                  }`}
                >
                  {voice.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={previewingVoice}
              onClick={() => void handlePreviewVoice()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono border border-[#2E3038] bg-[#1E1F24] hover:bg-[#25262C] text-[#F7F5F0] transition cursor-pointer disabled:opacity-50"
              title="Preview selected voice"
            >
              {previewingVoice ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Volume2 className="w-3 h-3 text-[#ffb86c]" />
              )}
              <span>Preview</span>
            </button>
          </div>
        </div>
      </div>

      {/* Storage Path Footer */}
      {status && isSupported && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#85827A] px-1">
          <span className="truncate max-w-full">{status.modelsDir}</span>
          <span>{formatMB(totalDiskBytes)} on disk</span>
        </div>
      )}
    </div>
  );
}
