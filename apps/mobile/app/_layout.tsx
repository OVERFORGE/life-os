import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { router, Stack } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { Alert, AppState, type AppStateStatus, Button, Platform, Text, View } from 'react-native';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { darkTheme, palette } from '@life-os/design-system';
import '../global.css';
import { ToastProvider } from '../components/ui/Toast';
import { ActiveExecutionNotificationManager } from '../services/ActiveExecutionNotificationManager';
import { flushOfflineActionQueue } from '../services/HeadlessActionReceiver';
import { InteractionEventTransport } from '../services/InteractionEventTransport';
import { flushOfflineWorkoutQueue } from '../services/offlineWorkoutQueue';
import { apiClient, registerUnauthorizedHandler } from '../utils/apiClient';
import {
  registerDevicePushTokenAsync,
  registerForPushNotificationsAsync,
  scheduleAllTaskReminders,
  scheduleDailyReminder,
} from '../utils/notifications';
import {
  invalidateQueriesForTags,
  queryClient,
  queryPersister,
  shouldPersistQuery,
} from '../utils/queryClient';
import { getSecureToken, migrateLegacySessionOnBoot, performFullSignOut } from '../utils/secureSession';

const NavigationDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: darkTheme.colors.brand.primary,
    background: darkTheme.colors.background.base,
    card: darkTheme.colors.background.card,
    text: darkTheme.colors.text.primary,
    border: palette.neutral[600],
  },
};

// Global Error Handler: never leak raw error stacks to production Alert dialogs (MOB-SEC-017)
const defaultErrorHandler = (globalThis as any).ErrorUtils?.getGlobalHandler();
(globalThis as any).ErrorUtils?.setGlobalHandler((error: Error, isFatal: boolean) => {
  if (__DEV__ && isFatal) {
    Alert.alert(
      'Fatal Error Captured',
      `Message: ${error.message}\n\nStack: ${error.stack?.substring(0, 500)}`,
      [{ text: 'OK' }]
    );
  }
  if (defaultErrorHandler) {
    defaultErrorHandler(error, isFatal);
  }
});

function resolveNotificationRoute(data: Record<string, unknown> | undefined): string | null {
  if (!data || typeof data.route !== 'string') return null;
  const candidate = data.route.trim();
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return null;
  if (candidate === '/checkin') return '/(dashboard)/tools/daily-log';
  return candidate;
}

export default function RootLayout() {
  const transportRef = useRef<InteractionEventTransport | null>(null);

  useEffect(() => {
    let active = true;

    registerUnauthorizedHandler(async () => {
      await performFullSignOut({ skipServerRevoke: true });
      router.replace('/login');
    });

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

    // Clean up legacy persistent notification if present
    Notifications.dismissNotificationAsync('lifeos-persistent-notif').catch(() => {});

    // Cold-start & warm notification tap deep-link routing (MOB-NOT-005)
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!active || !response) return;
        const route = resolveNotificationRoute(
          response.notification?.request?.content?.data as Record<string, unknown> | undefined
        );
        if (route) {
          router.push(route as any);
        }
      })
      .catch(() => {});

    const notifResponseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      const route = resolveNotificationRoute(
        response?.notification?.request?.content?.data as Record<string, unknown> | undefined
      );
      if (route) {
        router.push(route as any);
      }
    });

    // Migrate legacy plaintext tokens to SecureStore and seed native Keystore vault on boot
    migrateLegacySessionOnBoot()
      .then((res) => {
        if (!active || !res.authenticated) return;
        void ActiveExecutionNotificationManager.getInstance().start();
        void scheduleAllTaskReminders();
        void flushOfflineActionQueue();
        void flushOfflineWorkoutQueue();
        if (Platform.OS === 'android') {
          void registerDevicePushTokenAsync();
        }

        const transport = new InteractionEventTransport({ endpoint: '/surface/events' });
        transport
          .onInvalidation((tags) => {
            void invalidateQueriesForTags(tags);
          })
          .onResyncRequired(() => {
            void queryClient.invalidateQueries();
          });
        transportRef.current = transport;
        void transport.connect();
      })
      .catch((e) => {
        console.warn('Secure boot migration skipped:', e);
      });

    // Event-driven foreground session validation, queue replay & stale data sync
    const appStateSub = AppState.addEventListener('change', async (nextState: AppStateStatus) => {
      if (nextState !== 'active') return;
      try {
        const token = await getSecureToken();
        if (!token) return;
        await apiClient.get('/user', { retries: 0 });
        await flushOfflineActionQueue();
        await flushOfflineWorkoutQueue();
        await queryClient.invalidateQueries({ queryKey: ['surface'] });
      } catch {
        // apiClient single-flight 401 handler executes performFullSignOut on revoked sessions
      }
    });

    return () => {
      active = false;
      appStateSub.remove();
      notifResponseSub.remove();
      registerUnauthorizedHandler(null);
      transportRef.current?.disconnect();
      transportRef.current = null;
    };
  }, []);

  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: 24 * 60 * 60 * 1000,
          dehydrateOptions: {
            shouldDehydrateQuery: (query) => shouldPersistQuery(query),
          },
        }}
      >
        <ThemeProvider value={NavigationDarkTheme}>
          <ToastProvider>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: darkTheme.colors.background.base },
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="login" options={{ headerShown: false }} />
              <Stack.Screen name="(dashboard)" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="(stack)" options={{ headerShown: false }} />
              <Stack.Screen
                name="(modals)/aven"
                options={{ presentation: 'modal', animation: 'slide_from_bottom', headerShown: false }}
              />
              <Stack.Screen
                name="(modals)/aven-voice"
                options={{ presentation: 'fullScreenModal', animation: 'fade', headerShown: false }}
              />
              <Stack.Screen
                name="chat-modal"
                options={{ presentation: 'transparentModal', animation: 'fade', headerShown: false }}
              />
              <Stack.Screen
                name="aven-transient"
                options={{
                  presentation: 'transparentModal',
                  animation: 'fade',
                  headerShown: false,
                  contentStyle: { backgroundColor: 'transparent' },
                }}
              />
            </Stack>
            <StatusBar style="light" />
          </ToastProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

export function ErrorBoundary(props: { error?: Error; retry: () => void }) {
  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: darkTheme.colors.background.base,
        padding: 20,
      }}
    >
      <Text style={{ color: darkTheme.colors.status.error, fontSize: 22, fontWeight: '700' }}>
        Application Error
      </Text>
      <Text style={{ color: darkTheme.colors.text.secondary, marginVertical: 16, textAlign: 'center' }}>
        {props.error?.message || 'Unexpected error'}
      </Text>
      <Button title="Retry" onPress={props.retry} color={darkTheme.colors.brand.primary} />
    </View>
  );
}
