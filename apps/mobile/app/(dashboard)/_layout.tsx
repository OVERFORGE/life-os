import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchWithAuth } from '../../utils/api';
import { scheduleAllTaskReminders } from '../../utils/notifications';

export default function DashboardLayout() {
  useEffect(() => {
    const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (localTimezone) {
      fetchWithAuth('/user', {
        method: 'PATCH',
        body: JSON.stringify({ settings: { timezone: localTimezone } }),
      }).catch((e) => console.log('Timezone sync failed', e));
    }

    scheduleAllTaskReminders().catch((e) => console.log('Task reminder sync failed', e));

    import('../../services/ActiveExecutionNotificationManager')
      .then(({ ActiveExecutionNotificationManager }) => ActiveExecutionNotificationManager.getInstance().start())
      .catch((e) => console.warn('Active execution manager setup skipped:', e));
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113' }} edges={['top']}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#111113' },
          animation: 'fade_from_bottom',
        }}
      />
    </SafeAreaView>
  );
}
