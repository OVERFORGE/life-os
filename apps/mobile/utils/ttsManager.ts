import * as Speech from 'expo-speech';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import type { AudioPlayer } from 'expo-audio';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { File as ExpoFsFile } from 'expo-file-system';
import { fetchWithAuth } from './api';
import { getSecureSession } from './secureSession';
import { stripThinkTags } from './thinkFilter';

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
export async function speakAndListen(text: string, onFinish: () => void, voice: string = 'en-GB-RyanNeural') {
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
            voice,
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

      const { File, Paths } = await import('expo-file-system');
      const tempFile = new File(
        Paths.cache,
        `tts_priv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp3`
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
      const finishOnce = () => {
        if (finished) return;
        finished = true;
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
        setTimeout(onFinish, 350);
      };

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
          setTimeout(onFinish, 350);
        },
        onError: () => {
          onFinish();
        },
        onStopped: () => {
          onFinish();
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
