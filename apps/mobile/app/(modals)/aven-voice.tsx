import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { darkTheme } from '@life-os/design-system';
import { AvenVoiceController } from '../../components/aven/AvenVoiceController';

export default function AvenVoiceModalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ conversationId?: string }>();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: darkTheme.colors.background.base }}>
      <AvenVoiceController
        conversationId={params.conversationId}
        onSwitchToText={(conversationId) =>
          router.replace({
            pathname: '/(modals)/aven',
            params: conversationId ? { conversationId } : {},
          } as any)
        }
        onClose={() =>
        router.canGoBack() ? router.back() : router.replace('/(tabs)/cockpit' as any)
      }
      />
    </SafeAreaView>
  );
}
