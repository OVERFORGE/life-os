// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs') as { readFileSync: (p: string, enc: string) => string };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path') as { join: (...parts: string[]) => string };
declare const __dirname: string;
import { QUERY_KEYS } from '../utils/queryClient';
import {
  KOKORO_VOICES,
  WHISPER_MODELS,
  resolveKokoroVoice,
} from '../services/localVoice/voiceModelRegistry';
import { splitIntoSpeechSentences } from '../utils/ttsManager';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
  multiRemove: jest.fn(async () => undefined),
  getAllKeys: jest.fn(async () => []),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-speech', () => ({
  speak: jest.fn(),
  stop: jest.fn(),
  getAvailableVoicesAsync: jest.fn(async () => []),
}));

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(async () => undefined),
  RecordingPresets: { HIGH_QUALITY: { android: {}, ios: {} } },
}));

describe('Phase 9 Remediation — Cache Keys, Voice Pipeline & Native Contracts', () => {
  test('QUERY_KEYS prevent collisions between surfaceState/trayPending and timelineDay/timelineWeek', () => {
    expect(QUERY_KEYS.surfaceState()).not.toEqual(QUERY_KEYS.trayPending());
    expect(QUERY_KEYS.timelineDay('2026-12-15')).not.toEqual(
      QUERY_KEYS.timelineWeek('2026-12-15')
    );
    expect(QUERY_KEYS.connections()).toEqual(['credentials', 'connections']);
    expect(QUERY_KEYS.devices()).toEqual(['devices']);
  });

  test('KOKORO_VOICES and WHISPER_MODELS expose all 5 voices and 2 tiers', () => {
    expect(KOKORO_VOICES.map((v) => v.id)).toEqual([
      'bm_george',
      'bm_daniel',
      'bm_lewis',
      'af_heart',
      'af_bella',
    ]);
    expect(resolveKokoroVoice('af_bella').name).toBe('Bella');
    expect(resolveKokoroVoice('unknown_voice').id).toBe('bm_george');
    expect(WHISPER_MODELS.fast.filename).toBe('ggml-base.en-q5_1.bin');
    expect(WHISPER_MODELS.balanced.filename).toBe('ggml-small.en-q5_1.bin');
  });

  test('splitIntoSpeechSentences chunks streaming assistant text cleanly', () => {
    const first = splitIntoSpeechSentences('First sentence done. Second sentence');
    expect(first.ready).toEqual(['First sentence done.']);
    expect(first.remainder).toBe('Second sentence');

    const second = splitIntoSpeechSentences(`${first.remainder} finished! Next`);
    expect(second.ready).toEqual(['Second sentence finished!']);
    expect(second.remainder).toBe('Next');
  });

  test('aven-transient wraps standalone root in SafeAreaProvider + QueryClientProvider and dismisses via LifeOsWidgetBridge', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'aven-transient.tsx'), 'utf8');
    expect(src).toContain('SafeAreaProvider');
    expect(src).toContain('QueryClientProvider');
    expect(src).toContain('LifeOsWidgetBridge.dismissAvenSurface');
    expect(src).toContain('AvenSurfaceModeChanged');
  });

  test('plugins/android-native Kotlin & XML match android/app/src/main 1:1', () => {
    const pluginReceiver = fs.readFileSync(
      path.join(__dirname, '..', 'plugins', 'android-native', 'java', 'com', 'overforge', 'lifeos', 'WidgetActionReceiver.kt'),
      'utf8'
    );
    const androidReceiver = fs.readFileSync(
      path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'com', 'overforge', 'lifeos', 'WidgetActionReceiver.kt'),
      'utf8'
    );
    expect(pluginReceiver).toBe(androidReceiver);
    expect(pluginReceiver).toContain('AtomicBoolean(false)');
    expect(pluginReceiver).not.toContain('@Volatile var isCompleted');
  });
});
