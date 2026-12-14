import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AvenWorkspace } from '../../components/aven/AvenWorkspace';

export default function AvenModalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    mode?: string;
    conversationId?: string;
    initialPrompt?: string;
    autoFocus?: string;
  }>();

  return (
    <AvenWorkspace
      initialConversationId={params.conversationId}
      initialMode={params.mode || 'general'}
      initialPrompt={params.initialPrompt}
      autoFocus={params.autoFocus === '1'}
      onSwitchToVoice={(conversationId) =>
        router.replace({
          pathname: '/(modals)/aven-voice',
          params: conversationId ? { conversationId } : {},
        } as any)
      }
      onClose={() =>
        router.canGoBack() ? router.back() : router.replace('/(tabs)/cockpit' as any)
      }
    />
  );
}
