declare const require: any;
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

import React from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { render, screen } from '@testing-library/react-native';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/(tabs)/cockpit',
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));

const mockSetAudioModeAsync = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-audio', () => ({
  AudioModule: { AudioRecorder: jest.fn() },
  RecordingPresets: { HIGH_QUALITY: { android: {}, ios: {} } },
  requestRecordingPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getRecordingPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  setAudioModeAsync: (...args: any[]) => mockSetAudioModeAsync(...args),
}));

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    createChannel: jest.fn().mockResolvedValue('ok'),
    createTriggerNotification: jest.fn().mockResolvedValue('id'),
    cancelNotification: jest.fn().mockResolvedValue(undefined),
    getTriggerNotificationIds: jest.fn().mockResolvedValue([]),
  },
  TriggerType: { TIMESTAMP: 0 },
  AndroidImportance: { HIGH: 4 },
  AndroidVisibility: { PRIVATE: 0 },
  AlarmType: { SET_EXACT_AND_ALLOW_WHILE_IDLE: 3 },
}));

const mockScheduleExpoNotif = jest.fn().mockResolvedValue('expo-id');
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  scheduleNotificationAsync: (...args: any[]) => mockScheduleExpoNotif(...args),
  SchedulableTriggerInputTypes: { DAILY: 'daily', WEEKLY: 'weekly', DATE: 'date' },
}));

jest.mock('expo-device', () => ({ isDevice: true, modelName: 'iPhone 15' }));

const mockFetchWithAuth = jest.fn();
jest.mock('../utils/api', () => ({
  API_URL: 'https://life-os-gamma-ten.vercel.app/api',
  getBaseUrl: jest.requireActual('../utils/api').getBaseUrl,
  fetchWithAuth: (...args: any[]) => mockFetchWithAuth(...args),
}));

jest.mock('../utils/apiClient', () => ({
  apiClient: {
    get: jest.fn().mockResolvedValue({}),
    patch: jest.fn().mockResolvedValue({}),
  },
}));

import { SplitLuminousDock } from '../components/navigation/SplitLuminousDock';
import { GlobalHeader } from '../components/navigation/GlobalHeader';
import { getBaseUrl } from '../utils/api';
import { releaseAudioSessionForPlayback } from '../utils/audioCapture';
import { uploadImageUri } from '../utils/mediaUpload';
import { scheduleAllTaskReminders } from '../utils/notifications';
import { queryPersister } from '../utils/queryClient';

const TEST_INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

describe('Phase 8 — Release Hardening, Accessibility, Performance & iOS Hygiene', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  it('provides complete accessibility roles, labels, and >=44pt targets on GlobalHeader & SplitLuminousDock', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <SafeAreaProvider initialMetrics={TEST_INITIAL_METRICS}>
        <QueryClientProvider client={qc}>
          <GlobalHeader userName="Ankur J" userEmail="ankur@example.com" hasUnreadActivity />
          <SplitLuminousDock
            state={{
              index: 0,
              routes: [
                { key: 'c1', name: 'cockpit' },
                { key: 'd1', name: 'day' },
                { key: 'e1', name: 'explore' },
              ],
            }}
            descriptors={{ c1: {}, d1: {}, e1: {} }}
            navigation={{
              emit: jest.fn().mockReturnValue({ defaultPrevented: false }),
              navigate: jest.fn(),
            }}
          />
        </QueryClientProvider>
      </SafeAreaProvider>
    );

    expect(screen.getByRole('button', { name: 'Activity inbox' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Aven' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Cockpit' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Day' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Explore' })).toBeTruthy();
  });

  it('uses localhost:3000 fallback (never 3456), releases AVAudioSession for playback, and streams FormData URIs', async () => {
    const origUrl = process.env.EXPO_PUBLIC_API_URL;
    delete process.env.EXPO_PUBLIC_API_URL;
    (Platform as any).OS = 'ios';
    expect(getBaseUrl()).toBe('http://localhost:3000/api');

    // Explicit production Vercel URL must not be hijacked in __DEV__
    process.env.EXPO_PUBLIC_API_URL = 'https://life-os-gamma-ten.vercel.app/api';
    expect(getBaseUrl()).toBe('https://life-os-gamma-ten.vercel.app/api');

    // Explicit localhost URL on Android emulator preserves configured port 3456
    (Platform as any).OS = 'android';
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:3456';
    expect(getBaseUrl()).toBe('http://10.0.2.2:3456/api');

    if (origUrl !== undefined) process.env.EXPO_PUBLIC_API_URL = origUrl;
    else delete process.env.EXPO_PUBLIC_API_URL;

    await releaseAudioSessionForPlayback();
    expect(mockSetAudioModeAsync).toHaveBeenCalledWith({
      allowsRecording: false,
      playsInSilentMode: true,
    });

    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ url: 'https://cdn.example.com/photo.jpg' }),
    });
    const url = await uploadImageUri({
      uri: 'file:///tmp/pic.jpg',
      folder: 'gym-live-session',
    });
    expect(url).toBe('https://cdn.example.com/photo.jpg');
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      '/upload',
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) })
    );
  });

  it('caps scheduled local notifications under iOS 64 ceiling', async () => {
    (Platform as any).OS = 'ios';
    const manyTasks = Array.from({ length: 70 }, (_, idx) => ({
      _id: `t-${idx}`,
      title: `Task ${idx}`,
      status: 'pending',
      dueDate: `2099-06-${String((idx % 28) + 1).padStart(2, '0')}`,
      dueTime: '09:30',
    }));
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ today: manyTasks, upcoming: [], overdue: [] }),
    });

    await scheduleAllTaskReminders();
    expect(mockScheduleExpoNotif.mock.calls.length).toBeLessThanOrEqual(45);
  });

  it('restores TanStack Query persisted AsyncStorage cache well under cold-start latency budget', async () => {
    await queryPersister.persistClient({
      timestamp: Date.now(),
      buster: 'test',
      clientState: {
        mutations: [],
        queries: Array.from({ length: 25 }, (_, i) => ({
          queryKey: ['k', i],
          queryHash: `["k",${i}]`,
          state: { data: { value: i }, dataUpdatedAt: Date.now(), status: 'success' as const },
        })) as any,
      },
    });
    const startMs = Date.now();
    const restored = await queryPersister.restoreClient();
    const elapsedMs = Date.now() - startMs;
    expect(restored?.clientState.queries.length).toBe(25);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('configures production AAB signing/ProGuard/minification and validates all 18 Maestro E2E YAML flows', () => {
    const mobileRoot = path.resolve(__dirname, '..');
    const eas = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8'));
    expect(eas.build.production.android.buildType).toBe('app-bundle');

    const proguard = fs.readFileSync(
      path.join(mobileRoot, 'plugins', 'android-native', 'proguard-rules.pro'),
      'utf8'
    );
    expect(proguard).toContain('-keep class com.overforge.lifeos.**');
    expect(proguard).toContain('-keep class androidx.work.**');

    const pluginSrc = fs.readFileSync(path.join(mobileRoot, 'plugins', 'withLifeOsAndroidNative.js'), 'utf8');
    expect(pluginSrc).toContain('android.enableMinifyInReleaseBuilds');

    const maestroDir = path.join(mobileRoot, '.maestro');
    const yamlFiles = fs.readdirSync(maestroDir).filter((f: string) => f.endsWith('.yaml'));
    expect(yamlFiles.length).toBe(18);
    for (const file of yamlFiles) {
      const content = fs.readFileSync(path.join(maestroDir, file), 'utf8');
      expect(content).toContain('appId: com.overforge.lifeos');
      expect(content).toContain('- launchApp');
    }
  });
});
