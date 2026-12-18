import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

let notifee: any = null;
let TriggerType: any = null;
let AndroidImportance: any = null;
let AndroidVisibility: any = null;
let AlarmType: any = null;

try {
  const notifeeModule = require('@notifee/react-native');
  notifee = notifeeModule.default;
  TriggerType = notifeeModule.TriggerType;
  AndroidImportance = notifeeModule.AndroidImportance;
  AndroidVisibility = notifeeModule.AndroidVisibility;
  AlarmType = notifeeModule.AlarmType;
} catch (_) { }

export const REMINDER_CHANNEL_ID = 'lifeos_reminder_channel';
export const CHECKIN_CHANNEL_ID = 'energyCheckinSchedule';

export async function ensureCheckinChannel() {
  if (!notifee || Platform.OS !== 'android') return;
  try {
    await notifee.createChannel({
      id: CHECKIN_CHANNEL_ID,
      name: 'LifeOS Energy Check-Ins',
      importance: AndroidImportance ? AndroidImportance.HIGH : 4,
      visibility: AndroidVisibility ? AndroidVisibility.PRIVATE : 0,
      vibration: true,
      vibrationPattern: [0, 200, 150, 200],
      sound: 'default',
      lights: true,
      lightColor: '#D98B2B',
    });
  } catch (e) {
    console.warn('[notifications] Failed to create checkin channel:', e);
  }
}

export async function ensureReminderChannel() {
  if (!notifee || Platform.OS !== 'android') return;
  try {
    await notifee.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: 'LifeOS Task Reminders',
      importance: AndroidImportance ? AndroidImportance.HIGH : 4,
      visibility: AndroidVisibility ? AndroidVisibility.PRIVATE : 0,
      vibration: true,
      vibrationPattern: [0, 300, 200, 300],
      sound: 'default',
      lights: true,
      lightColor: '#D98B2B',
    });
  } catch (e) {
    console.warn('[notifications] Failed to create reminder channel:', e);
  }
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function registerForPushNotificationsAsync() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: (Notifications as any).AndroidImportance?.MAX ?? 5,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#D98B2B',
      lockscreenVisibility: (Notifications as any).AndroidNotificationVisibility?.PRIVATE ?? 0,
    });
    await ensureReminderChannel();
    await ensureCheckinChannel();
  }

  if (Device.isDevice) {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (notifee) {
      try {
        await notifee.requestPermission();
      } catch (_) { }
    }
    if (finalStatus !== 'granted') {
      console.log('Failed to get notification permissions');
      return false;
    }
    return true;
  }
  return false;
}

import { fetchWithAuth } from './api';
import { getOrCreateMobileDeviceId } from './deviceIdentity';

export async function registerDevicePushTokenAsync(): Promise<string | null> {
  if (Platform.OS !== 'android' || !Device.isDevice) {
    return null;
  }
  try {
    const tokenResult = await Notifications.getDevicePushTokenAsync();
    const pushToken = typeof tokenResult?.data === 'string' ? tokenResult.data : '';
    if (!pushToken) {
      return null;
    }

    const deviceId = await getOrCreateMobileDeviceId();
    const res = await fetchWithAuth('/devices/push-token', {
      method: 'POST',
      body: JSON.stringify({
        platform: 'ANDROID',
        pushToken,
        deviceId,
        deviceName: Device.modelName || 'Android Device',
        appVersion: '1.0.0',
      }),
    });
    if (!res.ok) {
      console.warn('[notifications] Failed to register FCM push token with backend:', res.status);
    }
    return pushToken;
  } catch (err) {
    // Graceful when Firebase google-services.json is not yet configured in local builds
    console.warn('[notifications] Native push token unavailable:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function scheduleDailyReminder() {
  // Targeted cancellation so task/checkin schedules are preserved
  const existing = await Notifications.getAllScheduledNotificationsAsync();
  for (const item of existing) {
    if (
      item.identifier === 'lifeos-daily-log' ||
      item.identifier === 'lifeos-weight-reminder'
    ) {
      await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => { });
    }
  }

  // Schedule 12 AM daily reminder
  await Notifications.scheduleNotificationAsync({
    identifier: 'lifeos-daily-log',
    content: {
      title: 'Daily Log Reminder',
      body: 'Did you hit your goals today? Open LifeOS to log your progress before you sleep.',
      data: { route: '/(stack)/activity' },
      sound: true,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: 0,
      minute: 0,
    },
  });

  // Fetch user preferences for weight reminder
  try {
    const res = await fetchWithAuth('/user');
    if (res.ok) {
      const data = await res.json();
      const prefs = data.preferences || {};

      if (prefs.weightReminderEnabled !== false) {
        // Weekday starts from 1 (Sunday) in Expo Notifications
        const day = (prefs.weightReminderDay ?? 0) + 1;
        const hour = prefs.weightReminderHour ?? 9;

        await Notifications.scheduleNotificationAsync({
          identifier: 'lifeos-weight-reminder',
          content: {
            title: 'Time for a Weigh-in',
            body: 'Consistent tracking helps LifeOS adapt your maintenance calories. Log your weight now.',
            data: { route: '/(dashboard)/health' },
            sound: true,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
            weekday: day,
            hour: hour,
            minute: 0,
          },
        });
      }
    }
  } catch (e) {
    console.error('Failed to schedule weight reminder', e);
  }
}

/**
 * Schedules high-priority exact push notifications for a single task's reminder timestamps.
 * Uses Notifee exact alarm triggers on Android to guarantee delivery even during Doze/Idle.
 * Only schedules reminders that are in the future.
 */
export async function scheduleTaskReminders(task: {
  _id: string;
  title: string;
  dueDate?: string;
  dueTime?: string | null;
  reminders?: string[];
}) {
  const reminderList: string[] = [...(task.reminders || [])];

  // If no explicit reminders, but task has dueDate and dueTime, derive reminder timestamp
  if (reminderList.length === 0 && task.dueDate && task.dueTime) {
    try {
      const dueMatch = String(task.dueTime).trim().match(/^(\d{1,2}):(\d{2})$/);
      if (dueMatch) {
        const paddedHour = dueMatch[1].padStart(2, '0');
        const paddedMin = dueMatch[2].padStart(2, '0');
        const localDate = new Date(`${task.dueDate}T${paddedHour}:${paddedMin}:00`);
        if (!isNaN(localDate.getTime())) {
          reminderList.push(localDate.toISOString());
        }
      }
    } catch (_) { }
  }

  if (reminderList.length === 0) return;

  const now = new Date();

  // Cancel any existing Notifee triggers for this task
  if (notifee && Platform.OS === 'android') {
    try {
      for (let i = 0; i < 10; i++) {
        await notifee.cancelNotification(`task-${task._id}-reminder-${i}`);
      }
    } catch (_) { }
  }

  for (let i = 0; i < reminderList.length; i++) {
    const reminderDate = new Date(reminderList[i]);
    if (isNaN(reminderDate.getTime()) || reminderDate <= now) continue; // skip invalid/past reminders

    const minutesUntil = Math.round((reminderDate.getTime() - now.getTime()) / 60000);
    const timeLabel = reminderDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const notifId = `task-${task._id}-reminder-${i}`;
    let scheduledViaNotifee = false;

    // 1. Primary Android Delivery: Notifee Exact Alarm Trigger (no duplicate Expo trigger when active)
    if (notifee && Platform.OS === 'android') {
      const notifPayload = {
        id: notifId,
        title: task.title,
        body: minutesUntil <= 2
          ? 'Scheduled focus time — ready to start?'
          : `Due at ${timeLabel} — scheduled focus block`,
        android: {
          channelId: REMINDER_CHANNEL_ID,
          importance: AndroidImportance ? AndroidImportance.HIGH : 4,
          priority: 'high',
          visibility: AndroidVisibility ? AndroidVisibility.PRIVATE : 0,
          smallIcon: 'notification_icon',
          color: '#D98B2B',
          pressAction: {
            id: 'default',
            launchActivity: 'default',
          },
          actions: [
            {
              title: 'Start',
              pressAction: {
                id: 'ACTION_START',
              },
            },
            {
              title: '+15m',
              pressAction: {
                id: 'ACTION_EXTEND',
              },
            },
          ],
          sound: 'default',
          vibrationPattern: [0, 300, 200, 300],
          lightColor: '#D98B2B',
        },
        data: {
          route: `/(dashboard)/tools/tasks/${task._id}`,
          taskId: task._id,
          entityId: task._id,
          idempotencySeed: task._id,
          plannedDurationMinutes: String((task as any).metadata?.estimatedDuration || 15),
        },
      };

      try {
        await ensureReminderChannel();
        await notifee.createTriggerNotification(notifPayload, {
          type: TriggerType ? TriggerType.TIMESTAMP : 0,
          timestamp: reminderDate.getTime(),
          alarmManager: {
            type: AlarmType ? AlarmType.SET_EXACT_AND_ALLOW_WHILE_IDLE : 3,
          },
        });
        scheduledViaNotifee = true;
      } catch {
        // Fallback when SCHEDULE_EXACT_ALARM is denied: retry inexact Notifee trigger
        try {
          await notifee.createTriggerNotification(notifPayload, {
            type: TriggerType ? TriggerType.TIMESTAMP : 0,
            timestamp: reminderDate.getTime(),
          });
          scheduledViaNotifee = true;
        } catch (err) {
          console.warn('[notifications] Notifee trigger scheduling failed, falling back to Expo:', err);
        }
      }
    }

    // 2. Fallback / iOS Delivery: Expo Notifications ONLY when Notifee did not schedule
    if (!scheduledViaNotifee) {
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: notifId,
          content: {
            title: task.title,
            body: minutesUntil <= 2
              ? 'Scheduled focus time — ready to start?'
              : `Due at ${timeLabel} — scheduled focus block`,
            data: {
              route: `/(dashboard)/tools/tasks/${task._id}`,
              taskId: task._id,
              entityId: task._id,
              idempotencySeed: task._id,
            },
            sound: true,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: reminderDate,
          },
        });
      } catch (_) { }
    }
  }
}

/**
 * Fetches all pending tasks from the backend and re-schedules
 * all future task reminders as local high-priority exact triggers.
 * Call this on app boot and after any task is created/updated.
 */
export async function scheduleAllTaskReminders() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const res = await fetchWithAuth('/tasks/list', {
      headers: {
        'x-timezone': tz,
      },
    });
    if (!res.ok) return;
    const data = await res.json();
    const allTasks = [
      ...(data.today || []),
      ...(data.upcoming || []),
      ...(data.overdue || []),
    ];

    // Cancel existing Notifee task triggers
    if (notifee && Platform.OS === 'android') {
      try {
        const triggerIds = await notifee.getTriggerNotificationIds();
        for (const id of triggerIds) {
          if (id.startsWith('task-')) {
            await notifee.cancelNotification(id);
          }
        }
      } catch (err) {
        console.warn('[notifications] Error clearing Notifee triggers:', err);
      }
    }

    // Cancel existing Expo task notifications
    try {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      for (const n of scheduled) {
        if (n.identifier.startsWith('task-')) {
          await Notifications.cancelScheduledNotificationAsync(n.identifier);
        }
      }
    } catch (_) { }

    // Enforce iOS 64 local notification ceiling cleanly (leave room for daily/weight/checkin schedules)
    const tasksToSchedule =
      Platform.OS === 'ios'
        ? allTasks
          .filter((t) => t.status === 'pending' && t.dueDate)
          .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
          .slice(0, 45)
        : allTasks;

    // Re-schedule for each pending task
    for (const task of tasksToSchedule) {
      if (task.status !== 'pending') continue;
      await scheduleTaskReminders(task);
    }
  } catch (e) {
    console.error('Failed to schedule task reminders', e);
  }
}

export interface CheckinSlotNotification {
  slotIndex: number;
  kind: 'MORNING_SLEEP_AND_ENERGY' | 'ENERGY_PULSE' | 'EOD_REFLECTION';
  scheduledAtUtc: number;
  status: string;
}

/**
 * Schedules exact Notifee alarms (with Expo fallback) for active PENDING/SNOOZED check-in slots,
 * and cancels notifications for any suppressed, completed, skipped, missed, or cancelled slots.
 */
export async function scheduleCheckinSlots(
  date: string,
  slots: CheckinSlotNotification[]
) {
  const nowMs = Date.now();
  await ensureCheckinChannel();

  const cappedSlots = Platform.OS === 'ios' ? slots.slice(0, 12) : slots;
  for (const slot of cappedSlots) {
    const notifId = `checkin-${date}-${slot.slotIndex}`;
    const isActive = slot.status === 'PENDING' || slot.status === 'SNOOZED';

    if (!isActive || slot.scheduledAtUtc <= nowMs) {
      if (notifee && Platform.OS === 'android') {
        try {
          await notifee.cancelNotification(notifId);
        } catch (_) { }
      }
      try {
        await Notifications.cancelScheduledNotificationAsync(notifId);
      } catch (_) { }
      continue;
    }

    const title =
      slot.kind === 'MORNING_SLEEP_AND_ENERGY'
        ? 'Morning Check-In'
        : slot.kind === 'EOD_REFLECTION'
          ? 'Evening Reflection'
          : 'Energy Check-In';
    const body =
      slot.kind === 'MORNING_SLEEP_AND_ENERGY'
        ? 'How did you sleep, and what is your morning energy (1–5)?'
        : slot.kind === 'EOD_REFLECTION'
          ? 'Wrap up your day: overall mood & strain (1–5).'
          : 'Quick pulse: what is your energy level right now (1–5)?';

    // Deduplicated scheduling: Notifee on Android, Expo fallback elsewhere
    let scheduledViaNotifee = false;
    if (notifee && Platform.OS === 'android') {
      const checkinPayload = {
        id: notifId,
        title,
        body,
        android: {
          channelId: CHECKIN_CHANNEL_ID,
          importance: AndroidImportance ? AndroidImportance.HIGH : 4,
          priority: 'high',
          visibility: AndroidVisibility ? AndroidVisibility.PRIVATE : 0,
          smallIcon: 'notification_icon',
          color: '#D98B2B',
          pressAction: { id: 'default', launchActivity: 'default' },
          sound: 'default',
        },
        data: {
          route: '/(dashboard)/tools/daily-log',
          date,
          slotIndex: String(slot.slotIndex),
          kind: slot.kind,
        },
      };

      try {
        await notifee.createTriggerNotification(checkinPayload, {
          type: TriggerType ? TriggerType.TIMESTAMP : 0,
          timestamp: slot.scheduledAtUtc,
          alarmManager: {
            type: AlarmType ? AlarmType.SET_EXACT_AND_ALLOW_WHILE_IDLE : 3,
          },
        });
        scheduledViaNotifee = true;
      } catch {
        try {
          await notifee.createTriggerNotification(checkinPayload, {
            type: TriggerType ? TriggerType.TIMESTAMP : 0,
            timestamp: slot.scheduledAtUtc,
          });
          scheduledViaNotifee = true;
        } catch (err) {
          console.warn('[notifications] Failed to schedule Notifee checkin trigger:', err);
        }
      }
    }

    if (!scheduledViaNotifee) {
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: notifId,
          content: {
            title,
            body,
            data: { route: '/(dashboard)/tools/daily-log', date, slotIndex: slot.slotIndex, kind: slot.kind },
            sound: true,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(slot.scheduledAtUtc),
          },
        });
      } catch (_) { }
    }
  }
}



