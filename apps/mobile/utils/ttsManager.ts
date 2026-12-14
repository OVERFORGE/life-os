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

/**
 * Splits a streaming assistant response buffer into complete sentences ready for TTS
 * and any trailing incomplete fragment.
 */
export function splitIntoSpeechSentences(buffer: string): {
  ready: string[];
  remainder: string;
} {
  const ready: string[] = [];
  let cursor = 0;
  const regex = /([^.!?]+[.!?]+)(?:\s+|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(buffer)) !== null) {
    const sentence = match[1].trim();
    if (sentence.length > 0) {
      ready.push(sentence);
    }
    cursor = regex.lastIndex;
  }
  return {
    ready,
    remainder: buffer.slice(cursor),
  };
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
