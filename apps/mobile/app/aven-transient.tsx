import React, { useEffect, useState } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { darkTheme } from '@life-os/design-system';
import { AvenVoiceController } from '../components/aven/AvenVoiceController';
import { AvenWorkspace } from '../components/aven/AvenWorkspace';

export type AmbientAvenMode = 'VOICE' | 'TEXT';

interface AvenTransientProps {
  initialMode?: 'voice' | 'text';
}

export default function AvenTransientModal({ initialMode }: AvenTransientProps) {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; conversationId?: string }>();
  const resolvedInitial: AmbientAvenMode =
    (initialMode || params.mode || 'voice').toLowerCase() === 'text' ? 'TEXT' : 'VOICE';

  const [mode, setMode] = useState<AmbientAvenMode>(resolvedInitial);
  const [convId, setConvId] = useState<string | undefined>(params.conversationId);

  const handleDismiss = () => {
    if (Platform.OS === 'android') {
      try {
        const { NativeModules } = require('react-native');
        if (NativeModules?.AvenActivityModule?.finishTask) {
          NativeModules.AvenActivityModule.finishTask();
          return;
        }
      } catch {
        // Fallback cleanly to app navigation
      }
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/cockpit' as any);
    }
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleDismiss();
      return true;
    });
    return () => sub.remove();
  });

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

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
  },
  sheet: {
    flex: 1,
  },
});
