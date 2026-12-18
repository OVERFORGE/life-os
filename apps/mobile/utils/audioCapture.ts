import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import type { AudioRecorder, RecorderState, RecordingOptions } from 'expo-audio';

export const CLOUD_STT_CONSENT_KEY = '@lifeos_allow_cloud_stt';


// Build 16kHz mono WAV RecordingOptions (zero transcoding for local whisper.rn + server Whisper)
// with metering enabled for VAD/visualizer and voice_communication on Android.
const VOICE_RECORDING_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  extension: '.wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 256000,
  isMeteringEnabled: true,
  android: {
    ...RecordingPresets.HIGH_QUALITY.android,
    extension: '.wav',
    sampleRate: 16000,
    audioSource: 'voice_communication' as const,
  },
  ios: {
    ...RecordingPresets.HIGH_QUALITY.ios,
    extension: '.wav',
    sampleRate: 16000,
    outputFormat: 'lpcm' as any,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
};

export interface VoiceRecorderOptions {
  isBargeIn?: boolean;
  onBargeIn?: () => void;
  onVolume?: (volume: number, db: number) => void;
  onSpeechDetected?: () => void;
  onIdleTimeout?: () => void;
}

/**
 * Resets AVAudioSession / Android AudioFocus to speaker playback mode after mic capture
 * so TTS speech routes through the loudspeaker on iOS and Android (MOB-IOS-004).
 */
export async function releaseAudioSessionForPlayback(): Promise<void> {
  try {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    });
  } catch {
    // Non-fatal in headless / test environments
  }
}

export class VoiceRecorder {
  private recorder: AudioRecorder | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private pollingInterval: ReturnType<typeof setInterval> | null = null;
  private onSilenceCb: ((uri: string | null) => void) | null = null;
  private onBargeInCb: (() => void) | null = null;
  private onVolumeCb: ((volume: number, db: number) => void) | null = null;
  private onSpeechDetectedCb: (() => void) | null = null;
  private onIdleTimeoutCb: (() => void) | null = null;
  private isBargeInActive = false;
  private hasDetectedSpeech = false;
  private speechStartTime: number | null = null;
  private lastSpeechTime: number | null = null;
  private peakMetering = -160;
  private stopPromise: Promise<string | null> | null = null;

  async startRecording(
    onSilence: (uri: string | null) => void,
    options?: VoiceRecorderOptions
  ): Promise<boolean> {
    try {
      // Cancel any existing recording
      await this.cleanupRecorder();

      this.onSilenceCb = onSilence;
      this.onBargeInCb = options?.onBargeIn || null;
      this.onVolumeCb = options?.onVolume || null;
      this.onSpeechDetectedCb = options?.onSpeechDetected || null;
      this.onIdleTimeoutCb = options?.onIdleTimeout || null;
      this.isBargeInActive = options?.isBargeIn || false;
      this.hasDetectedSpeech = false;
      this.speechStartTime = null;
      this.lastSpeechTime = null;
      this.peakMetering = -160;

      let perm = await getRecordingPermissionsAsync();
      if (perm.status !== 'granted') {
        perm = await requestRecordingPermissionsAsync();
      }
      if (perm.status !== 'granted') {
        console.log('[VoiceRecorder] Audio permission not granted.');
        return false;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
      });

      console.log('[VoiceRecorder] Creating AudioRecorder with options:', JSON.stringify(VOICE_RECORDING_OPTIONS));
      const AudioRecorderCtor = (AudioModule as unknown as { AudioRecorder: new (opts: RecordingOptions) => AudioRecorder }).AudioRecorder;
      const recorder = new AudioRecorderCtor(VOICE_RECORDING_OPTIONS);
      console.log('[VoiceRecorder] Preparing to record...');
      await recorder.prepareToRecordAsync(VOICE_RECORDING_OPTIONS);
      console.log('[VoiceRecorder] Starting recording...');
      recorder.record();
      this.recorder = recorder;

      // Start metering polling interval (every 80ms) for high-responsiveness VAD and visualizer
      let pollCount = 0;
      this.pollingInterval = setInterval(() => {
        if (!this.recorder) return;
        try {
          const status = this.recorder.getStatus();
          pollCount++;
          if (pollCount <= 3 || pollCount % 30 === 0) {
            console.log('[VoiceRecorder] Poll #' + pollCount + ' status:', JSON.stringify(status));
          }
          this.onStatusUpdate(status);
        } catch (e) {
          console.warn('[VoiceRecorder] getStatus error:', e);
        }
      }, 80);

      return true;
    } catch (err) {
      console.error('Failed to start recording', err);
      await this.cleanupRecorder();
      return false;
    }
  }

  private onStatusUpdate(status: RecorderState) {
    if (!status.isRecording) return;

    const db = status.metering !== undefined ? status.metering : -160;
    if (db > this.peakMetering) this.peakMetering = db;
    const now = Date.now();

    // Compute normalized volume (0.0 to 1.0) for UI soundwave feedback
    // -55 dB is silence floor (ignores fan noise), -10 dB is loud voice
    let normVolume = 0;
    if (db > -55) {
      normVolume = Math.min(1, Math.max(0.05, (db + 55) / 40));
    }
    this.onVolumeCb?.(normVolume, db);

    // 1. Barge-in detection while assistant is speaking
    if (this.isBargeInActive) {
      // Direct speech cuts above speaker audio
      if (db >= -28) {
        console.log('[MOBILE_VAD] Barge-in speech detected during playback! Metering:', db);
        this.isBargeInActive = false;
        this.hasDetectedSpeech = true;
        this.speechStartTime = now;
        this.lastSpeechTime = now;
        if (this.silenceTimer) {
          clearTimeout(this.silenceTimer);
          this.silenceTimer = null;
        }
        this.onSpeechDetectedCb?.();
        this.onBargeInCb?.();
        return;
      }
      return;
    }

    // 2. Voice thresholds tuned for voice_communication source
    // Raised to ignore ambient noise (fans, AC) — voice_communication
    // already applies hardware noise suppression + AGC
    const SPEECH_ONSET_DB = -40;
    const SPEECH_HOLD_DB = -48;

    if (db >= SPEECH_HOLD_DB) {
      // User is vocalizing or trailing off naturally
      if (this.silenceTimer) {
        clearTimeout(this.silenceTimer);
        this.silenceTimer = null;
      }

      if (db >= SPEECH_ONSET_DB) {
        if (!this.hasDetectedSpeech) {
          console.log('[MOBILE_VAD] User speech onset detected! dB:', db);
          this.hasDetectedSpeech = true;
          this.onSpeechDetectedCb?.();
        }
        if (!this.speechStartTime) this.speechStartTime = now;
        this.lastSpeechTime = now;
      }
    } else {
      // Metering below hold threshold: potential pause or end of turn
      if (this.hasDetectedSpeech && !this.silenceTimer) {
        const vocalDuration = (this.lastSpeechTime || now) - (this.speechStartTime || now);
        // Natural conversational pause: allow comfortable breathing without sluggish dead air
        const requiredSilenceMs = vocalDuration < 1500 ? 1000 : 850;

        this.silenceTimer = setTimeout(() => {
          console.log(`[MOBILE_VAD] Natural pause reached (${requiredSilenceMs}ms). Submitting speech turn...`);
          void this.stopRecording();
        }, requiredSilenceMs);
      } else if (!this.hasDetectedSpeech && !this.silenceTimer) {
        // Generous 25-second idle ceiling before resetting, so user doesn't get cancelled while preparing to speak
        this.silenceTimer = setTimeout(() => {
          console.log('[MOBILE_VAD] Idle timeout (25s) with no speech. Resetting.');
          const cb = this.onIdleTimeoutCb;
          void this.cancelRecording().then(() => {
            cb?.();
          });
        }, 25000);
      }
    }
  }

  private async cleanupRecorder() {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.recorder) {
      try {
        await this.recorder.stop();
      } catch (_) { }
      this.recorder = null;
    }
  }

  async stopRecording(): Promise<string | null> {
    if (this.stopPromise) return this.stopPromise;
    if (!this.recorder) return null;

    this.stopPromise = (async () => {
      try {
        if (this.pollingInterval) {
          clearInterval(this.pollingInterval);
          this.pollingInterval = null;
        }
        if (this.silenceTimer) {
          clearTimeout(this.silenceTimer);
          this.silenceTimer = null;
        }
        const activeRecorder = this.recorder;
        this.recorder = null;
        if (!activeRecorder) return null;

        const uri = activeRecorder.uri;
        try {
          await activeRecorder.stop();
        } catch {
          // Ignore recorder already stopped
        }

        await releaseAudioSessionForPlayback();

        const cb = this.onSilenceCb;
        this.onSilenceCb = null;
        if (cb) {
          cb(uri || null);
        }
        return uri || null;
      } catch (err) {
        console.error('Failed to stop recording', err);
        return null;
      } finally {
        this.stopPromise = null;
      }
    })();

    return this.stopPromise;
  }

  async cancelRecording() {
    this.onSilenceCb = null;
    this.onIdleTimeoutCb = null;
    await this.cleanupRecorder();
    await releaseAudioSessionForPlayback();
  }
}

export async function isCloudSttConsented(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(CLOUD_STT_CONSENT_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

async function deleteTempAudioFile(uri: string): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('expo-file-system/legacy');
    if (fs?.deleteAsync && uri) {
      await fs.deleteAsync(uri, { idempotent: true });
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function transcribeAudio(
  uri: string,
  options?: { bypassConsentCheck?: boolean }
): Promise<{ text?: string; error?: string; consentRequired?: boolean }> {
  try {
    // 1. Try local on-device Whisper STT first if installed and preferred
    try {
      const { transcribeLocalWav } = await import('../services/localVoice/MobileLocalVoiceRuntime');
      const localResult = await transcribeLocalWav(uri);
      if (localResult?.text) {
        return { text: localResult.text };
      }
    } catch {
      // Fall back cleanly to cloud STT
    }

    if (!options?.bypassConsentCheck) {
      const allowed = await isCloudSttConsented();
      if (!allowed) {
        return {
          error: 'Cloud voice transcription is disabled in Settings.',
          consentRequired: true,
        };
      }
    }

    const { fetchWithAuth } = await import('./api');
    const { createUploadFormDataPart } = await import('./formDataFile');

    const formData = new FormData();
    const filename = uri.split('/').pop() || 'audio.wav';
    const mimeType = filename.endsWith('.m4a')
      ? 'audio/m4a'
      : filename.endsWith('.webm')
        ? 'audio/webm'
        : 'audio/wav';

    const filePart = await createUploadFormDataPart(uri, filename, mimeType);
    formData.append('file', filePart as any);

    const res = await fetchWithAuth('/voice/transcribe', {
      method: 'POST',
      body: formData,
      headers: {
        Accept: 'application/json',
      },
    });

    if (res.ok) {
      const data = await res.json();
      return { text: data.text };
    }
    const errText = await res.text();
    console.error('[Transcribe] Server error:', res.status, errText);
    return { error: `Server error ${res.status}: ${errText}` };
  } catch (error: any) {
    console.error('[Transcribe] Error:', error);
    return { error: error?.message || 'Network error' };
  } finally {
    void deleteTempAudioFile(uri);
  }
}
