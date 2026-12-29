import { MobileVoiceModelManager, isExpoGoEnvironment } from './MobileVoiceModelManager';
import { resolveKokoroVoice, type LocalVoiceId } from './voiceModelRegistry';

let cachedWhisperCtx: any = null;
let cachedWhisperPath: string | null = null;
let cachedTtsInitializedDir: string | null = null;
// Strict single-flight mutex prevents concurrent native C++ SherpaOnnx calls from colliding
let localTtsMutex: Promise<unknown> = Promise.resolve();

function stripFileScheme(uri: string): string {
  return uri.startsWith('file://') ? uri.replace(/^file:\/\//, '') : uri;
}

function getFileSystemLegacy(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system/legacy');
  } catch {
    return null;
  }
}

export function isNativeLocalVoiceSupported(): boolean {
  if (isExpoGoEnvironment()) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NativeModules } = require('react-native');
    const hasWhisper = Boolean(NativeModules?.RNWhisper);
    const hasSherpa = Boolean(NativeModules?.SherpaOnnx);
    return hasWhisper || hasSherpa;
  } catch {
    return false;
  }
}

export async function transcribeLocalWav(audioUri: string): Promise<{ text: string } | null> {
  if (isExpoGoEnvironment()) return null;
  const snap = await MobileVoiceModelManager.initialize();
  if (!snap.preferLocalVoice || snap.sttState !== 'ready' || !snap.sttModelPath) {
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const whisperMod = require('whisper.rn');
    const initWhisper = whisperMod?.initWhisper;
    if (typeof initWhisper !== 'function') return null;

    const modelPath = stripFileScheme(snap.sttModelPath);
    if (!cachedWhisperCtx || cachedWhisperPath !== modelPath) {
      if (cachedWhisperCtx?.release) {
        await cachedWhisperCtx.release().catch(() => {});
      }
      cachedWhisperCtx = await initWhisper({ filePath: modelPath });
      cachedWhisperPath = modelPath;
    }

    const wavPath = stripFileScheme(audioUri);
    const { promise } = cachedWhisperCtx.transcribe(wavPath, { language: 'en' });
    const res = await promise;
    const text = typeof res?.result === 'string' ? res.result.trim() : '';
    if (!text) return null;
    return { text };
  } catch (err) {
    console.warn('[MobileLocalVoiceRuntime] Local Whisper STT unavailable, falling back to cloud:', err);
    return null;
  }
}

export async function synthesizeLocalSpeech(
  text: string,
  voiceId?: LocalVoiceId | string | null
): Promise<{ uri: string } | null> {
  if (isExpoGoEnvironment()) return null;
  const snap = await MobileVoiceModelManager.initialize();
  if (!snap.preferLocalVoice || snap.ttsState !== 'ready' || !snap.ttsModelDir) {
    return null;
  }

  const run = localTtsMutex.then(async (): Promise<{ uri: string } | null> => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sherpaMod = require('@siteed/sherpa-onnx.rn');
      const TTS = sherpaMod?.TTS ?? sherpaMod?.default?.TTS;
      if (!TTS?.initialize || !TTS?.generateSpeech) return null;

      const modelDir = stripFileScheme(snap.ttsModelDir!);
      if (cachedTtsInitializedDir !== modelDir) {
        const initRes = await TTS.initialize({
          modelDir,
          ttsModelType: 'kokoro',
          modelFile: 'model.int8.onnx',
          voicesFile: 'voices.bin',
          tokensFile: 'tokens.txt',
          lexiconFile: 'lexicon-us-en.txt,lexicon-gb-en.txt',
          lang: 'en',
          numThreads: 2,
        });
        if (!initRes?.success) return null;
        cachedTtsInitializedDir = modelDir;
      }

      const voice = resolveKokoroVoice(voiceId || snap.localVoice);
      const result = await TTS.generateSpeech(text, {
        speakerId: voice.speakerId,
        speakingRate: 1.0,
        playAudio: false,
      });
      const outPath: string | undefined =
        result?.success && typeof result?.filePath === 'string'
          ? result.filePath
          : undefined;
      if (outPath) {
        const uri = outPath.startsWith('file://') ? outPath : `file://${outPath}`;
        return { uri };
      }
      return null;
    } catch (err) {
      console.warn('[MobileLocalVoiceRuntime] Local Kokoro TTS unavailable, falling back to cloud:', err);
      return null;
    }
  });
  localTtsMutex = run.catch(() => null);
  return run;
}

export interface RealtimeTranscriptionHandle {
  stop: () => Promise<void>;
}

/**
 * Starts live streaming transcription using whisper.rn's transcribeRealtime when
 * the local Whisper model is installed and supported; returns null otherwise so
 * callers cleanly fall back to fast VAD + batch transcription.
 */
export async function startRealtimeTranscription(
  onPartial: (text: string) => void,
  onFinal?: (text: string) => void
): Promise<RealtimeTranscriptionHandle | null> {
  if (isExpoGoEnvironment()) return null;
  const snap = await MobileVoiceModelManager.initialize().catch(() => null);
  if (!snap?.preferLocalVoice || snap.sttState !== 'ready' || !snap.sttModelPath) {
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const whisperMod = require('whisper.rn');
    const initWhisper = whisperMod?.initWhisper;
    if (typeof initWhisper !== 'function') return null;

    const modelPath = stripFileScheme(snap.sttModelPath);
    if (!cachedWhisperCtx || cachedWhisperPath !== modelPath) {
      if (cachedWhisperCtx?.release) {
        await cachedWhisperCtx.release().catch(() => {});
      }
      cachedWhisperCtx = await initWhisper({ filePath: modelPath });
      cachedWhisperPath = modelPath;
    }

    if (typeof cachedWhisperCtx?.transcribeRealtime !== 'function') {
      return null;
    }

    const { stop, subscribe } = await cachedWhisperCtx.transcribeRealtime({
      language: 'en',
      realtimeAudioSec: 30,
      realtimeAudioSliceSec: 2,
    });

    subscribe((evt: any) => {
      const txt = typeof evt?.data?.result === 'string' ? evt.data.result.trim() : '';
      if (!txt) return;
      if (evt?.isCapturing) {
        onPartial(txt);
      } else {
        onFinal?.(txt);
      }
    });

    return {
      stop: async () => {
        try {
          await stop();
        } catch {
          // Non-fatal
        }
      },
    };
  } catch (err) {
    console.warn('[MobileLocalVoiceRuntime] Realtime Whisper STT unavailable:', err);
    return null;
  }
}

export async function releaseLocalVoiceRuntimes(): Promise<void> {
  try {
    if (cachedWhisperCtx?.release) {
      await cachedWhisperCtx.release();
    }
  } catch {
    // Ignore
  }
  cachedWhisperCtx = null;
  cachedWhisperPath = null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sherpaMod = require('@siteed/sherpa-onnx.rn');
    const TTS = sherpaMod?.TTS ?? sherpaMod?.default?.TTS;
    if (TTS?.release) {
      await TTS.release();
    }
  } catch {
    // Ignore
  }
  cachedTtsInitializedDir = null;
}
