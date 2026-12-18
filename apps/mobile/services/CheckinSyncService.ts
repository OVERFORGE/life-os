import { NativeModules, Platform } from 'react-native';
import { apiClient } from '../utils/apiClient';

const alarmBridge = NativeModules.LifeOsAlarmBridge as
  | {
      syncCheckinSchedule?: (scheduleJson: string) => Promise<boolean>;
      dismissCheckinPrompt?: (promptId: string) => Promise<boolean>;
    }
  | undefined;

export async function syncCheckinScheduleFromServer(): Promise<void> {
  if (Platform.OS !== 'android' || !alarmBridge?.syncCheckinSchedule) return;
  try {
    const data = await apiClient.get<Record<string, unknown>>('/tray/pending');
    if (data && typeof data === 'object') {
      await alarmBridge.syncCheckinSchedule(JSON.stringify(data));
    }
  } catch {
    // Non-blocking background sync
  }
}

export async function dismissLocalCheckinPrompt(promptId: string): Promise<void> {
  if (Platform.OS !== 'android' || !alarmBridge?.dismissCheckinPrompt || !promptId) return;
  await alarmBridge.dismissCheckinPrompt(promptId).catch(() => {});
}
