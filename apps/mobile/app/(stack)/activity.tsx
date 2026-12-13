import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Sparkles,
  X,
} from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { apiClient } from '../../utils/apiClient';

interface ActivityItem {
  _id: string;
  type?: string;
  title: string;
  body: string;
  read?: boolean;
  createdAt: string;
}

interface TrayPrompt {
  id: string;
  kind: 'TASK_START_PROMPT' | 'MORNING_WAKE_CHECKIN' | 'ENERGY_STRESS_PULSE' | 'EOD_REFLECTION' | string;
  taskId?: string;
  occurrenceId?: string;
  title?: string;
  plannedDurationMinutes?: number;
  category?: string;
  date?: string;
}

interface TrayPendingResponse {
  visible?: boolean;
  activePrompt?: TrayPrompt | null;
  queuedCount?: number;
  prompts?: TrayPrompt[];
}

type ActivityFilter = 'all' | 'attention' | 'history';

export default function ActivityInboxScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [actingId, setActingId] = useState<string | null>(null);

  const markReadInFlightRef = React.useRef(false);

  const notificationsQuery = useFocusQuery<{ notifications?: ActivityItem[] }>({
    queryKey: QUERY_KEYS.activity(),
    queryFn: () => apiClient.get<{ notifications?: ActivityItem[] }>('/notifications'),
    staleTime: STALE_TIMES.surfaceState,
  });

  React.useEffect(() => {
    const list = notificationsQuery.data?.notifications;
    if (!list || !list.some((n) => !n.read) || markReadInFlightRef.current) return;
    markReadInFlightRef.current = true;
    void apiClient
      .put('/notifications', {})
      .then(() => {
        qc.setQueryData<{ notifications?: ActivityItem[] }>(QUERY_KEYS.activity(), (prev) =>
          prev?.notifications
            ? {
                ...prev,
                notifications: prev.notifications.map((n) => ({ ...n, read: true })),
              }
            : prev
        );
      })
      .catch(() => {
        markReadInFlightRef.current = false;
      });
  }, [notificationsQuery.data, qc]);

  const trayQuery = useFocusQuery<TrayPendingResponse>({
    queryKey: QUERY_KEYS.surfaceState(),
    queryFn: () => apiClient.get<TrayPendingResponse>('/tray/pending'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const attentionPrompts = useMemo(() => {
    if (Array.isArray(trayQuery.data?.prompts)) {
      return trayQuery.data.prompts;
    }
    return trayQuery.data?.activePrompt ? [trayQuery.data.activePrompt] : [];
  }, [trayQuery.data]);

  const historyItems = notificationsQuery.data?.notifications ?? [];
  const isLoading =
    (notificationsQuery.isLoading && !notificationsQuery.data) ||
    (trayQuery.isLoading && !trayQuery.data);

  const handleDispatchPrompt = async (
    prompt: TrayPrompt,
    actionType: 'start_execution' | 'defer_execution' | 'cancel_execution'
  ) => {
    const entityId = prompt.occurrenceId || prompt.taskId || prompt.id;
    setActingId(prompt.id);
    const prevTray = qc.getQueryData<TrayPendingResponse>(QUERY_KEYS.surfaceState());

    if (prevTray) {
      qc.setQueryData<TrayPendingResponse>(QUERY_KEYS.surfaceState(), {
        ...prevTray,
        visible: false,
        activePrompt: null,
        prompts: (prevTray.prompts || []).filter((p) => p.id !== prompt.id),
      });
    }

    try {
      await apiClient.post('/kernel/dispatch', {
        sourceSurface: 'MOBILE_ACTIVITY_INBOX',
        actionType,
        entityId,
        idempotencyKey: `activity_${actionType}_${prompt.id}_${Date.now()}`,
        payload:
          actionType === 'defer_execution'
            ? { deferMinutes: 15, occurrenceId: entityId, taskId: prompt.taskId }
            : actionType === 'start_execution'
              ? {
                  occurrenceId: entityId,
                  taskId: prompt.taskId,
                  plannedDurationMinutes: prompt.plannedDurationMinutes || 30,
                }
              : { occurrenceId: entityId, reason: 'Dismissed from Activity inbox' },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.surfaceState() }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.activity() }),
        qc.invalidateQueries({ queryKey: ['timeline'] }),
      ]);
    } catch (err: any) {
      if (prevTray) {
        qc.setQueryData(QUERY_KEYS.surfaceState(), prevTray);
      }
      Alert.alert('Action Failed', err?.message || 'Could not apply decision');
    } finally {
      setActingId(null);
    }
  };

  const handleOpenPromptCheckin = (prompt: TrayPrompt) => {
    if (
      prompt.kind === 'MORNING_WAKE_CHECKIN' ||
      prompt.kind === 'ENERGY_STRESS_PULSE' ||
      prompt.kind === 'EOD_REFLECTION'
    ) {
      router.push('/(dashboard)/tools/daily-log' as any);
      return;
    }
    router.push('/(modals)/aven' as any);
  };

  const showAttentionSection = filter === 'all' || filter === 'attention';
  const showHistorySection = filter === 'all' || filter === 'history';

  const visibleEmpty =
    (filter === 'all' && attentionPrompts.length === 0 && historyItems.length === 0) ||
    (filter === 'attention' && attentionPrompts.length === 0) ||
    (filter === 'history' && historyItems.length === 0);

  const listHeader = (
    <View>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          style={styles.backBtn}
        >
          <ArrowLeft size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Activity & Attention</Text>
        <TouchableOpacity
          onPress={() => {
            void notificationsQuery.refetch();
            void trayQuery.refetch();
          }}
          accessibilityRole="button"
          accessibilityLabel="Refresh activity"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.filterRow}>
        {([
          { id: 'all', label: 'All' },
          { id: 'attention', label: `Attention${attentionPrompts.length ? ` (${attentionPrompts.length})` : ''}` },
          { id: 'history', label: 'History' },
        ] as const).map((tab) => {
          const active = filter === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              onPress={() => setFilter(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.filterTab, active && styles.filterTabActive]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {isLoading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} size="large" />
          <Text style={styles.mutedText}>Syncing attention & history...</Text>
        </View>
      ) : visibleEmpty ? (
        <View style={styles.emptyCard}>
          <View style={styles.calmHalo}>
            <CheckCircle2 size={32} color={darkTheme.colors.status.success} />
          </View>
          <Text style={styles.emptyTitle}>
            {filter === 'history'
              ? 'No recent system activity'
              : 'All clear. Nothing needs you right now'}
          </Text>
          <Text style={styles.emptySub}>
            Pending confirmations, interventions, and execution checkpoints will surface here calmly when timely.
          </Text>
          <TouchableOpacity
            onPress={() => router.push('/(tabs)/day' as any)}
            accessibilityRole="button"
            accessibilityLabel="Return to Day"
            style={styles.emptyCta}
          >
            <Text style={styles.emptyCtaText}>Return to Day</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View>
          {showAttentionSection && attentionPrompts.length > 0 && (
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>REQUIRES ATTENTION</Text>
              {attentionPrompts.map((prompt) => {
                const isTaskPrompt = prompt.kind === 'TASK_START_PROMPT';
                const isActing = actingId === prompt.id;
                const heading = isTaskPrompt
                  ? prompt.title || 'Scheduled Session Ready'
                  : prompt.kind === 'MORNING_WAKE_CHECKIN'
                    ? 'Morning Energy & Sleep Check-in'
                    : prompt.kind === 'EOD_REFLECTION'
                      ? 'Evening Wind-down Reflection'
                      : 'Energy & Stress Pulse';

                return (
                  <View key={prompt.id} style={styles.attentionCard}>
                    <View style={styles.attentionTopRow}>
                      <View style={styles.attentionBadge}>
                        <Sparkles size={12} color={darkTheme.colors.brand.primary} />
                        <Text style={styles.attentionBadgeText}>
                          {isTaskPrompt ? 'EXECUTION READY' : 'CHECK-IN'}
                        </Text>
                      </View>
                      {prompt.plannedDurationMinutes ? (
                        <Text style={styles.attentionDuration}>
                          {prompt.plannedDurationMinutes}m
                        </Text>
                      ) : null}
                    </View>

                    <Text style={styles.attentionTitle}>{heading}</Text>
                    <Text style={styles.attentionBody}>
                      {isTaskPrompt
                        ? 'Start this scheduled block now, defer by 15 minutes, or dismiss.'
                        : 'Take 15 seconds to log your current energy signal so Aven can adjust your cadence.'}
                    </Text>

                    {isTaskPrompt ? (
                      <View style={styles.attentionActions}>
                        <TouchableOpacity
                          disabled={isActing}
                          onPress={() => void handleDispatchPrompt(prompt, 'start_execution')}
                          accessibilityRole="button"
                          accessibilityLabel={`Start ${heading}`}
                          style={styles.commitBtn}
                        >
                          <Check size={14} color={palette.neutral[950]} />
                          <Text style={styles.commitBtnText}>Start Now</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={isActing}
                          onPress={() => void handleDispatchPrompt(prompt, 'defer_execution')}
                          accessibilityRole="button"
                          accessibilityLabel={`Snooze ${heading} 15 minutes`}
                          style={styles.secondaryActionBtn}
                        >
                          <Clock size={14} color={darkTheme.colors.text.primary} />
                          <Text style={styles.secondaryActionText}>+15m</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={isActing}
                          onPress={() => void handleDispatchPrompt(prompt, 'cancel_execution')}
                          accessibilityRole="button"
                          accessibilityLabel={`Dismiss ${heading}`}
                          style={styles.dismissBtn}
                        >
                          <X size={14} color={darkTheme.colors.text.muted} />
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <TouchableOpacity
                        onPress={() => handleOpenPromptCheckin(prompt)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${heading}`}
                        style={styles.commitBtn}
                      >
                        <Text style={styles.commitBtnText}>Open Check-in</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </View>
          )}
          {showHistorySection && historyItems.length > 0 && (
            <Text style={styles.sectionLabel}>RECENT ACTIVITY</Text>
          )}
        </View>
      )}
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={!isLoading && !visibleEmpty && showHistorySection ? historyItems : []}
        keyExtractor={(item) => item._id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 10 }}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        renderItem={({ item }) => {
          const isUnread = !item.read;
          return (
            <TouchableOpacity
              onPress={() => router.push('/(modals)/aven' as any)}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${item.body}`}
              activeOpacity={0.8}
              style={[styles.itemCard, isUnread && styles.itemCardUnread]}
            >
              <View style={styles.iconCol}>
                {item.type === 'alert' ? (
                  <AlertCircle size={18} color={darkTheme.colors.brand.primary} />
                ) : (
                  <Bell
                    size={18}
                    color={
                      isUnread ? darkTheme.colors.brand.primary : darkTheme.colors.text.muted
                    }
                  />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.itemTitle,
                    isUnread && { color: darkTheme.colors.text.primary },
                  ]}
                >
                  {item.title}
                </Text>
                <Text style={styles.itemBody}>{item.body}</Text>
                <Text style={styles.itemMeta}>
                  {new Date(item.createdAt).toLocaleDateString()} ·{' '}
                  {new Date(item.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
              </View>
            </TouchableOpacity>
          );
        }}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    marginBottom: 10,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 17,
    fontWeight: '700',
  },
  refreshText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  filterTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
  },
  filterTabActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  filterText: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  filterTextActive: {
    color: darkTheme.colors.brand.primary,
  },
  centerWrap: {
    paddingTop: 72,
    alignItems: 'center',
  },
  mutedText: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    marginTop: 14,
  },
  emptyCard: {
    marginTop: 24,
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    padding: 28,
    alignItems: 'center',
  },
  calmHalo: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(107,142,123,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  emptySub: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyCta: {
    marginTop: 18,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[600],
  },
  emptyCtaText: {
    color: darkTheme.colors.text.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  feedStack: { gap: 18, paddingBottom: 32 },
  sectionBlock: { gap: 10 },
  sectionLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  attentionCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 16,
    padding: 16,
  },
  attentionTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  attentionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(217,139,43,0.14)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  attentionBadgeText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  attentionDuration: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
    fontWeight: '700',
  },
  attentionTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  attentionBody: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  attentionActions: {
    flexDirection: 'row',
    gap: 8,
  },
  commitBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 10,
  },
  commitBtnText: {
    color: palette.neutral[950],
    fontSize: 13,
    fontWeight: '800',
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  secondaryActionText: {
    color: darkTheme.colors.text.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  dismissBtn: {
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 12,
  },
  itemCard: {
    flexDirection: 'row',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: darkTheme.colors.background.card,
    borderColor: palette.neutral[600],
    gap: 12,
  },
  itemCardUnread: {
    backgroundColor: 'rgba(217, 139, 43, 0.08)',
    borderColor: 'rgba(217, 139, 43, 0.28)',
  },
  iconCol: { marginTop: 2 },
  itemTitle: {
    color: darkTheme.colors.text.secondary,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  itemBody: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },
  itemMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
});
