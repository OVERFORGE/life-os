import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_LOCAL_VOICE_ID,
  KOKORO_TTS_SPEC,
  WHISPER_MODELS,
  type LocalVoiceId,
  type WhisperTier,
  resolveKokoroVoice,
} from './voiceModelRegistry';

export type ModelDownloadState = 'idle' | 'downloading' | 'ready' | 'error';

export interface LocalVoiceModelSnapshot {
  isExpoGo: boolean;
  localVoice: LocalVoiceId;
  preferLocalVoice: boolean;
  whisperTier: WhisperTier;
  sttState: ModelDownloadState;
  sttProgress: number;
  sttError: string | null;
  sttModelPath: string | null;
  ttsState: ModelDownloadState;
  ttsProgress: number;
  ttsError: string | null;
  ttsModelDir: string | null;
  diskUsageBytes: number;
}

const KEY_LOCAL_VOICE = '@lifeos_local_voice_id';
const KEY_PREFER_LOCAL = '@lifeos_prefer_local_voice';
const KEY_WHISPER_TIER = '@lifeos_whisper_tier';
const KEY_PROMPT_DISMISSED = '@lifeos_voice_prompt_dismissed';

function getFileSystemLegacy(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system/legacy');
  } catch {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('expo-file-system');
    } catch {
      return null;
    }
  }
}

export function isExpoGoEnvironment(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants').default ?? require('expo-constants');
    return Constants?.executionEnvironment === 'storeClient';
  } catch {
    return false;
  }
}

class MobileVoiceModelManagerImpl {
  private listeners = new Set<(snap: LocalVoiceModelSnapshot) => void>();
  private activeDownloads: Record<'stt' | 'tts', any | null> = { stt: null, tts: null };
  private cancelledKinds = new Set<'stt' | 'tts'>();
  private initialized = false;

  private snapshot: LocalVoiceModelSnapshot = {
    isExpoGo: isExpoGoEnvironment(),
    localVoice: DEFAULT_LOCAL_VOICE_ID,
    preferLocalVoice: true,
    whisperTier: 'fast',
    sttState: 'idle',
    sttProgress: 0,
    sttError: null,
    sttModelPath: null,
    ttsState: 'idle',
    ttsProgress: 0,
    ttsError: null,
    ttsModelDir: null,
    diskUsageBytes: 0,
  };

  private emit() {
    const copy = { ...this.snapshot };
    for (const cb of this.listeners) {
      try {
        cb(copy);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  public subscribe(cb: (snap: LocalVoiceModelSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb({ ...this.snapshot });
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getSnapshot(): LocalVoiceModelSnapshot {
    return { ...this.snapshot };
  }

  private getModelsBaseDir(): string | null {
    const fs = getFileSystemLegacy();
    if (!fs?.documentDirectory) return null;
    const base = String(fs.documentDirectory).replace(/\/+$/, '');
    return `${base}/models/voice`;
  }

  public async initialize(): Promise<LocalVoiceModelSnapshot> {
    if (!this.initialized) {
      this.initialized = true;
      try {
        const [v, prefer, tier] = await Promise.all([
          AsyncStorage.getItem(KEY_LOCAL_VOICE),
          AsyncStorage.getItem(KEY_PREFER_LOCAL),
          AsyncStorage.getItem(KEY_WHISPER_TIER),
        ]);
        if (v) this.snapshot.localVoice = resolveKokoroVoice(v).id;
        if (prefer !== null) this.snapshot.preferLocalVoice = prefer !== 'false';
        if (tier === 'fast' || tier === 'balanced') this.snapshot.whisperTier = tier;
      } catch {
        // Use defaults
      }
    }
    await this.refreshStatus();
    return this.getSnapshot();
  }

  public async refreshStatus(): Promise<LocalVoiceModelSnapshot> {
    const fs = getFileSystemLegacy();
    const baseDir = this.getModelsBaseDir();
    if (!fs || !baseDir) {
      this.emit();
      return this.getSnapshot();
    }

    let totalBytes = 0;
    const sttSpec = WHISPER_MODELS[this.snapshot.whisperTier];
    const sttPath = `${baseDir}/stt/${sttSpec.filename}`;
    try {
      const info = await fs.getInfoAsync(sttPath);
      if (info?.exists && (info.size ?? 0) > 1024 * 1024) {
        totalBytes += Number(info.size ?? 0);
        if (this.snapshot.sttState !== 'downloading') {
          this.snapshot.sttState = 'ready';
          this.snapshot.sttProgress = 100;
          this.snapshot.sttModelPath = sttPath;
          this.snapshot.sttError = null;
        }
      } else if (this.snapshot.sttState !== 'downloading') {
        this.snapshot.sttState = 'idle';
        this.snapshot.sttProgress = 0;
        this.snapshot.sttModelPath = null;
      }
    } catch {
      if (this.snapshot.sttState !== 'downloading') {
        this.snapshot.sttState = 'idle';
        this.snapshot.sttModelPath = null;
      }
    }

    const ttsDir = `${baseDir}/tts/kokoro`;
    let ttsReady = true;
    for (const file of KOKORO_TTS_SPEC.files) {
      try {
        const info = await fs.getInfoAsync(`${ttsDir}/${file.filename}`);
        if (info?.exists && (info.size ?? 0) > 0) {
          totalBytes += Number(info.size ?? 0);
        } else {
          ttsReady = false;
        }
      } catch {
        ttsReady = false;
      }
    }

    if (this.snapshot.ttsState !== 'downloading') {
      if (ttsReady) {
        this.snapshot.ttsState = 'ready';
        this.snapshot.ttsProgress = 100;
        this.snapshot.ttsModelDir = ttsDir;
        this.snapshot.ttsError = null;
      } else {
        this.snapshot.ttsState = 'idle';
        this.snapshot.ttsProgress = 0;
        this.snapshot.ttsModelDir = null;
      }
    }

    this.snapshot.diskUsageBytes = totalBytes;
    this.emit();
    return this.getSnapshot();
  }

  public async setLocalVoice(voiceId: LocalVoiceId): Promise<void> {
    const resolved = resolveKokoroVoice(voiceId).id;
    this.snapshot.localVoice = resolved;
    this.emit();
    await AsyncStorage.setItem(KEY_LOCAL_VOICE, resolved).catch(() => {});
  }

  public async setPreferLocalVoice(prefer: boolean): Promise<void> {
    this.snapshot.preferLocalVoice = Boolean(prefer);
    this.emit();
    await AsyncStorage.setItem(KEY_PREFER_LOCAL, String(Boolean(prefer))).catch(() => {});
  }

  public async setWhisperTier(tier: WhisperTier): Promise<void> {
    this.snapshot.whisperTier = tier;
    await AsyncStorage.setItem(KEY_WHISPER_TIER, tier).catch(() => {});
    await this.refreshStatus();
  }

  public async isVoicePromptDismissed(): Promise<boolean> {
    try {
      return (await AsyncStorage.getItem(KEY_PROMPT_DISMISSED)) === 'true';
    } catch {
      return false;
    }
  }

  public async dismissVoicePrompt(): Promise<void> {
    await AsyncStorage.setItem(KEY_PROMPT_DISMISSED, 'true').catch(() => {});
  }

  public async downloadWhisperModel(tier?: WhisperTier): Promise<boolean> {
    if (tier && tier !== this.snapshot.whisperTier) {
      this.snapshot.whisperTier = tier;
      await AsyncStorage.setItem(KEY_WHISPER_TIER, tier).catch(() => {});
    }
    const fs = getFileSystemLegacy();
    const baseDir = this.getModelsBaseDir();
    if (!fs || !baseDir || !fs.createDownloadResumable) {
      this.snapshot.sttState = 'error';
      this.snapshot.sttError = 'File system download unavailable on this device.';
      this.emit();
      return false;
    }

    const spec = WHISPER_MODELS[this.snapshot.whisperTier];
    const sttDir = `${baseDir}/stt`;
    const destPath = `${sttDir}/${spec.filename}`;
    const tmpPath = `${destPath}.tmp`;

    this.cancelledKinds.delete('stt');
    this.snapshot.sttState = 'downloading';
    this.snapshot.sttProgress = 0;
    this.snapshot.sttError = null;
    this.emit();

    try {
      await fs.makeDirectoryAsync(sttDir, { intermediates: true });
      await fs.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});

      const resumable = fs.createDownloadResumable(
        spec.url,
        tmpPath,
        {},
        (progress: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => {
          const expected =
            progress.totalBytesExpectedToWrite > 0
              ? progress.totalBytesExpectedToWrite
              : spec.approxBytes;
          const pct = Math.min(99, Math.max(0, Math.round((progress.totalBytesWritten / expected) * 100)));
          this.snapshot.sttProgress = pct;
          this.emit();
        }
      );
      this.activeDownloads.stt = resumable;

      const result = await resumable.downloadAsync();
      this.activeDownloads.stt = null;

      if (this.cancelledKinds.has('stt') || !result?.uri) {
        await fs.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
        this.snapshot.sttState = 'idle';
        this.snapshot.sttProgress = 0;
        this.emit();
        return false;
      }

      await fs.deleteAsync(destPath, { idempotent: true }).catch(() => {});
      await fs.moveAsync({ from: tmpPath, to: destPath });
      this.snapshot.sttState = 'ready';
      this.snapshot.sttProgress = 100;
      this.snapshot.sttModelPath = destPath;
      await this.refreshStatus();
      return true;
    } catch (err: any) {
      this.activeDownloads.stt = null;
      await fs.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
      if (this.cancelledKinds.has('stt')) {
        this.snapshot.sttState = 'idle';
        this.snapshot.sttProgress = 0;
        this.snapshot.sttError = null;
      } else {
        this.snapshot.sttState = 'error';
        this.snapshot.sttError = err?.message || 'Download failed.';
      }
      this.emit();
      return false;
    }
  }

  public async downloadKokoroModel(): Promise<boolean> {
    const fs = getFileSystemLegacy();
    const baseDir = this.getModelsBaseDir();
    if (!fs || !baseDir || !fs.createDownloadResumable) {
      this.snapshot.ttsState = 'error';
      this.snapshot.ttsError = 'File system download unavailable on this device.';
      this.emit();
      return false;
    }

    const ttsDir = `${baseDir}/tts/kokoro`;
    this.cancelledKinds.delete('tts');
    this.snapshot.ttsState = 'downloading';
    this.snapshot.ttsProgress = 0;
    this.snapshot.ttsError = null;
    this.emit();

    try {
      await fs.makeDirectoryAsync(ttsDir, { intermediates: true });
      const totalApprox = KOKORO_TTS_SPEC.files.reduce((sum, f) => sum + f.approxBytes, 0);
      let completedBytes = 0;

      for (const file of KOKORO_TTS_SPEC.files) {
        if (this.cancelledKinds.has('tts')) {
          this.snapshot.ttsState = 'idle';
          this.snapshot.ttsProgress = 0;
          this.emit();
          return false;
        }
        const destPath = `${ttsDir}/${file.filename}`;
        const tmpPath = `${destPath}.tmp`;
        const existing = await fs.getInfoAsync(destPath).catch(() => null);
        if (existing?.exists && (existing.size ?? 0) > 0) {
          completedBytes += file.approxBytes;
          this.snapshot.ttsProgress = Math.min(99, Math.round((completedBytes / totalApprox) * 100));
          this.emit();
          continue;
        }

        await fs.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
        const resumable = fs.createDownloadResumable(
          file.url,
          tmpPath,
          {},
          (progress: { totalBytesWritten: number }) => {
            const currentTotal = completedBytes + progress.totalBytesWritten;
            const pct = Math.min(99, Math.max(0, Math.round((currentTotal / totalApprox) * 100)));
            this.snapshot.ttsProgress = pct;
            this.emit();
          }
        );
        this.activeDownloads.tts = resumable;

        const result = await resumable.downloadAsync();
        this.activeDownloads.tts = null;

        if (this.cancelledKinds.has('tts') || !result?.uri) {
          await fs.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
          this.snapshot.ttsState = 'idle';
          this.snapshot.ttsProgress = 0;
          this.emit();
          return false;
        }

        await fs.deleteAsync(destPath, { idempotent: true }).catch(() => {});
        await fs.moveAsync({ from: tmpPath, to: destPath });
        completedBytes += file.approxBytes;
      }

      this.snapshot.ttsState = 'ready';
      this.snapshot.ttsProgress = 100;
      this.snapshot.ttsModelDir = ttsDir;
      await this.refreshStatus();
      return true;
    } catch (err: any) {
      this.activeDownloads.tts = null;
      if (this.cancelledKinds.has('tts')) {
        this.snapshot.ttsState = 'idle';
        this.snapshot.ttsProgress = 0;
        this.snapshot.ttsError = null;
      } else {
        this.snapshot.ttsState = 'error';
        this.snapshot.ttsError = err?.message || 'Download failed.';
      }
      this.emit();
      return false;
    }
  }

  public async cancelDownload(kind: 'stt' | 'tts'): Promise<void> {
    this.cancelledKinds.add(kind);
    const active = this.activeDownloads[kind];
    if (active?.pauseAsync) {
      try {
        await active.pauseAsync();
      } catch {
        // Ignore
      }
    }
    this.activeDownloads[kind] = null;
    if (kind === 'stt') {
      this.snapshot.sttState = 'idle';
      this.snapshot.sttProgress = 0;
    } else {
      this.snapshot.ttsState = 'idle';
      this.snapshot.ttsProgress = 0;
    }
    this.emit();
  }

  public async removeModel(kind: 'stt' | 'tts'): Promise<void> {
    const fs = getFileSystemLegacy();
    const baseDir = this.getModelsBaseDir();
    if (!fs || !baseDir) return;
    if (kind === 'stt') {
      await fs.deleteAsync(`${baseDir}/stt`, { idempotent: true }).catch(() => {});
      this.snapshot.sttState = 'idle';
      this.snapshot.sttProgress = 0;
      this.snapshot.sttModelPath = null;
    } else {
      await fs.deleteAsync(`${baseDir}/tts`, { idempotent: true }).catch(() => {});
      this.snapshot.ttsState = 'idle';
      this.snapshot.ttsProgress = 0;
      this.snapshot.ttsModelDir = null;
    }
    await this.refreshStatus();
  }
}

export const MobileVoiceModelManager = new MobileVoiceModelManagerImpl();
