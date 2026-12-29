"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { SseStreamParser } from "../chat/sseStreamParser";
import { encodeAudioBlobToWav16k } from "./audioWav";
import { getCacheEntry } from "@/lib/clientCache";
import { base64ToWavBlob, blobToBase64 } from "@/lib/voiceModelsClient";
import { cleanTextForSpeech, extractSpokenClauses } from "./spokenClauseChunker";
import { PcmStreamPlayer } from "./pcmStreamPlayer";

export type VoiceStatus =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "error";

export interface VoiceOption {
  id: string;
  name: string;
  gender: "female" | "male";
  accent: string;
}

export const AVAILABLE_VOICES: VoiceOption[] = [
  { id: "en-GB-RyanNeural", name: "LifeOS Voice", gender: "male", accent: "Polished British (Jarvis)" },
];

/**
 * Detects the best natively supported audio recording mime-type in the browser
 */
function getBestRecordingMimeType(): string {
  if (typeof window === "undefined" || !window.MediaRecorder) return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

interface UseRealtimeVoiceProps {
  conversationId?: string | null;
  enginePreference?: "auto" | "local" | "cloud";
  localVoice?: string;
  onTurnComplete?: (userMsg: string, assistantReply: string) => void;
}

export function useRealtimeVoice({
  conversationId,
  enginePreference = "auto",
  localVoice = "bm_george",
  onTurnComplete,
}: UseRealtimeVoiceProps = {}) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [hasDetectedUserSpeech, setHasDetectedUserSpeech] = useState<boolean>(false);
  const [selectedVoice, setSelectedVoice] = useState<string>("en-GB-RyanNeural");
  const [userTranscript, setUserTranscript] = useState<string>("");
  const [assistantTranscript, setAssistantTranscript] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeEngine, setActiveEngine] = useState<"local" | "cloud" | null>(null);

  // Stable prop & state mirrors
  const isMutedRef = useRef<boolean>(false);
  const selectedVoiceRef = useRef<string>("en-GB-RyanNeural");
  const enginePreferenceRef = useRef<"auto" | "local" | "cloud">(enginePreference);
  const localVoiceRef = useRef<string>(localVoice);
  const conversationIdRef = useRef<string | null | undefined>(conversationId);
  const onTurnCompleteRef = useRef<typeof onTurnComplete>(onTurnComplete);

  useEffect(() => {
    enginePreferenceRef.current = enginePreference;
  }, [enginePreference]);

  useEffect(() => {
    localVoiceRef.current = localVoice;
  }, [localVoice]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    selectedVoiceRef.current = selectedVoice;
  }, [selectedVoice]);

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    onTurnCompleteRef.current = onTurnComplete;
  }, [onTurnComplete]);

  // Hardware Audio references
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const speechRecognitionRef = useRef<any>(null);
  const liveTranscriptRef = useRef<string>("");

  // Turn State Machine & Locks
  const activeStatusRef = useRef<VoiceStatus>("idle");
  const lastPlaybackEndedAtRef = useRef<number>(0);
  const isProcessingTurnRef = useRef<boolean>(false);
  const turnStartTimeRef = useRef<number>(0);

  // Voice Activity Detection (VAD) state
  const noiseFloorRef = useRef<number>(0.008);
  const speechDetectedRef = useRef<boolean>(false);
  const speechStartTimeRef = useRef<number | null>(null);
  const lastSpokenTimestampRef = useRef<number | null>(null);
  const consecutiveSpeechFramesRef = useRef<number>(0);

  // Playback & Strictly Ordered Sentence Playback Queue
  const reusableAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const pcmPlayerRef = useRef<PcmStreamPlayer | null>(null);
  const activeBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioQueueRef = useRef<Array<{ url: string; text: string }>>([]);
  const isPlayingQueueRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const streamEndedRef = useRef<boolean>(false);
  const inFlightTTSCountRef = useRef<number>(0);

  // Strictly Ordered Sentence Playback Slot Buffer & Semantic Barge-In Context
  const pendingTTSSlotsRef = useRef<Map<number, { url: string; text: string }>>(new Map());
  const nextPlayIndexRef = useRef<number>(0);
  const totalSentencesRef = useRef<number>(0);
  const spokenClausesRef = useRef<string[]>([]);
  const pendingInterruptionContextRef = useRef<{
    wasInterrupted: boolean;
    spokenPrefix: string;
    unspokenRemainder: string;
    sessionState: "interrupted";
  } | null>(null);

  useEffect(() => {
    activeStatusRef.current = status;
  }, [status]);

  const handleBargeInRef = useRef<(text?: string) => void>(() => { });

  /**
   * Stop any playing audio, clear queue, and return semantic interruption snapshot
   */
  const stopAudioPlayback = useCallback((): { spokenPrefix: string; unspokenRemainder: string } => {
    const spokenPrefix = spokenClausesRef.current.join(" ").trim();
    const remainingTexts: string[] = [];
    for (const item of audioQueueRef.current) {
      if (item.text) remainingTexts.push(item.text);
    }
    const sortedPendingKeys = Array.from(pendingTTSSlotsRef.current.keys()).sort((a, b) => a - b);
    for (const k of sortedPendingKeys) {
      const slot = pendingTTSSlotsRef.current.get(k);
      if (slot?.text) remainingTexts.push(slot.text);
    }

    if (activeBufferSourceRef.current) {
      try {
        activeBufferSourceRef.current.onended = null;
        activeBufferSourceRef.current.stop();
        activeBufferSourceRef.current.disconnect();
      } catch (_) { }
      activeBufferSourceRef.current = null;
    }

    if (pcmPlayerRef.current) {
      pcmPlayerRef.current.stopImmediate();
    }

    if (reusableAudioRef.current) {
      try {
        reusableAudioRef.current.pause();
        reusableAudioRef.current.removeAttribute("src");
      } catch (_) { }
    }

    audioQueueRef.current.forEach((item) => {
      try {
        URL.revokeObjectURL(item.url);
      } catch (_) { }
    });

    pendingTTSSlotsRef.current.forEach((item) => {
      if (item.url) {
        try {
          URL.revokeObjectURL(item.url);
        } catch (_) { }
      }
    });

    audioQueueRef.current = [];
    pendingTTSSlotsRef.current.clear();
    nextPlayIndexRef.current = 0;
    totalSentencesRef.current = 0;
    isPlayingQueueRef.current = false;

    return {
      spokenPrefix,
      unspokenRemainder: remainingTexts.join(" ").trim(),
    };
  }, []);

  /**
   * Starts a fresh MediaRecorder instance for a new listening turn
   */
  const startRecordingTurn = useCallback(() => {
    const stream = mediaStreamRef.current;
    if (!stream || stream.getAudioTracks().length === 0) return;

    // Reset VAD state
    speechDetectedRef.current = false;
    speechStartTimeRef.current = null;
    lastSpokenTimestampRef.current = null;
    consecutiveSpeechFramesRef.current = 0;
    turnStartTimeRef.current = performance.now();
    isProcessingTurnRef.current = false;
    liveTranscriptRef.current = "";
    setHasDetectedUserSpeech(false);

    // Clean up old recorder if still active
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch (_) { }
    }

    recordedChunksRef.current = [];

    try {
      const mimeType = getBestRecordingMimeType();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      // Emit timeslices every 100ms
      recorder.start(100);
      mediaRecorderRef.current = recorder;

      // Resume live speech recognition if paused
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.start();
        } catch (_) { }
      }

      activeStatusRef.current = "listening";
      setStatus("listening");
    } catch (err: any) {
      console.error("[VOICE] Error starting MediaRecorder:", err);
      setErrorMessage("Failed to start voice recorder: " + err.message);
      activeStatusRef.current = "error";
      setStatus("error");
    }
  }, []);

  /**
   * Cycles recorder during long silence to prevent huge audio buffers while preserving responsiveness
   */
  const cycleRecorderBuffer = useCallback(() => {
    const stream = mediaStreamRef.current;
    if (!stream || speechDetectedRef.current || isProcessingTurnRef.current) return;

    turnStartTimeRef.current = performance.now();
    const oldRecorder = mediaRecorderRef.current;
    if (oldRecorder && oldRecorder.state !== "inactive") {
      try {
        oldRecorder.ondataavailable = null;
        oldRecorder.onstop = null;
        oldRecorder.stop();
      } catch (_) { }
    }

    recordedChunksRef.current = [];

    try {
      const mimeType = getBestRecordingMimeType();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };
      recorder.start(100);
      mediaRecorderRef.current = recorder;
    } catch (_) { }
  }, []);

  /**
   * Resets turn state and initiates fresh recording
   */
  const resetListeningTurn = useCallback(() => {
    isProcessingTurnRef.current = false;
    startRecordingTurn();
  }, [startRecordingTurn]);

  /**
   * Check if assistant has completed stream + all TTS fetches + all audio segments
   */
  const checkIfTurnFullyComplete = useCallback(() => {
    if (
      streamEndedRef.current &&
      inFlightTTSCountRef.current === 0 &&
      !isPlayingQueueRef.current &&
      audioQueueRef.current.length === 0 &&
      pendingTTSSlotsRef.current.size === 0
    ) {
      console.log("[VOICE] Assistant finished speaking. Returning to listening in 200ms...");
      setTimeout(() => {
        if (
          streamEndedRef.current &&
          inFlightTTSCountRef.current === 0 &&
          !isPlayingQueueRef.current &&
          audioQueueRef.current.length === 0 &&
          pendingTTSSlotsRef.current.size === 0
        ) {
          resetListeningTurn();
        }
      }, 200);
    }
  }, [resetListeningTurn]);

  /**
   * Play the next synthesized sentence audio chunk from the queue
   */
  const playNextInQueue = useCallback(() => {
    if (audioQueueRef.current.length === 0) {
      isPlayingQueueRef.current = false;
      checkIfTurnFullyComplete();
      return;
    }

    isPlayingQueueRef.current = true;
    activeStatusRef.current = "speaking";
    setStatus("speaking");

    // Ensure full-duplex microphone recording is active so user barge-in is captured with pre-roll
    const stream = mediaStreamRef.current;
    if (stream && (!mediaRecorderRef.current || mediaRecorderRef.current.state === "inactive")) {
      try {
        const mimeType = getBestRecordingMimeType();
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        recordedChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };
        recorder.start(100);
        mediaRecorderRef.current = recorder;
      } catch (_) { }
    }

    // Ensure live speech recognition is active for real-time conversational barge-in
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.start();
      } catch (_) { }
    }

    const nextItem = audioQueueRef.current.shift()!;
    const nextAudioUrl = nextItem.url;
    if (nextItem.text) {
      spokenClausesRef.current.push(nextItem.text);
    }

    const onSegmentDone = () => {
      lastPlaybackEndedAtRef.current = performance.now();
      try {
        URL.revokeObjectURL(nextAudioUrl);
      } catch (_) { }
      playNextInQueue();
    };

    // Prefer Web Audio API AudioBufferSourceNode for gapless playback & <20ms barge-in cutoff
    const tryWebAudio = async () => {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) throw new Error("No AudioContext");
      if (!playbackCtxRef.current || playbackCtxRef.current.state === "closed") {
        playbackCtxRef.current = new AudioCtx();
      }
      const ctx = playbackCtxRef.current;
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      const resp = await fetch(nextAudioUrl);
      const arrBuf = await resp.arrayBuffer();
      if (!isPlayingQueueRef.current) return;
      const decoded = await ctx.decodeAudioData(arrBuf);
      if (!isPlayingQueueRef.current) return;
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      activeBufferSourceRef.current = src;
      src.onended = () => {
        if (activeBufferSourceRef.current === src) {
          activeBufferSourceRef.current = null;
        }
        if (isPlayingQueueRef.current) {
          onSegmentDone();
        }
      };
      src.start(0);
    };

    tryWebAudio().catch(() => {
      if (!isPlayingQueueRef.current) return;
      let audio = reusableAudioRef.current;
      if (!audio) {
        audio = new Audio();
        reusableAudioRef.current = audio;
      }

      audio.src = nextAudioUrl;
      audio.onended = onSegmentDone;
      audio.onerror = (e) => {
        console.warn("[VOICE] Audio playback error for segment:", e);
        onSegmentDone();
      };
      audio.play().catch((playErr) => {
        console.warn("[VOICE] Audio play() exception:", playErr);
        onSegmentDone();
      });
    });
  }, [checkIfTurnFullyComplete]);

  /**
   * Drains sequential sentence slots into the playback queue in strict 0, 1, 2, ... order
   */
  const drainOrderedSlots = useCallback(() => {
    while (pendingTTSSlotsRef.current.has(nextPlayIndexRef.current)) {
      const slot = pendingTTSSlotsRef.current.get(nextPlayIndexRef.current)!;
      pendingTTSSlotsRef.current.delete(nextPlayIndexRef.current);
      nextPlayIndexRef.current++;

      if (slot?.url) {
        audioQueueRef.current.push(slot);
      }
    }

    if (!isPlayingQueueRef.current && audioQueueRef.current.length > 0) {
      playNextInQueue();
    }
  }, [playNextInQueue]);

  /**
   * Pre-fetches a synthesized sentence audio blob from the TTS API with strict sequence indexing
   */
  const fetchAndQueueSentenceTTS = useCallback(
    async (sentence: string, index: number, voice: string, signal?: AbortSignal) => {
      const clean = cleanTextForSpeech(sentence);
      if (!clean) {
        pendingTTSSlotsRef.current.set(index, { url: "", text: "" });
        drainOrderedSlots();
        return;
      }

      inFlightTTSCountRef.current++;
      try {
        console.log(`[VOICE_TTS] Synthesizing [${index}] (${localVoiceRef.current}): "${clean}"`);

        // 1. Only use native Electron local Kokoro TTS when explicitly set to "local" (in "auto", stream fast cloud PCM/MP3 first to avoid 2-4s CPU stall)
        const desktopVoice =
          typeof window !== "undefined" ? window.lifeosDesktop?.voiceModels : null;
        if (enginePreferenceRef.current === "local" && desktopVoice) {
          try {
            const localRes = await desktopVoice.synthesize(clean, localVoiceRef.current);
            if (signal?.aborted) return;
            const localBlob = base64ToWavBlob(localRes.wavBase64);
            setActiveEngine("local");
            const audioUrl = URL.createObjectURL(localBlob);
            pendingTTSSlotsRef.current.set(index, { url: audioUrl, text: clean });
            drainOrderedSlots();
            return;
          } catch {
            // Fall through to cloud/server TTS if local TTS fails
          }
        }

        const cachedProfile = getCacheEntry<{ name?: string; preferences?: { phoneticName?: string } }>("settings:profile")?.data;
        const params = new URLSearchParams({
          text: clean,
          voice,
          engine: enginePreferenceRef.current,
          localVoice: localVoiceRef.current,
          format: "pcm",
        });
        if (cachedProfile?.preferences?.phoneticName) {
          params.set("phoneticName", cachedProfile.preferences.phoneticName);
        }
        if (cachedProfile?.name) {
          params.set("userName", cachedProfile.name);
        }
        const chunkAbort = new AbortController();
        const timeoutId = setTimeout(() => chunkAbort.abort(), 10000);
        const onParentAbort = () => chunkAbort.abort();
        signal?.addEventListener("abort", onParentAbort, { once: true });
        let res: Response;
        try {
          res = await fetch(`/api/voice/tts?${params.toString()}`, { signal: chunkAbort.signal });
        } finally {
          clearTimeout(timeoutId);
          signal?.removeEventListener("abort", onParentAbort);
        }

        const responseEngine = res.headers.get("x-lifeos-voice-engine");
        if (responseEngine === "local" || responseEngine === "cloud") {
          setActiveEngine(responseEngine);
        }

        if (!res.ok) {
          // Offline fallback to local Kokoro if installed and auto mode
          if (enginePreferenceRef.current === "auto" && desktopVoice) {
            try {
              const localRes = await desktopVoice.synthesize(clean, localVoiceRef.current);
              if (signal?.aborted) return;
              const localBlob = base64ToWavBlob(localRes.wavBase64);
              setActiveEngine("local");
              pendingTTSSlotsRef.current.set(index, { url: URL.createObjectURL(localBlob), text: clean });
              drainOrderedSlots();
              return;
            } catch {}
          }
          console.warn("[VOICE_TTS] TTS fetch returned status:", res.status);
          pendingTTSSlotsRef.current.set(index, { url: "", text: "" });
          drainOrderedSlots();
          return;
        }

        // True streaming raw 24kHz PCM path (e.g. Deepgram Aura-2) via persistent WebAudio ring buffer
        const contentType = res.headers.get("content-type") || "";
        const audioFormat = res.headers.get("x-lifeos-audio-format") || "";
        if (
          (audioFormat === "pcm" || contentType.includes("audio/pcm")) &&
          index === nextPlayIndexRef.current &&
          !isPlayingQueueRef.current
        ) {
          if (!pcmPlayerRef.current) {
            pcmPlayerRef.current = new PcmStreamPlayer();
          }
          const player = pcmPlayerRef.current;
          player.setOnDrain(() => {
            lastPlaybackEndedAtRef.current = performance.now();
            isPlayingQueueRef.current = false;
            checkIfTurnFullyComplete();
          });
          isPlayingQueueRef.current = true;
          spokenClausesRef.current.push(clean);
          nextPlayIndexRef.current++;
          const ok = await player.playPcmStream(res, 24000, player.getGeneration(), () => {
            activeStatusRef.current = "speaking";
            setStatus("speaking");
          });
          if (!ok && isPlayingQueueRef.current && !player.isPlaying) {
            isPlayingQueueRef.current = false;
          }
          return;
        }

        const blob = await res.blob();
        if (signal?.aborted) return;

        const audioUrl = URL.createObjectURL(blob);
        pendingTTSSlotsRef.current.set(index, { url: audioUrl, text: clean });
        drainOrderedSlots();
      } catch (err: any) {
        if (err.name !== "AbortError") {
          console.error("[VOICE_TTS] Failed to synthesize chunk:", err);
        }
        pendingTTSSlotsRef.current.set(index, { url: "", text: "" });
        drainOrderedSlots();
      } finally {
        inFlightTTSCountRef.current = Math.max(0, inFlightTTSCountRef.current - 1);
        checkIfTurnFullyComplete();
      }
    },
    [drainOrderedSlots, checkIfTurnFullyComplete]
  );

  /**
   * Execute conversational turn through LifeOS Kernel and stream audio sentences
   */
  const processUserSpeech = useCallback(
    async (transcript: string) => {
      const cleanTranscript = transcript.trim();
      if (!cleanTranscript) {
        resetListeningTurn();
        return;
      }

      console.log(`[VOICE] Executing user turn: "${cleanTranscript}"`);
      activeStatusRef.current = "thinking";
      setStatus("thinking");
      setUserTranscript(cleanTranscript);
      setAssistantTranscript("");
      setErrorMessage(null);
      streamEndedRef.current = false;
      inFlightTTSCountRef.current = 0;

      // Reset sequential slot ordering state
      pendingTTSSlotsRef.current.clear();
      nextPlayIndexRef.current = 0;
      totalSentencesRef.current = 0;
      spokenClausesRef.current = [];
      const interruptionContext = pendingInterruptionContextRef.current;
      pendingInterruptionContextRef.current = null;

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      try {
        const convId = conversationIdRef.current;
        const endpoint = convId
          ? `/api/conversations/${encodeURIComponent(convId)}/messages`
          : `/api/conversation`;

        const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const clientRequestId =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? `req_${crypto.randomUUID()}`
            : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            "x-timezone": localTz,
            "x-request-id": clientRequestId,
          },
          body: JSON.stringify({
            requestId: clientRequestId,
            message: cleanTranscript,
            mode: "general",
            streamFormat: "events",
            interactionChannel: "voice",
            voiceTurnContext: interruptionContext || undefined,
            timezone: localTz,
          }),
          signal: abortController.signal,
        });

        if (!response.ok) {
          let errorDetail = `Server error (${response.status})`;
          try {
            const errData = await response.json();
            if (errData?.error?.message || errData?.error) {
              errorDetail = errData.error.message || errData.error;
            }
          } catch (_) { }
          throw new Error(errorDetail);
        }

        if (!response.body) {
          throw new Error("No streaming body received from assistant");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseStreamParser();
        let fullReply = "";
        let sentenceBuffer = "";
        const currentVoice = selectedVoiceRef.current;
        let sentenceIndex = 0;

        const handleParsedEvents = (events: any[]) => {
          for (const ev of events) {
            if (!ev || typeof ev !== "object") continue;
            if (ev.type === "assistant_delta" && ev.text) {
              fullReply += ev.text;
              sentenceBuffer += ev.text;
              setAssistantTranscript((prev) => prev + ev.text);

              const { clauses, remainder } = extractSpokenClauses(
                sentenceBuffer,
                sentenceIndex === 0
              );
              for (const s of clauses) {
                const idx = sentenceIndex++;
                totalSentencesRef.current = sentenceIndex;
                fetchAndQueueSentenceTTS(s, idx, currentVoice, abortController.signal);
              }
              sentenceBuffer = remainder;
            } else if (ev.type === "assistant_final" && typeof ev.text === "string" && ev.text) {
              fullReply = ev.text;
              setAssistantTranscript(ev.text);
            } else if (ev.type === "error") {
              throw new Error(ev.message || "Voice stream failed");
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunkText = decoder.decode(value, { stream: true });
          handleParsedEvents(parser.push(chunkText));
        }

        handleParsedEvents(parser.flush());

        // Finalize any remaining text fragment safely in bite-sized spoken chunks
        if (sentenceBuffer.trim().length > 0) {
          const remainingChunks = sentenceBuffer.trim().match(/[^.!?\n]{1,160}(?:[.!?\n]+|$)|.{1,160}/g) || [sentenceBuffer.trim()];
          for (const chunk of remainingChunks) {
            const cleanChunk = chunk.trim();
            if (cleanChunk.length > 0) {
              const idx = sentenceIndex++;
              totalSentencesRef.current = sentenceIndex;
              fetchAndQueueSentenceTTS(cleanChunk, idx, currentVoice, abortController.signal);
            }
          }
        }

        streamEndedRef.current = true;
        onTurnCompleteRef.current?.(cleanTranscript, fullReply);
        checkIfTurnFullyComplete();
      } catch (err: any) {
        if (err.name === "AbortError") {
          console.log("[VOICE] Turn interrupted by user.");
        } else {
          console.error("[VOICE] Turn execution error:", err);
          setErrorMessage(err.message || "Failed to process turn");
          activeStatusRef.current = "error";
          setStatus("error");
          isProcessingTurnRef.current = false;
        }
      }
    },
    [fetchAndQueueSentenceTTS, checkIfTurnFullyComplete, resetListeningTurn]
  );

  /**
   * Natural full-duplex conversational barge-in:
   * When user speaks while assistant is talking, immediately silence assistant
   * and transition seamlessly to capturing the user's speech.
   */
  const handleBargeIn = useCallback((interimText?: string) => {
    // If not actively speaking or playing audio queue, update interim transcript if present and return
    if (activeStatusRef.current !== "speaking" && !isPlayingQueueRef.current) {
      if (interimText && interimText.trim().length > 0) {
        setUserTranscript(interimText.trim());
        lastSpokenTimestampRef.current = performance.now();
      }
      return;
    }

    console.log("[VOICE] Full-duplex barge-in detected! Silencing assistant immediately...");
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    const interruptedSnapshot = stopAudioPlayback();
    if (interruptedSnapshot.spokenPrefix || interruptedSnapshot.unspokenRemainder) {
      pendingInterruptionContextRef.current = {
        wasInterrupted: true,
        spokenPrefix: interruptedSnapshot.spokenPrefix,
        unspokenRemainder: interruptedSnapshot.unspokenRemainder,
        sessionState: "interrupted",
      };
    }
    streamEndedRef.current = true;
    inFlightTTSCountRef.current = 0;
    isProcessingTurnRef.current = false;

    // Ensure microphone recorder is running to capture user speech
    const stream = mediaStreamRef.current;
    if (stream && (!mediaRecorderRef.current || mediaRecorderRef.current.state === "inactive")) {
      try {
        const mimeType = getBestRecordingMimeType();
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        recordedChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };
        recorder.start(100);
        mediaRecorderRef.current = recorder;
      } catch (_) { }
    }

    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.start();
      } catch (_) { }
    }

    activeStatusRef.current = "listening";
    setStatus("listening");
    speechDetectedRef.current = true;
    const now = performance.now();
    speechStartTimeRef.current = now;
    lastSpokenTimestampRef.current = now;
    consecutiveSpeechFramesRef.current = 0;
    setHasDetectedUserSpeech(true);

    if (interimText && interimText.trim().length > 0) {
      setUserTranscript(interimText.trim());
    } else {
      setUserTranscript("");
    }
  }, [stopAudioPlayback]);

  useEffect(() => {
    handleBargeInRef.current = handleBargeIn;
  }, [handleBargeIn]);

  /**
   * Immediately interrupts the assistant when user speaks or taps interrupt
   */
  const interruptAssistant = useCallback(() => {
    console.log("[VOICE] Interrupted assistant.");
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    stopAudioPlayback();
    streamEndedRef.current = true;
    inFlightTTSCountRef.current = 0;
    isProcessingTurnRef.current = false;
    resetListeningTurn();
  }, [stopAudioPlayback, resetListeningTurn]);

  /**
   * Finalizes speaking turn: stops MediaRecorder, packages recorded audio Blob, and sends to Whisper Turbo
   * @param isManual True if user clicked orb or "Send" button
   */
  const finishSpeakingAndSend = useCallback(
    async (isManual: boolean = false) => {
      // If error, click recovers session
      if (activeStatusRef.current === "error") {
        setErrorMessage(null);
        resetListeningTurn();
        return;
      }

      // If assistant is speaking, manual click acts as an instant interrupt
      if (activeStatusRef.current === "speaking" || isPlayingQueueRef.current) {
        if (isManual) {
          interruptAssistant();
        }
        return;
      }

      // If already processing or not listening, ignore
      if (activeStatusRef.current !== "listening" || isProcessingTurnRef.current) {
        return;
      }

      // If automated trigger but no speech was ever detected, ignore
      if (!isManual && !speechDetectedRef.current) {
        return;
      }

      // Synchronously acquire mutex lock
      isProcessingTurnRef.current = true;
      activeStatusRef.current = "transcribing";
      setStatus("transcribing");

      // Pause live speech recognition during transcription
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch (_) { }
      }

      console.log(`[VOICE] Finalizing turn (manual: ${isManual})...`);

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        // Await onstop to guarantee all timesliced chunks have flushed
        await new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
          try {
            recorder.stop();
          } catch (_) {
            resolve();
          }
        });
      }

      const mimeType = recorder?.mimeType || getBestRecordingMimeType() || "audio/webm";
      const audioBlob = new Blob(recordedChunksRef.current, { type: mimeType });
      recordedChunksRef.current = [];

      // 1. If Web Speech API already transcribed speech live while user spoke, use it immediately (0ms upload delay)
      const liveTranscript = liveTranscriptRef.current?.trim();
      if (liveTranscript && liveTranscript.length > 2) {
        console.log(`[VOICE] Using zero-delay live transcript (${liveTranscript.length} chars): "${liveTranscript}"`);
        await processUserSpeech(liveTranscript);
        return;
      }

      // 2. Fallback to server Whisper transcription if SpeechRecognition was not available
      if (audioBlob.size < 1500) {
        console.log("[VOICE] Audio blob too small (<1.5KB), resuming listening.");
        resetListeningTurn();
        return;
      }

      try {
        let uploadBlob: Blob = audioBlob;
        let filename = mimeType.includes("mp4") ? "user_speech.mp4" : "user_speech.webm";
        try {
          uploadBlob = await encodeAudioBlobToWav16k(audioBlob);
          filename = "user_speech.wav";
        } catch (wavErr) {
          console.warn("[VOICE] WAV conversion skipped, using original blob:", wavErr);
        }

        // 2a. Prefer native Electron local Whisper STT via IPC when WAV conversion succeeded
        const desktopVoice =
          typeof window !== "undefined" ? window.lifeosDesktop?.voiceModels : null;
        if (enginePreferenceRef.current !== "cloud" && desktopVoice && filename.endsWith(".wav")) {
          try {
            const wavBase64 = await blobToBase64(uploadBlob);
            const localRes = await desktopVoice.transcribe(wavBase64);
            setActiveEngine("local");
            const localText = (localRes.text || "").trim();
            if (localText.length > 0) {
              await processUserSpeech(localText);
            } else {
              resetListeningTurn();
            }
            return;
          } catch {
            // Fall through to cloud STT if local model is not installed
          }
        }

        const formData = new FormData();
        formData.append("file", uploadBlob, filename);
        formData.append("engine", enginePreferenceRef.current);

        const res = await fetch("/api/voice/transcribe", {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          let errorMsg = `Transcription failed (${res.status})`;
          try {
            const errData = await res.json();
            if (errData?.error) errorMsg = errData.error;
          } catch (_) { }
          throw new Error(errorMsg);
        }

        const data = await res.json();
        if (data.engine === "local" || data.engine === "cloud") {
          setActiveEngine(data.engine);
        }
        const rawTranscript = (data.text || "").trim();
        console.log(`[VOICE] Whisper (${data.engine || "cloud"}) transcribed in ${data.durationMs}ms: "${rawTranscript}"`);

        if (rawTranscript.length > 0) {
          await processUserSpeech(rawTranscript);
        } else {
          console.log("[VOICE] Empty transcript received. Resuming listening.");
          resetListeningTurn();
        }
      } catch (transcribeErr: any) {
        console.error("[VOICE] Transcription failed:", transcribeErr);
        setErrorMessage(transcribeErr.message || "Failed to transcribe speech.");
        activeStatusRef.current = "error";
        setStatus("error");
        isProcessingTurnRef.current = false;
      }
    },
    [interruptAssistant, resetListeningTurn, processUserSpeech]
  );

  /**
   * Continuous UI animation & real-time Voice Activity Detection (VAD) loop
   */
  const startVADLoop = useCallback(() => {
    const loop = () => {
      const analyser = analyserRef.current;
      const currentStatus = activeStatusRef.current;

      if (analyser) {
        const timeDomainData = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(timeDomainData);

        // Calculate root-mean-square (RMS) energy
        let sumSquares = 0;
        for (let i = 0; i < timeDomainData.length; i++) {
          sumSquares += timeDomainData[i] * timeDomainData[i];
        }
        const rms = Math.sqrt(sumSquares / timeDomainData.length);

        // Visual energy level for fluid orb & soundwaves
        if (currentStatus === "speaking" || currentStatus === "thinking") {
          setAudioLevel((prev) => Math.max(0.08, prev * 0.95));
        } else {
          const energy = Math.max(0, rms - noiseFloorRef.current);
          const visualLevel = Math.min(1, energy * 30);
          setAudioLevel(visualLevel);
        }

        // 1. Full-duplex conversational barge-in VAD while assistant is speaking
        if (currentStatus === "speaking" && !isMutedRef.current) {
          const now = performance.now();
          const bargeInThreshold = Math.max(0.045, noiseFloorRef.current * 3.5 + 0.02);
          if (rms > bargeInThreshold) {
            consecutiveSpeechFramesRef.current++;
            // Require 4 consecutive frames (~65ms) of sustained human speech to trigger barge-in
            if (consecutiveSpeechFramesRef.current >= 4) {
              consecutiveSpeechFramesRef.current = 0;
              console.log(`[VAD] Barge-in energy detected (RMS: ${rms.toFixed(4)} > ${bargeInThreshold.toFixed(4)})`);
              handleBargeIn();
            }
          } else {
            consecutiveSpeechFramesRef.current = 0;
            if (!speechDetectedRef.current && now - turnStartTimeRef.current > 4000) {
              cycleRecorderBuffer();
            }
          }
        }

        // 2. VAD Logic when actively listening
        if (currentStatus === "listening" && !isProcessingTurnRef.current && !isMutedRef.current) {
          const now = performance.now();

          // Adapt noise floor on quiet frames
          if (!speechDetectedRef.current) {
            if (rms < noiseFloorRef.current) {
              noiseFloorRef.current = noiseFloorRef.current * 0.92 + rms * 0.08;
            } else if (rms < noiseFloorRef.current * 1.5) {
              noiseFloorRef.current = noiseFloorRef.current * 0.98 + rms * 0.02;
            }
            noiseFloorRef.current = Math.max(0.005, Math.min(0.03, noiseFloorRef.current));
          }

          // Dynamic conversational thresholds
          const onsetThreshold = Math.max(0.016, noiseFloorRef.current * 2.0 + 0.006);
          const holdThreshold = Math.max(0.009, noiseFloorRef.current * 1.35 + 0.002);

          if (!speechDetectedRef.current) {
            // Awaiting speech onset
            if (rms > onsetThreshold) {
              consecutiveSpeechFramesRef.current++;
              // Require ~50ms of sustained speech
              if (consecutiveSpeechFramesRef.current >= 3) {
                speechDetectedRef.current = true;
                speechStartTimeRef.current = now;
                lastSpokenTimestampRef.current = now;
                setHasDetectedUserSpeech(true);
                console.log(`[VAD] Speech onset detected! RMS: ${rms.toFixed(4)}`);
              }
            } else {
              consecutiveSpeechFramesRef.current = 0;
              // Periodically cycle recorder if idle for > 6 seconds to keep pre-roll fresh
              if (now - turnStartTimeRef.current > 6000) {
                cycleRecorderBuffer();
              }
            }
          } else {
            // Actively speaking or in natural pause
            if (rms >= holdThreshold) {
              lastSpokenTimestampRef.current = now;
            }

            const silenceMs = now - (lastSpokenTimestampRef.current || now);
            const vocalDurationMs = (lastSpokenTimestampRef.current || now) - (speechStartTimeRef.current || now);
            const totalTurnMs = now - (speechStartTimeRef.current || now);

            // Crisp adaptive silence threshold for low-latency turn handoff
            const requiredSilenceMs = vocalDurationMs < 1200 ? 600 : 500;

            if (silenceMs >= requiredSilenceMs) {
              if (vocalDurationMs >= 300) {
                console.log(`[VAD] Natural pause reached (${silenceMs.toFixed(0)}ms >= ${requiredSilenceMs}ms). Submitting turn...`);
                finishSpeakingAndSend(false);
              } else {
                // Short noise blip, discard and resume listening
                speechDetectedRef.current = false;
                setHasDetectedUserSpeech(false);
                speechStartTimeRef.current = null;
                lastSpokenTimestampRef.current = null;
                consecutiveSpeechFramesRef.current = 0;
              }
            } else if (totalTurnMs > 25000) {
              // Safety ceiling
              console.log("[VAD] Maximum turn limit reached. Submitting turn...");
              finishSpeakingAndSend(false);
            }
          }
        }
      }

      animFrameRef.current = requestAnimationFrame(loop);
    };

    animFrameRef.current = requestAnimationFrame(loop);
  }, [cycleRecorderBuffer, finishSpeakingAndSend, handleBargeIn]);

  /**
   * Start the real-time voice session
   */
  const startSession = useCallback(async () => {
    try {
      setErrorMessage(null);
      setUserTranscript("");
      setAssistantTranscript("");
      setHasDetectedUserSpeech(false);
      isProcessingTurnRef.current = false;
      noiseFloorRef.current = 0.008;
      speechDetectedRef.current = false;
      speechStartTimeRef.current = null;
      lastSpokenTimestampRef.current = null;
      consecutiveSpeechFramesRef.current = 0;
      recordedChunksRef.current = [];

      // 1. Prime persistent audio element for autoplay permissions
      if (!reusableAudioRef.current) {
        const audio = new Audio();
        audio.src =
          "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
        audio.play().catch(() => { });
        reusableAudioRef.current = audio;
      }

      // 2. Request microphone with hardware acoustic processing
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      mediaStreamRef.current = stream;

      // 3. Setup AudioContext and AnalyserNode purely for visualization and VAD
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      audioContextRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      analyserRef.current = analyser;

      // 4. Initialize Web Speech API for real-time live transcription display as you speak
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const recognition = new SpeechRec();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = "en-US";

          recognition.onresult = (event: any) => {
            let interim = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              interim += event.results[i][0].transcript;
            }
            const trimmed = interim.trim();
            if (!trimmed) return;

            // Suppress acoustic self-echo while Web TTS playback is active or within 350ms decay window
            if (
              activeStatusRef.current === "speaking" ||
              isPlayingQueueRef.current ||
              performance.now() - lastPlaybackEndedAtRef.current < 350
            ) {
              return;
            }

            if (activeStatusRef.current === "listening") {
              liveTranscriptRef.current = trimmed;
              setUserTranscript(trimmed);
              setHasDetectedUserSpeech(true);
              speechDetectedRef.current = true;
              const now = performance.now();
              if (!speechStartTimeRef.current) speechStartTimeRef.current = now;
              lastSpokenTimestampRef.current = now;
            }
          };

          recognition.onerror = (e: any) => {
            console.warn("[VOICE_INTERIM] SpeechRecognition note:", e.error);
          };

          recognition.onend = () => {
            if (
              (activeStatusRef.current === "listening" || activeStatusRef.current === "speaking") &&
              mediaStreamRef.current
            ) {
              try {
                recognition.start();
              } catch (_) { }
            }
          };

          try {
            recognition.start();
            speechRecognitionRef.current = recognition;
          } catch (_) { }
        } catch (recErr) {
          console.warn("[VOICE] SpeechRecognition init error:", recErr);
        }
      }

      // 5. Start native MediaRecorder turn & VAD loop
      startRecordingTurn();
      startVADLoop();
    } catch (err: any) {
      console.error("[VOICE] Microphone initialization error:", err);
      setErrorMessage(
        err.name === "NotAllowedError"
          ? "Microphone access was denied. Please allow microphone permissions in your browser address bar."
          : `Failed to initialize microphone: ${err.message}`
      );
      activeStatusRef.current = "error";
      setStatus("error");
    }
  }, [startRecordingTurn, startVADLoop]);

  /**
   * End the real-time voice session and clean up all hardware resources
   */
  const endSession = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.onresult = null;
        speechRecognitionRef.current.onerror = null;
        speechRecognitionRef.current.onend = null;
        speechRecognitionRef.current.stop();
      } catch (_) { }
      speechRecognitionRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch (_) { }
      mediaRecorderRef.current = null;
    }

    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch (_) { }
      analyserRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }

    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch (_) { }
      audioContextRef.current = null;
    }

    stopAudioPlayback();
    isProcessingTurnRef.current = false;
    activeStatusRef.current = "idle";
    setStatus("idle");
    setAudioLevel(0);
    setHasDetectedUserSpeech(false);
    recordedChunksRef.current = [];
  }, [stopAudioPlayback]);

  /**
   * Toggle mute
   */
  const toggleMute = useCallback(() => {
    if (mediaStreamRef.current) {
      const audioTracks = mediaStreamRef.current.getAudioTracks();
      const willMute = !isMuted;
      audioTracks.forEach((track) => {
        track.enabled = !willMute;
      });
      setIsMuted(willMute);
    }
  }, [isMuted]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      endSession();
    };
  }, [endSession]);

  return {
    status,
    audioLevel,
    isMuted,
    hasDetectedUserSpeech,
    selectedVoice,
    setSelectedVoice,
    userTranscript,
    assistantTranscript,
    errorMessage,
    activeEngine,
    startSession,
    endSession,
    toggleMute,
    interruptAssistant,
    finishSpeakingAndSend: () => finishSpeakingAndSend(true),
  };
}
