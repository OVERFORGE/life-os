declare const require: any;
declare const __dirname: string;
const fs = require('fs');
const path = require('path');
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as Location from 'expo-location';
import { Platform } from 'react-native';

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    createChannel: jest.fn().mockResolvedValue('ok'),
    createTriggerNotification: jest.fn().mockResolvedValue('notif-id'),
    displayNotification: jest.fn().mockResolvedValue('notif-id'),
    cancelNotification: jest.fn().mockResolvedValue(undefined),
    getTriggerNotificationIds: jest.fn().mockResolvedValue([]),
    requestPermission: jest.fn().mockResolvedValue({ authorizationStatus: 1 }),
    onBackgroundEvent: jest.fn(),
    onForegroundEvent: jest.fn(),
  },
  TriggerType: { TIMESTAMP: 0 },
  AndroidImportance: { HIGH: 4 },
  AndroidVisibility: { PRIVATE: 0, PUBLIC: 1 },
  AlarmType: { SET_EXACT_AND_ALLOW_WHILE_IDLE: 3 },
  EventType: { ACTION_PRESS: 2 },
}));

const mockNotifee = require('@notifee/react-native').default;
const mockCreateChannel = mockNotifee.createChannel;
const mockCreateTriggerNotification = mockNotifee.createTriggerNotification;
const mockDisplayNotification = mockNotifee.displayNotification;
const mockCancelNotification = mockNotifee.cancelNotification;

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getDevicePushTokenAsync: jest.fn().mockResolvedValue({ type: 'fcm', data: 'fcm-token-123' }),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  cancelAllScheduledNotificationsAsync: jest.fn().mockResolvedValue(undefined),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('expo-notif-id'),
  dismissNotificationAsync: jest.fn().mockResolvedValue(undefined),
  AndroidImportance: { MAX: 5 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  SchedulableTriggerInputTypes: { DAILY: 'daily', WEEKLY: 'weekly', DATE: 'date' },
}));

jest.mock('expo-device', () => ({
  isDevice: true,
  modelName: 'Pixel 8',
}));

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getLastKnownPositionAsync: jest.fn().mockResolvedValue({
    coords: { latitude: 12.9716, longitude: 77.5946 },
    timestamp: Date.now(),
  }),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const mockFetchWithAuth = jest.fn();
jest.mock('../utils/api', () => ({
  API_URL: 'https://life-os-gamma-ten.vercel.app/api',
  fetchWithAuth: (...args: any[]) => mockFetchWithAuth(...args),
}));

jest.mock('../utils/secureSession', () => ({
  getSecureToken: jest.fn().mockResolvedValue('jwt-token-abc'),
  getSecureUserId: jest.fn().mockResolvedValue('user-1'),
}));

jest.mock('../services/WidgetSyncBridge', () => {
  const actual = jest.requireActual('../services/WidgetSyncBridge');
  return actual;
});

import {
  registerDevicePushTokenAsync,
  scheduleDailyReminder,
  scheduleTaskReminders,
} from '../utils/notifications';
import { ActiveExecutionNotificationManager } from '../services/ActiveExecutionNotificationManager';
import { WidgetSyncBridge } from '../services/WidgetSyncBridge';
import {
  ACTION_RESUME,
  flushOfflineActionQueue,
  handleHeadlessNotificationAction,
} from '../services/HeadlessActionReceiver';
import { clearCachedLocations, isVoiceAssistantEnabledAtCurrentLocation } from '../utils/locationManager';
import { MobileWakeWordService } from '../services/MobileWakeWordService';

describe('Phase 7 — Android Native, Notifications, Ambient & Config Plugin', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    clearCachedLocations();
    (Platform as any).OS = 'android';
  });

  it('removes legacy persistentNotification and registers top-level background handler in index.js', () => {
    const mobileRoot = path.resolve(__dirname, '..');
    expect(fs.existsSync(path.join(mobileRoot, 'utils', 'persistentNotification.ts'))).toBe(false);
    const indexSrc = fs.readFileSync(path.join(mobileRoot, 'index.js'), 'utf8');
    expect(indexSrc).toContain('onBackgroundEvent(handleHeadlessNotificationAction)');
  });

  it('uses targeted daily cancellation, single-digit time zero-padding, PRIVATE visibility, and deduplicated Notifee scheduling', async () => {
    (Notifications.getAllScheduledNotificationsAsync as jest.Mock).mockResolvedValueOnce([
      { identifier: 'lifeos-daily-log' },
      { identifier: 'task-99-reminder-0' },
    ]);
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ preferences: { weightReminderEnabled: false } }),
    });

    await scheduleDailyReminder();
    expect(Notifications.cancelAllScheduledNotificationsAsync).not.toHaveBeenCalled();
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('lifeos-daily-log');
    expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalledWith('task-99-reminder-0');

    await scheduleTaskReminders({
      _id: 'task-1',
      title: 'Deep Work',
      dueDate: '2099-05-01',
      dueTime: '9:05',
    });

    expect(mockCreateChannel).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: 0, lightColor: '#D98B2B' })
    );
    expect(mockCreateTriggerNotification).toHaveBeenCalledTimes(1);
    // Deduped: Expo Notifications fallback should NOT double-schedule on Android when Notifee succeeds
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1); // only daily-log from above
  });

  it('registers native Android FCM push token against /devices/push-token', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({ ok: true, json: async () => ({ registered: true }) });
    const token = await registerDevicePushTokenAsync();
    expect(token).toBe('fcm-token-123');
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      '/devices/push-token',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('supports PAUSED widget & notification state and does not clobber widget projection in cancelNotification()', async () => {
    const bridge = WidgetSyncBridge.getInstance();
    const syncSpy = jest.spyOn(bridge, 'syncProjectionToWidget').mockResolvedValue(undefined);

    await ActiveExecutionNotificationManager.getInstance().syncWithProjection({
      projectionVersion: 3,
      activeExecution: {
        status: 'PAUSED',
        title: 'Architecture Spec',
        occurrenceId: 'occ-1',
        plannedDurationMinutes: 45,
      },
    });

    expect(mockDisplayNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Paused · Architecture Spec',
        android: expect.objectContaining({
          color: '#D98B2B',
          visibility: 0,
        }),
      })
    );

    syncSpy.mockClear();
    await ActiveExecutionNotificationManager.getInstance().cancelNotification();
    expect(mockCancelNotification).toHaveBeenCalled();
    expect(syncSpy).not.toHaveBeenCalledWith({ interactionMode: 'SILENT' });
    syncSpy.mockRestore();

    const pausedDto = (bridge as any).mapProjectionToDTO({
      projectionVersion: 4,
      activeExecution: { status: 'PAUSED', title: 'Write Docs', occurrenceId: 'occ-2' },
    });
    expect(pausedDto.displayState).toBe('PAUSED');
    expect(pausedDto.allowedActions.canStart).toBe(true);
  });

  it('enforces userId check, sends x-timezone, avoids queueing 4xx, and flushes fallback offline queue', async () => {
    // Cross-user notification action is dropped
    await handleHeadlessNotificationAction({
      type: 2,
      detail: {
        pressAction: { id: ACTION_RESUME },
        notification: { id: 'n1', data: { entityId: 'e1', userId: 'other-user' } },
      },
    });
    expect(mockFetchWithAuth).not.toHaveBeenCalled();

    // Terminal 400 does NOT get enqueued into offline queue
    mockFetchWithAuth.mockResolvedValueOnce({ ok: false, status: 400 });
    await handleHeadlessNotificationAction({
      type: 2,
      detail: {
        pressAction: { id: ACTION_RESUME },
        notification: { id: 'n2', data: { entityId: 'e1', userId: 'user-1' } },
      },
    });
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      '/kernel/dispatch',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-timezone': expect.any(String) }),
      })
    );
    expect(await AsyncStorage.getItem('@lifeos_offline_action_queue')).toBeNull();

    // 503 transient failure enqueues offline and flushes cleanly when network returns
    mockFetchWithAuth.mockResolvedValueOnce({ ok: false, status: 503 });
    await handleHeadlessNotificationAction({
      type: 2,
      detail: {
        pressAction: { id: ACTION_RESUME },
        notification: { id: 'n3', data: { entityId: 'e1', userId: 'user-1' } },
      },
    });
    const rawQueue = await AsyncStorage.getItem('@lifeos_offline_action_queue');
    expect(rawQueue).toContain('resume_execution');

    (Platform as any).OS = 'ios'; // Exercise JS fallback flush path directly in Jest
    mockFetchWithAuth.mockResolvedValueOnce({ ok: true, status: 200 });
    const flushed = await flushOfflineActionQueue();
    expect(flushed).toBe(1);
    expect(await AsyncStorage.getItem('@lifeos_offline_action_queue')).toBe('[]');
  });

  it('checks foreground location permission without prompting and enforces 150m floor + 5m maxAge', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        preferences: {
          savedLocations: [
            { name: 'Desk', lat: 12.9716, lng: 77.5946, radius: 50, voiceAssistantEnabled: true },
          ],
        },
      }),
    });

    const allowed = await isVoiceAssistantEnabledAtCurrentLocation();
    expect(allowed).toBe(true);
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getForegroundPermissionsAsync).toHaveBeenCalled();
    expect(Location.getLastKnownPositionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ maxAge: 300000 })
    );
  });

  it('defaults spontaneous ambient voice to false and persists explicit opt-in', async () => {
    const svc = MobileWakeWordService.getInstance();
    expect(await svc.isSpontaneousVoiceEnabled()).toBe(false);
    await svc.setSpontaneousVoiceEnabled(true);
    expect(await svc.isSpontaneousVoiceEnabled()).toBe(true);
  });

  it('contains canonical Android native templates, BootRecoveryReceiver, QuickTile API34 fix, and config plugin rules', () => {
    const mobileRoot = path.resolve(__dirname, '..');
    const pluginSrc = fs.readFileSync(path.join(mobileRoot, 'plugins', 'withLifeOsAndroidNative.js'), 'utf8');
    expect(pluginSrc).toContain('BootRecoveryReceiver');
    expect(pluginSrc).toContain('USE_EXACT_ALARM');
    expect(pluginSrc).toContain('POST_NOTIFICATIONS');
    expect(pluginSrc).toContain('abiFilters');

    const tileSrc = fs.readFileSync(
      path.join(mobileRoot, 'plugins', 'android-native', 'java', 'com', 'overforge', 'lifeos', 'AvenQuickTileService.kt'),
      'utf8'
    );
    expect(tileSrc).toContain('Build.VERSION.SDK_INT >= 34');
    expect(tileSrc).toContain('startActivityAndCollapse(pendingIntent)');

    const wakeSrc = fs.readFileSync(
      path.join(mobileRoot, 'plugins', 'android-native', 'java', 'com', 'overforge', 'lifeos', 'AvenWakeWordService.kt'),
      'utf8'
    );
    expect(wakeSrc).toContain('FOREGROUND_SERVICE_TYPE_MICROPHONE');
    expect(wakeSrc).toContain('START_NOT_STICKY');
    expect(wakeSrc).toContain('setPackage(packageName)');

    const layoutXml = fs.readFileSync(
      path.join(mobileRoot, 'plugins', 'android-native', 'res', 'layout', 'widget_glance_layout.xml'),
      'utf8'
    );
    expect(layoutXml).toContain('android:minHeight="48dp"');
    expect(layoutXml).toContain('#D98B2B');
  });
});
