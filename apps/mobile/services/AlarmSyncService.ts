import { NativeModules, Platform } from 'react-native';
import { apiClient } from '../utils/apiClient';
import { getOrCreateMobileDeviceId } from '../utils/deviceIdentity';

export interface MobileAlarmItem {
  alarmId: string;
  groupId: string | null;
  label: string;
  purpose: 'WAKE_UP' | 'NAP_WAKE' | 'REMINDER';
  triggerAtUtc: number;
  timezone: string;
  localDate: string;
  localTime: string;
  linkedOccurrenceId?: string | null;
  linkedEventTitle?: string | null;
  offsetMinutes?: number | null;
  recurrenceDays?: number[];
  enabled?: boolean;
  soundUri?: string | null;
  soundTitle?: string | null;
  vibrate?: boolean;
  gradualVolume?: boolean;
  routines?: {
    morningBrief?: boolean;
    spotifyAutoPlay?: boolean;
  };
  status: string;
}

export interface SystemAlarmTone {
  title: string;
  uri: string;
}

const alarmBridge = NativeModules.LifeOsAlarmBridge as
  | {
      syncAlarms?: (alarmsJson: string) => Promise<string[]>;
      cancelAlarm?: (alarmId: string) => Promise<boolean>;
      cancelPostDismissCheckin?: () => Promise<boolean>;
      canScheduleExactAlarms?: () => Promise<boolean>;
      openExactAlarmSettings?: () => Promise<boolean>;
      listSystemAlarmTones?: () => Promise<SystemAlarmTone[]>;
      previewAlarmTone?: (uri: string | null) => Promise<boolean>;
      stopPreviewTone?: () => Promise<boolean>;
    }
  | undefined;

export async function syncAlarmsFromServer(): Promise<MobileAlarmItem[]> {
  try {
    const res = await apiClient.get<{ data?: { alarms?: MobileAlarmItem[] }; alarms?: MobileAlarmItem[] }>('/alarms');
    const alarms = res?.data?.alarms ?? res?.alarms ?? [];

    if (Platform.OS === 'android' && alarmBridge?.syncAlarms) {
      const syncedIds = await alarmBridge.syncAlarms(JSON.stringify(alarms));
      if (Array.isArray(syncedIds) && syncedIds.length > 0) {
        const deviceId = await getOrCreateMobileDeviceId();
        void apiClient.post('/alarms/ack', { deviceId, alarmIds: syncedIds }).catch(() => {});
      }
    }
    return alarms;
  } catch {
    return [];
  }
}

export async function cancelLocalAlarm(alarmId: string): Promise<void> {
  if (Platform.OS === 'android' && alarmBridge?.cancelAlarm) {
    await alarmBridge.cancelAlarm(alarmId).catch(() => {});
  }
}

export async function dismissPendingPostAlarmCheckin(): Promise<void> {
  if (Platform.OS === 'android' && alarmBridge?.cancelPostDismissCheckin) {
    await alarmBridge.cancelPostDismissCheckin().catch(() => {});
  }
}

export async function canScheduleExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  if (!alarmBridge?.canScheduleExactAlarms) return true;
  try {
    return Boolean(await alarmBridge.canScheduleExactAlarms());
  } catch {
    return true;
  }
}

export async function openExactAlarmSettings(): Promise<void> {
  if (Platform.OS === 'android' && alarmBridge?.openExactAlarmSettings) {
    await alarmBridge.openExactAlarmSettings().catch(() => {});
  }
}

export async function listSystemAlarmTones(): Promise<SystemAlarmTone[]> {
  if (Platform.OS === 'android' && alarmBridge?.listSystemAlarmTones) {
    try {
      const list = await alarmBridge.listSystemAlarmTones();
      if (Array.isArray(list) && list.length > 0) return list;
    } catch {
      // Fallback below
    }
  }
  return [{ title: 'Default', uri: '' }];
}

export async function previewAlarmTone(uri: string | null): Promise<void> {
  if (Platform.OS === 'android' && alarmBridge?.previewAlarmTone) {
    await alarmBridge.previewAlarmTone(uri).catch(() => {});
  }
}

export async function stopPreviewTone(): Promise<void> {
  if (Platform.OS === 'android' && alarmBridge?.stopPreviewTone) {
    await alarmBridge.stopPreviewTone().catch(() => {});
  }
}
