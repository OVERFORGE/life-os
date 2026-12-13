import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AvenWorkspace } from '../../components/aven/AvenWorkspace';

export default function AvenModalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; conversationId?: string }>();

  return (
    <AvenWorkspace
      initialConversationId={params.conversationId}
      initialMode={params.mode || 'general'}
      onSwitchToVoice={(conversationId) =>
        router.replace({
          pathname: '/(modals)/aven-voice',
          params: conversationId ? { conversationId } : {},
        } as any)
      }
      onClose={() => router.back()}
    />
  );
}
