import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import { ActiveExecutionNotificationManager } from './ActiveExecutionNotificationManager';
import { syncAlarmsFromServer } from './AlarmSyncService';
import { syncCheckinScheduleFromServer } from './CheckinSyncService';
import { flushOfflineActionQueue } from './HeadlessActionReceiver';
import { InteractionEventTransport } from './InteractionEventTransport';
import { flushOfflineWorkoutQueue } from './offlineWorkoutQueue';
import {
  registerDevicePushTokenAsync,
  registerForPushNotificationsAsync,
  scheduleAllTaskReminders,
  scheduleDailyReminder,
} from '../utils/notifications';
import { invalidateQueriesForTags, queryClient } from '../utils/queryClient';

const activeTransportHolder: { current: InteractionEventTransport | null } = { current: null };
let appStateSubscription: NativeEventSubscription | null = null;
let runtimeActive = false;

export function activateAuthenticatedRuntime(): InteractionEventTransport | null {
  runtimeActive = true;
  try {
    registerForPushNotificationsAsync()
      .then((granted) => {
        scheduleDailyReminder().catch(() => {});
        if (granted) {
          void registerDevicePushTokenAsync();
        }
      })
      .catch((e) => {
        console.warn('Push registration skipped:', e);
      });

    void ActiveExecutionNotificationManager.getInstance().start().catch(() => {});
    void scheduleAllTaskReminders().catch(() => {});
    void flushOfflineActionQueue().catch(() => {});
    void flushOfflineWorkoutQueue().catch(() => {});
    void syncAlarmsFromServer().catch(() => {});
    void syncCheckinScheduleFromServer().catch(() => {});

    if (!activeTransportHolder.current) {
      const transport = new InteractionEventTransport({ endpoint: '/surface/events' });
      transport
        .onInvalidation((tags) => {
          void invalidateQueriesForTags(tags);
          void ActiveExecutionNotificationManager.getInstance().refreshState();
          if (tags.includes('surface') || tags.includes('dashboard') || tags.includes('settings')) {
            void syncAlarmsFromServer();
            void syncCheckinScheduleFromServer();
          }
        })
        .onResyncRequired(() => {
          void queryClient.invalidateQueries();
          void ActiveExecutionNotificationManager.getInstance().refreshState();
          void syncAlarmsFromServer();
          void syncCheckinScheduleFromServer();
        });
      activeTransportHolder.current = transport;
      void transport.connect();
    }

    if (!appStateSubscription && typeof AppState?.addEventListener === 'function') {
      appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
        if (!runtimeActive) return;
        if (nextState === 'active') {
          void activeTransportHolder.current?.connect();
          void syncAlarmsFromServer();
          void syncCheckinScheduleFromServer();
        } else {
          activeTransportHolder.current?.disconnect();
        }
      });
    }

    return activeTransportHolder.current;
  } catch (e) {
    console.warn('Authenticated runtime activation skipped:', e);
    return activeTransportHolder.current;
  }
}

export function stopAuthenticatedRuntime(): void {
  runtimeActive = false;
  appStateSubscription?.remove();
  appStateSubscription = null;
  activeTransportHolder.current?.disconnect();
  activeTransportHolder.current = null;
  ActiveExecutionNotificationManager.getInstance().stop();
}
