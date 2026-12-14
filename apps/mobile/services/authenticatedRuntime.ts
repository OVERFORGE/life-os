import { ActiveExecutionNotificationManager } from './ActiveExecutionNotificationManager';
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

export function activateAuthenticatedRuntime(): InteractionEventTransport | null {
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

    if (!activeTransportHolder.current) {
      const transport = new InteractionEventTransport({ endpoint: '/surface/events' });
      transport
        .onInvalidation((tags) => {
          void invalidateQueriesForTags(tags);
          void ActiveExecutionNotificationManager.getInstance().refreshState();
        })
        .onResyncRequired(() => {
          void queryClient.invalidateQueries();
          void ActiveExecutionNotificationManager.getInstance().refreshState();
        });
      activeTransportHolder.current = transport;
      void transport.connect();
    }
    return activeTransportHolder.current;
  } catch (e) {
    console.warn('Authenticated runtime activation skipped:', e);
    return activeTransportHolder.current;
  }
}

export function stopAuthenticatedRuntime(): void {
  activeTransportHolder.current?.disconnect();
  activeTransportHolder.current = null;
  ActiveExecutionNotificationManager.getInstance().stop();
}
