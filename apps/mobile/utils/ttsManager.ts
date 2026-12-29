import * as Speech from 'expo-speech';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import type { AudioPlayer } from 'expo-audio';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { File as ExpoFsFile } from 'expo-file-system';
import { fetchWithAuth } from './api';
import { getSecureSession } from './secureSession';
import { stripThinkTags } from './thinkFilter';
import { MobileVoiceModelManager } from '../services/localVoice/MobileVoiceModelManager';
import { resolveKokoroVoice } from '../services/localVoice/voiceModelRegistry';

import { NativeModules, Platform } from 'react-native';
import { getBaseUrl } from './api';

function getNativePcmAudio(): {
  streamPcmPost: (url: string, bearerToken: string, jsonBody: string) => Promise<string>;
  playWavFile: (filePath: string) => Promise<string>;
  stopImmediate: () => void;
  release: () => void;
} | null {
  if (Platform.OS !== 'android') return null;
  const mod = NativeModules?.LifeOsPcmAudio;
  return mod && typeof mod.streamPcmPost === 'function' ? mod : null;
}

let audioModeConfiguredForSession = false;
async function ensureAudioModeOnce() {
  if (audioModeConfiguredForSession) return;
  audioModeConfiguredForSession = true;
  await setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
    shouldPlayInBackground: true,
  }).catch(() => {
    audioModeConfiguredForSession = false;
  });
}

export function splitIntoSpeechClauses(
  buffer: string,
  isFirstChunk: boolean
): {
  ready: string[];
  remainder: string;
} {
  const ready: string[] = [];
  let working = buffer;

  if (isFirstChunk) {
    const firstSentence = working.match(
      /^(.{18,}?(?:[.!?]+(?=\s|$)|\n+))([\s\S]*)$/
    );
    if (firstSentence) {
      const c = firstSentence[1].trim();
      if (c.length > 0) ready.push(c);
      working = firstSentence[2];
    } else if (working.length >= 65) {
      // Only break at soft punctuation when the opening sentence is already long (>= 55 chars)
      const softBreak = working.slice(55, 160).search(/[;:—,](\s|$)/);
      if (softBreak !== -1) {
        const splitPos = 55 + softBreak + 1;
        const c = working.slice(0, splitPos).trim();
        if (c.length > 0) ready.push(c);
        working = working.slice(splitPos);
      }
    }
  }

  let cursor = 0;
  const regex = /([^.!?\n]{3,}[.!?]+(?:\s+|$)|[^\n]{12,}\n+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(working)) !== null) {
    const sentence = match[1].trim();
    if (sentence.length > 0) {
      ready.push(sentence);
    }
    cursor = regex.lastIndex;
  }

  let remainder = working.slice(cursor);
  if (remainder.length > 220) {
    const splitIdx = Math.max(remainder.lastIndexOf(',', 220), remainder.lastIndexOf(' ', 220));
    if (splitIdx > 60) {
      const chunk = remainder.slice(0, splitIdx).trim();
      if (chunk.length > 0) ready.push(chunk + '.');
      remainder = remainder.slice(splitIdx + 1);
    }
  }

  return { ready, remainder };
}

/**
 * Splits a streaming assistant response buffer into complete sentences ready for TTS
 * and any trailing incomplete fragment.
 */
export function splitIntoSpeechSentences(buffer: string): {
  ready: string[];
  remainder: string;
} {
  return splitIntoSpeechClauses(buffer, false);
}

let activePlayer: AudioPlayer | null = null;
let activeSubscription: { remove: () => void } | null = null;
let activeTempFile: ExpoFsFile | null = null;
let playbackGeneration = 0;

function cleanupActiveTempFile() {
  if (activeTempFile) {
    try {
      if (activeTempFile.exists) {
        activeTempFile.delete();
      }
    } catch (_) {}
    activeTempFile = null;
  }
}

/**
 * Audio chime indicator.
 * Does NOT speak the word "Chime" (fixed robotic speech artifact).
 */
export async function playChime() {
  try {
    if (activePlayer) {
      activePlayer.pause();
      activePlayer.remove();
      activePlayer = null;
    }
    cleanupActiveTempFile();
  } catch (e) {
    console.warn("Failed to play chime", e);
  }
}

/**
 * Sanitizes markdown, asterisks, brackets, and code blocks
 * for clean, natural conversational cadence.
 */
function sanitizeSpeechText(text: string): string {
  return stripThinkTags(text)
    .replace(/<[^>]+>/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^[#>-]+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAudioSpeaking(): boolean {
  return activePlayer !== null;
}

/**
 * Streams studio-grade neural voice synthesis from the LifeOS backend via expo-audio.
 * Falls back to expo-speech if offline or network unreachable.
 */
export async function speakAndListen(text: string, onFinish: () => void, voice?: string) {
  try {
    // 1. Configure audio mode for high-fidelity playback while allowing microphone capture (full-duplex)
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    });

    const cleanText = sanitizeSpeechText(text);
    if (!cleanText) {
      onFinish();
      return;
    }

    // 2. Stop and release any existing sound
    await stopSpeaking();
    const myGeneration = ++playbackGeneration;

    const snap = await MobileVoiceModelManager.initialize().catch(() => MobileVoiceModelManager.getSnapshot());
    const resolvedVoice = resolveKokoroVoice(voice || snap.localVoice);
    const cloudVoice = voice && !voice.startsWith('bm_') && !voice.startsWith('af_') ? voice : resolvedVoice.edgeVoice;

    // 2B. Try on-device Kokoro-82M Int8 TTS first if installed and preferred
    try {
      const { synthesizeLocalSpeech } = await import('../services/localVoice/MobileLocalVoiceRuntime');
      const localSynth = await synthesizeLocalSpeech(cleanText, resolvedVoice.id);
      if (myGeneration !== playbackGeneration) return;
      if (localSynth?.uri) {
        const player = createAudioPlayer(localSynth.uri);
        activePlayer = player;
        let localFinished = false;
        let safetyTimer: ReturnType<typeof setTimeout> | null = null;
        const finishLocal = () => {
          if (localFinished) return;
          localFinished = true;
          if (safetyTimer) clearTimeout(safetyTimer);
          if (activeSubscription) {
            activeSubscription.remove();
            activeSubscription = null;
          }
          if (activePlayer === player) {
            try {
              player.remove();
            } catch (_) {}
            activePlayer = null;
          }
          setTimeout(onFinish, 220);
        };
        safetyTimer = setTimeout(finishLocal, Math.max(15000, cleanText.length * 140));
        activeSubscription = player.addListener('playbackStatusUpdate', (status) => {
          if (status.didJustFinish || status.playbackState === 'finished') {
            finishLocal();
          }
        });
        player.play();
        return;
      }
    } catch {
      // Fall back to cloud TTS
    }

    // 3. Read personalization metadata for POST body (never URL query parameters)
    let userName: string | undefined;
    let phoneticName: string | undefined;
    try {
      const session = await getSecureSession();
      const storedName = session?.userName || (await AsyncStorage.getItem('user_name'));
      const storedPhonetic = await AsyncStorage.getItem('user_phonetic_name');
      if (storedName) userName = storedName;
      if (storedPhonetic) phoneticName = storedPhonetic;
    } catch (_) {}

    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const ttsTimer = controller ? setTimeout(() => controller.abort(), 12000) : null;
      let response: Response;
      try {
        response = await fetchWithAuth('/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            text: cleanText,
            voice: cloudVoice,
            localVoice: resolvedVoice.id,
            ...(userName ? { userName } : {}),
            ...(phoneticName ? { phoneticName } : {}),
          }),
        });
      } finally {
        if (ttsTimer) clearTimeout(ttsTimer);
      }

      if (myGeneration !== playbackGeneration) {
        return;
      }

      if (!response.ok) {
        throw new Error(`TTS HTTP ${response.status}`);
      }

      const audioBuffer = await response.arrayBuffer();
      if (myGeneration !== playbackGeneration) {
        return;
      }

      const bytes = new Uint8Array(audioBuffer);
      if (bytes.byteLength === 0) {
        throw new Error('TTS returned empty audio payload');
      }

      const contentType = response.headers.get('content-type') || '';
      const ext = contentType.includes('wav') ? 'wav' : 'mp3';
      const { File, Paths } = await import('expo-file-system');
      const tempFile = new File(
        Paths.cache,
        `tts_priv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`
      );
      tempFile.create({ intermediates: true, overwrite: true });
      tempFile.write(bytes);

      if (myGeneration !== playbackGeneration) {
        try {
          if (tempFile.exists) tempFile.delete();
        } catch (_) {}
        return;
      }

      activeTempFile = tempFile;
      const player = createAudioPlayer(tempFile.uri);
      activePlayer = player;

      let finished = false;
      let playbackFailsafe: ReturnType<typeof setTimeout> | null = null;
      const finishOnce = () => {
        if (finished) return;
        finished = true;
        if (playbackFailsafe) clearTimeout(playbackFailsafe);
        if (activeSubscription) {
          activeSubscription.remove();
          activeSubscription = null;
        }
        if (activePlayer === player) {
          try {
            player.remove();
          } catch (_) {}
          activePlayer = null;
        }
        cleanupActiveTempFile();
        setTimeout(onFinish, 250);
      };

      playbackFailsafe = setTimeout(finishOnce, Math.max(15000, cleanText.length * 140));
      activeSubscription = player.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish || status.playbackState === 'finished') {
          finishOnce();
        }
      });

      player.play();
    } catch (streamError) {
      cleanupActiveTempFile();
      if (myGeneration !== playbackGeneration) {
        return;
      }
      console.warn('[MOBILE_TTS] Authenticated TTS synthesis failed, falling back to local TTS');
      
      // Graceful offline fallback using expo-speech with British male voice preference
      let fallbackVoice: string | undefined;
      try {
        const voices = await Speech.getAvailableVoicesAsync();
        // Prefer a British English male voice to match the Aven identity
        const britishMale = voices.find(v => 
          v.language?.startsWith('en-GB') && 
          (v.name?.toLowerCase().includes('male') || v.identifier?.toLowerCase().includes('male'))
        );
        const anyBritish = voices.find(v => v.language?.startsWith('en-GB'));
        fallbackVoice = (britishMale || anyBritish)?.identifier;
      } catch (_) {}

      Speech.speak(cleanText, {
        voice: fallbackVoice,
        language: 'en-GB',
        rate: 1.0,
        pitch: 0.9,
        onDone: () => {
          if (myGeneration === playbackGeneration) {
            setTimeout(onFinish, 250);
          }
        },
        onError: () => {
          if (myGeneration === playbackGeneration) {
            onFinish();
          }
        },
        onStopped: () => {
          // Only fire onFinish if not explicitly stopped by barge-in/stopSpeaking()
          if (myGeneration === playbackGeneration) {
            onFinish();
          }
        },
      });
    }
  } catch (e) {
    console.error('Failed speakAndListen:', e);
    onFinish();
  }
}

/**
 * Instantly terminates active speech playback for seamless barge-in interruption.
 */
export async function stopSpeaking() {
  playbackGeneration++;
  Speech.stop();
  const nativePcm = getNativePcmAudio();
  if (nativePcm) {
    try { nativePcm.stopImmediate(); } catch (_) {}
  }
  if (activeSubscription) {
    activeSubscription.remove();
    activeSubscription = null;
  }
  if (activePlayer) {
    try {
      activePlayer.pause();
      activePlayer.remove();
    } catch (_) {}
    activePlayer = null;
  }
  cleanupActiveTempFile();
}

interface PreparedClause {
  text: string;
  uri: string | null;
  tempFile: ExpoFsFile | null;
  useFallbackSpeech: boolean;
}

/**
 * 2-slot parallel prefetch TTS queue for low-latency gapless mobile voice playback.
 * While clause N plays, clause N+1 is already synthesizing in the background.
 */
export class StreamingTtsQueue {
  private pendingTexts: string[] = [];
  private spokenTexts: string[] = [];
  private nextPrefetchPromise: Promise<PreparedClause> | null = null;
  private isRunning = false;
  private streamDone = false;
  private aborted = false;
  private generation = 0;
  private onStartSpeaking?: () => void;
  private onAllDone?: () => void;
  private voice?: string;

  constructor(opts?: {
    voice?: string;
    onStartSpeaking?: () => void;
    onAllDone?: () => void;
  }) {
    this.voice = opts?.voice;
    this.onStartSpeaking = opts?.onStartSpeaking;
    this.onAllDone = opts?.onAllDone;
  }

  enqueue(clause: string) {
    if (this.aborted) return;
    const clean = sanitizeSpeechText(clause);
    if (!clean) return;
    this.pendingTexts.push(clean);
    if (!this.isRunning) {
      void this.runLoop();
    }
  }

  markStreamFinished() {
    this.streamDone = true;
    if (!this.isRunning && this.pendingTexts.length === 0 && !this.nextPrefetchPromise) {
      this.onAllDone?.();
    }
  }

  async interrupt(): Promise<{ spokenPrefix: string; unspokenRemainder: string }> {
    this.aborted = true;
    this.generation++;
    const spokenPrefix = this.spokenTexts.join(' ').trim();
    const unspokenRemainder = this.pendingTexts.join(' ').trim();
    this.pendingTexts = [];
    this.nextPrefetchPromise = null;
    this.isRunning = false;
    await stopSpeaking();
    return { spokenPrefix, unspokenRemainder };
  }

  private async prepareClause(text: string, myGen: number): Promise<PreparedClause> {
    if (this.aborted || myGen !== this.generation) {
      return { text, uri: null, tempFile: null, useFallbackSpeech: false };
    }

    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
      });

      const snap = await MobileVoiceModelManager.initialize().catch(() => MobileVoiceModelManager.getSnapshot());
      const resolvedVoice = resolveKokoroVoice(this.voice || snap.localVoice);
      const cloudVoice =
        this.voice && !this.voice.startsWith('bm_') && !this.voice.startsWith('af_')
          ? this.voice
          : resolvedVoice.edgeVoice;

      // 1. Try local Kokoro-82M Int8 first when ready
      try {
        const { synthesizeLocalSpeech } = await import('../services/localVoice/MobileLocalVoiceRuntime');
        const localSynth = await synthesizeLocalSpeech(text, resolvedVoice.id);
        if (this.aborted || myGen !== this.generation) {
          return { text, uri: null, tempFile: null, useFallbackSpeech: false };
        }
        if (localSynth?.uri) {
          return { text, uri: localSynth.uri, tempFile: null, useFallbackSpeech: false };
        }
      } catch {
        // Fall through to cloud TTS
      }

      // 2. Cloud streaming /voice/tts with 8s timeout
      let userName: string | undefined;
      let phoneticName: string | undefined;
      try {
        const session = await getSecureSession();
        const storedName = session?.userName || (await AsyncStorage.getItem('user_name'));
        const storedPhonetic = await AsyncStorage.getItem('user_phonetic_name');
        if (storedName) userName = storedName;
        if (storedPhonetic) phoneticName = storedPhonetic;
      } catch (_) {}

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      try {
        const response = await fetchWithAuth('/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            text,
            voice: cloudVoice,
            localVoice: resolvedVoice.id,
            ...(userName ? { userName } : {}),
            ...(phoneticName ? { phoneticName } : {}),
          }),
        });
        if (!response.ok) throw new Error(`TTS HTTP ${response.status}`);
        const audioBuffer = await response.arrayBuffer();
        if (this.aborted || myGen !== this.generation) {
          return { text, uri: null, tempFile: null, useFallbackSpeech: false };
        }
        const bytes = new Uint8Array(audioBuffer);
        if (bytes.byteLength === 0) throw new Error('Empty TTS audio');

        const contentType = response.headers.get('content-type') || '';
        const ext = contentType.includes('wav') ? 'wav' : 'mp3';
        const { File, Paths } = await import('expo-file-system');
        const tempFile = new File(
          Paths.cache,
          `tts_q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`
        );
        tempFile.create({ intermediates: true, overwrite: true });
        tempFile.write(bytes);
        return { text, uri: tempFile.uri, tempFile, useFallbackSpeech: false };
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch {
      return { text, uri: null, tempFile: null, useFallbackSpeech: true };
    }
  }

  private async playPrepared(item: PreparedClause, myGen: number): Promise<void> {
    if (this.aborted || myGen !== this.generation) {
      if (item.tempFile) {
        try { if (item.tempFile.exists) item.tempFile.delete(); } catch (_) {}
      }
      return;
    }

    this.spokenTexts.push(item.text);

    if (item.uri && !item.useFallbackSpeech) {
      await new Promise<void>((resolve) => {
        const player = createAudioPlayer(item.uri!);
        activePlayer = player;
        activeTempFile = item.tempFile;
        let done = false;
        let failsafe: ReturnType<typeof setTimeout> | null = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (failsafe) clearTimeout(failsafe);
          if (activeSubscription) {
            activeSubscription.remove();
            activeSubscription = null;
          }
          if (activePlayer === player) {
            try { player.remove(); } catch (_) {}
            activePlayer = null;
          }
          cleanupActiveTempFile();
          resolve();
        };
        failsafe = setTimeout(finish, Math.max(12000, item.text.length * 140));
        activeSubscription = player.addListener('playbackStatusUpdate', (status) => {
          if (status.didJustFinish || status.playbackState === 'finished') {
            finish();
          }
        });
        player.play();
      });
      return;
    }

    // Fallback to expo-speech
    await new Promise<void>((resolve) => {
      Speech.speak(item.text, {
        language: 'en-GB',
        rate: 1.0,
        pitch: 0.9,
        onDone: () => resolve(),
        onError: () => resolve(),
        onStopped: () => resolve(),
      });
    });
  }

  private async playSentenceSerialized(text: string, myGen: number): Promise<void> {
    if (this.aborted || myGen !== this.generation) return;

    await ensureAudioModeOnce();
    const snap = await MobileVoiceModelManager.initialize().catch(() => MobileVoiceModelManager.getSnapshot());
    const resolvedVoice = resolveKokoroVoice(this.voice || snap.localVoice);
    const cloudVoice =
      this.voice && !this.voice.startsWith('bm_') && !this.voice.startsWith('af_')
        ? this.voice
        : resolvedVoice.edgeVoice;

    this.spokenTexts.push(text);
    const nativePcm = getNativePcmAudio();

    // 1. Primary Android B+C path: persistent native AudioTrack/MediaPlayer streaming from /api/voice/tts?format=pcm
    if (nativePcm) {
      try {
        const session = await getSecureSession().catch(() => null);
        const token = session?.token || '';
        const baseUrl = getBaseUrl().replace(/\/+$/, '');
        const userName = session?.userName || (await AsyncStorage.getItem('user_name').catch(() => null)) || undefined;
        const phoneticName = (await AsyncStorage.getItem('user_phonetic_name').catch(() => null)) || undefined;
        const body = JSON.stringify({
          text,
          voice: cloudVoice,
          localVoice: resolvedVoice.id,
          engine: 'cloud',
          format: 'pcm',
          ...(userName ? { userName } : {}),
          ...(phoneticName ? { phoneticName } : {}),
        });
        this.onStartSpeaking?.();
        const res = await nativePcm.streamPcmPost(`${baseUrl}/voice/tts`, token, body);
        if (res === 'pcm_done' || res === 'mp3_done' || res === 'wav_done' || res === 'cancelled') {
          return;
        }
      } catch {
        // Fall through cleanly to serialized local Sherpa-ONNX offline synthesis
      }
    }

    if (this.aborted || myGen !== this.generation) return;

    // 2. Serialized local Sherpa-ONNX offline fallback (never called concurrently!)
    try {
      const { synthesizeLocalSpeech } = await import('../services/localVoice/MobileLocalVoiceRuntime');
      const localSynth = await synthesizeLocalSpeech(text, resolvedVoice.id);
      if (this.aborted || myGen !== this.generation) return;
      if (localSynth?.uri) {
        this.onStartSpeaking?.();
        if (nativePcm) {
          await nativePcm.playWavFile(localSynth.uri);
          return;
        }
        await this.playPrepared({ text, uri: localSynth.uri, tempFile: null, useFallbackSpeech: false }, myGen);
        return;
      }
    } catch {
      // Fall through to expo-speech
    }

    if (this.aborted || myGen !== this.generation) return;

    // 3. Final fallback: non-native / iOS / Expo Go cloud fetch or expo-speech
    const prepared = await this.prepareClause(text, myGen);
    if (this.aborted || myGen !== this.generation) {
      if (prepared.tempFile) {
        try { if (prepared.tempFile.exists) prepared.tempFile.delete(); } catch (_) {}
      }
      return;
    }
    this.onStartSpeaking?.();
    await this.playPrepared(prepared, myGen);
  }

  private async runLoop() {
    if (this.isRunning) return;
    this.isRunning = true;
    const myGen = this.generation;

    while (!this.aborted && myGen === this.generation) {
      const nextText = this.pendingTexts.shift();
      if (!nextText) break;
      await this.playSentenceSerialized(nextText, myGen);
    }

    this.isRunning = false;
    if (!this.aborted && myGen === this.generation && this.streamDone && this.pendingTexts.length === 0) {
      this.onAllDone?.();
    }
  }
}
