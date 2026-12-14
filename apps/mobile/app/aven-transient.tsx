import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, DeviceEventEmitter, NativeModules, Platform, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';
import { darkTheme } from '@life-os/design-system';
import { AvenVoiceController } from '../components/aven/AvenVoiceController';
import { AvenWorkspace } from '../components/aven/AvenWorkspace';
import { queryClient } from '../utils/queryClient';

export type AmbientAvenMode = 'VOICE' | 'TEXT';

interface AvenTransientProps {
  initialMode?: 'voice' | 'text' | 'VOICE' | 'TEXT';
  mode?: 'voice' | 'text' | 'VOICE' | 'TEXT';
  conversationId?: string;
}

function AvenTransientContent({ initialMode, mode: propMode, conversationId }: AvenTransientProps) {
  const rawInitial = initialMode || propMode || 'voice';
  const resolvedInitial: AmbientAvenMode =
    String(rawInitial).toLowerCase() === 'text' ? 'TEXT' : 'VOICE';

  const [mode, setMode] = useState<AmbientAvenMode>(resolvedInitial);
  const [convId, setConvId] = useState<string | undefined>(conversationId);

  const handleDismiss = useCallback(() => {
    if (Platform.OS === 'android') {
      try {
        if (NativeModules?.LifeOsWidgetBridge?.dismissAvenSurface) {
          NativeModules.LifeOsWidgetBridge.dismissAvenSurface();
          return;
        }
      } catch {
        // Fallback cleanly to app navigation
      }
    }
    try {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)/cockpit' as any);
      }
    } catch {
      // Standalone AvenActivity without expo-router container
    }
  }, []);

  useEffect(() => {
    const modeSub = DeviceEventEmitter.addListener(
      'AvenSurfaceModeChanged',
      (payload?: { mode?: string; conversationId?: string }) => {
        if (payload?.mode) {
          setMode(String(payload.mode).toLowerCase() === 'text' ? 'TEXT' : 'VOICE');
        }
        if (payload?.conversationId) {
          setConvId(payload.conversationId);
        }
      }
    );
    return () => modeSub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleDismiss();
      return true;
    });
    return () => sub.remove();
  }, [handleDismiss]);

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.sheet}>
        {mode === 'VOICE' ? (
          <AvenVoiceController
            conversationId={convId}
            onConversationId={setConvId}
            onSwitchToText={(id) => {
              if (id) setConvId(id);
              setMode('TEXT');
            }}
            onClose={handleDismiss}
          />
        ) : (
          <AvenWorkspace
            compact
            initialConversationId={convId}
            onSwitchToVoice={(id) => {
              if (id) setConvId(id);
              setMode('VOICE');
            }}
            onClose={handleDismiss}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

export default function AvenTransientModal(props: AvenTransientProps) {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AvenTransientContent {...props} />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
  },
  sheet: {
    flex: 1,
  },
});
