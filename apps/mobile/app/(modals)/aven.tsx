import React, { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AvenWorkspace } from '../../components/aven/AvenWorkspace';
import { dismissPendingPostAlarmCheckin } from '../../services/AlarmSyncService';

export default function AvenModalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    mode?: string;
    conversationId?: string;
    initialPrompt?: string;
    autoFocus?: string;
    checkin?: string;
    alarmId?: string;
  }>();

  useEffect(() => {
    if (params.checkin === 'morning' || params.checkin === 'nap') {
      void dismissPendingPostAlarmCheckin();
    }
  }, [params.checkin]);

  const resolvedPrompt =
    params.initialPrompt ||
    (params.checkin === 'morning'
      ? 'I just woke up from my alarm. Let me share how rested I feel and my morning energy.'
      : params.checkin === 'nap'
      ? 'I just woke up from my nap.'
      : undefined);

  return (
    <AvenWorkspace
      initialConversationId={params.conversationId}
      initialMode={params.mode || 'general'}
      initialPrompt={resolvedPrompt}
      autoFocus={params.autoFocus === '1' || Boolean(params.checkin)}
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
