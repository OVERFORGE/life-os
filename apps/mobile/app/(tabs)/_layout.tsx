import React, { useEffect } from 'react';
import { Tabs } from 'expo-router';
import { SplitLuminousDock } from '../../components/navigation/SplitLuminousDock';
import { apiClient } from '../../utils/apiClient';
import { getDeviceTimezone } from '../../utils/timezone';
import { scheduleAllTaskReminders } from '../../utils/notifications';
import { ActiveExecutionNotificationManager } from '../../services/ActiveExecutionNotificationManager';

export default function TabsLayout() {
  useEffect(() => {
    const localTimezone = getDeviceTimezone();
    if (localTimezone) {
      void apiClient
        .patch('/user', { settings: { timezone: localTimezone } }, { retries: 0 })
        .catch(() => {});
    }

    void scheduleAllTaskReminders().catch(() => {});
    void ActiveExecutionNotificationManager.getInstance().start().catch(() => {});
  }, []);

  return (
    <Tabs
      tabBar={(props) => <SplitLuminousDock {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="cockpit" options={{ title: 'Cockpit' }} />
      <Tabs.Screen name="day" options={{ title: 'Day' }} />
      <Tabs.Screen name="explore" options={{ title: 'Explore' }} />
    </Tabs>
  );
}
