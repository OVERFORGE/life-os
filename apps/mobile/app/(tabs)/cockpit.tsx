import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { SlidersHorizontal } from 'lucide-react-native';
import { GlobalHeader } from '../../components/navigation/GlobalHeader';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { TrajectoryCard, CurrentEraCard, GoalLoadCard } from '../../components/dashboard/Cards';
import {
  formatSystemPhase,
  SummaryGrid,
  SystemInsightCard,
  SystemInsightPayload,
} from '../../components/dashboard/StatCards';
import { StreakGrid, PersonalRecords, InsightsGrid, Heatmap } from '../../components/dashboard/Lists';
import { MoodEnergyChart } from '../../components/dashboard/Graphs';
import { DashboardTaskCard } from '../../components/dashboard/TaskCard';
import { ShortcutsSheet } from '../../components/cockpit/ShortcutsSheet';
import { resolvePinnedShortcuts } from '../../components/cockpit/shortcutCatalog';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { apiClient } from '../../utils/apiClient';

interface UserProfileResponse {
  name?: string;
  email?: string;
  preferences?: {
    mobileShortcuts?: string[];
    windingDownTime?: string | null;
    windDownTime?: string | null;
    checkinCadenceHours?: number | null;
    checkinIntervalHours?: number | null;
  };
}

export default function CockpitScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [savingShortcuts, setSavingShortcuts] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  const logsQuery = useFocusQuery<any[]>({
    queryKey: QUERY_KEYS.health('dashboard-logs'),
    queryFn: () => apiClient.get<any[]>('/daily-log/dashboard'),
    staleTime: STALE_TIMES.health,
  });

  const trajectoryQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.insights('trajectory'),
    queryFn: () => apiClient.get<any>('/insights/trajectory'),
    staleTime: STALE_TIMES.insights,
  });

  const systemInsightQuery = useFocusQuery<{ ok?: boolean; insight?: SystemInsightPayload | null }>({
    queryKey: QUERY_KEYS.insights('system'),
    queryFn: () => apiClient.get<{ ok?: boolean; insight?: SystemInsightPayload | null }>('/insights/system'),
    staleTime: STALE_TIMES.insights,
  });

  const goalLoadQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.goals(),
    queryFn: async () => {
      const res = await apiClient.get<{ ok?: boolean; goalLoad?: any }>('/dashboard/goal-load');
      return res?.goalLoad ?? res;
    },
    staleTime: STALE_TIMES.goals,
  });

  const userQuery = useFocusQuery<UserProfileResponse>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<UserProfileResponse>('/user'),
    staleTime: STALE_TIMES.userProfile,
  });

  const notificationsQuery = useFocusQuery<{ notifications?: Array<{ read?: boolean }> }>({
    queryKey: QUERY_KEYS.activity(),
    queryFn: () => apiClient.get<{ notifications?: Array<{ read?: boolean }> }>('/notifications'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const trayQuery = useFocusQuery<{
    visible?: boolean;
    activePrompt?: unknown;
    queuedCount?: number;
    prompts?: unknown[];
  }>({
    queryKey: QUERY_KEYS.surfaceState(),
    queryFn: () => apiClient.get('/tray/pending'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const isLoading = logsQuery.isLoading && !logsQuery.data;
  const pendingAttentionCount = Array.isArray(trayQuery.data?.prompts)
    ? trayQuery.data.prompts.length
    : trayQuery.data?.visible || trayQuery.data?.activePrompt
      ? 1 + (trayQuery.data?.queuedCount ?? 0)
      : 0;
  const hasUnreadActivity =
    pendingAttentionCount > 0 ||
    Boolean(notificationsQuery.data?.notifications?.some((n) => !n.read));

  const firstName = String(userQuery.data?.name || '').trim().split(/\s+/)[0] || '';
  const savedShortcutIds = userQuery.data?.preferences?.mobileShortcuts;
  const { resolved: pinnedShortcuts, invalidIds } = useMemo(
    () => resolvePinnedShortcuts(savedShortcutIds),
    [savedShortcutIds]
  );

  const systemInsight = systemInsightQuery.data?.insight ?? null;
  const currentPhaseLabel = formatSystemPhase(
    systemInsight?.phase || trajectoryQuery.data?.phase
  );
  const windDownDisplay =
    userQuery.data?.preferences?.windingDownTime ||
    userQuery.data?.preferences?.windDownTime ||
    null;
  const cadenceHours =
    userQuery.data?.preferences?.checkinCadenceHours ??
    userQuery.data?.preferences?.checkinIntervalHours ??
    null;

  const handleSaveShortcuts = async (nextIds: string[]) => {
    setSavingShortcuts(true);
    setShortcutError(null);
    const prevUser = qc.getQueryData<UserProfileResponse>(QUERY_KEYS.userProfile());

    if (prevUser) {
      qc.setQueryData<UserProfileResponse>(QUERY_KEYS.userProfile(), {
        ...prevUser,
        preferences: {
          ...prevUser.preferences,
          mobileShortcuts: nextIds,
        },
      });
    }

    try {
      await apiClient.patch('/user', {
        preferences: {
          mobileShortcuts: nextIds,
        },
      });
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.userProfile() });
      setShortcutsOpen(false);
    } catch (err: any) {
      if (prevUser) {
        qc.setQueryData(QUERY_KEYS.userProfile(), prevUser);
      }
      setShortcutError(err?.message || 'Could not save shortcuts. Please retry.');
    } finally {
      setSavingShortcuts(false);
    }
  };

  return (
    <ScreenContainer scrollable hasBottomDock>
      <GlobalHeader
        hasUnreadActivity={hasUnreadActivity}
        userName={userQuery.data?.name}
        userEmail={userQuery.data?.email}
      />

      <View style={styles.greetingBlock}>
        <Text style={styles.greetingTitle}>
          {firstName ? `Ready, ${firstName}.` : 'Your Cockpit.'}
        </Text>
        <Text style={styles.greetingSub}>
          Tap the luminous orb below for Aven, or hold to speak.
        </Text>
      </View>

      {/* Cadence & Attention Overview Card */}
      <View style={styles.cadenceCard}>
        <View style={styles.cadenceTopRow}>
          <View>
            <Text style={styles.cadenceMicro}>CURRENT CADENCE</Text>
            <Text style={styles.cadenceTitle}>{currentPhaseLabel}</Text>
          </View>
          {pendingAttentionCount > 0 ? (
            <TouchableOpacity
              onPress={() => router.push('/(stack)/activity' as any)}
              accessibilityRole="button"
              accessibilityLabel={`${pendingAttentionCount} attention items pending`}
              style={styles.attentionPill}
            >
              <Text style={styles.attentionPillText}>{pendingAttentionCount} Pending</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.calmPill}>
              <Text style={styles.calmPillText}>Aligned</Text>
            </View>
          )}
        </View>
        <View style={styles.cadenceMetaRow}>
          <Text style={styles.cadenceMeta}>
            Wind-down: {windDownDisplay || 'Adaptive'}
          </Text>
          <Text style={styles.cadenceMeta}>
            Check-in: {cadenceHours ? `${cadenceHours}h cadence` : 'Auto cadence'}
          </Text>
        </View>
      </View>

      {/* Customizable Quick Shortcuts Strip */}
      <View style={styles.shortcutHeaderRow}>
        <Text style={styles.shortcutSectionTitle}>SHORTCUTS</Text>
        <TouchableOpacity
          onPress={() => {
            setShortcutError(null);
            setShortcutsOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Customize Cockpit shortcuts"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.customizeBtn}
        >
          <SlidersHorizontal size={12} color={darkTheme.colors.brand.primary} />
          <Text style={styles.customizeBtnText}>Customize</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.shortcutRow}>
        {pinnedShortcuts.map((item) => (
          <TouchableOpacity
            key={item.id}
            onPress={() => router.push(item.route as any)}
            style={styles.shortcutChip}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            activeOpacity={0.8}
          >
            <Text style={styles.shortcutLabel}>{item.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
          <Text style={styles.loadingText}>Syncing telemetry...</Text>
        </View>
      ) : (
        <View>
          <DashboardTaskCard />
          <SystemInsightCard
            insight={systemInsight}
            loading={systemInsightQuery.isLoading && !systemInsightQuery.data}
          />
          <GoalLoadCard goalLoad={goalLoadQuery.data ?? null} />
          <TrajectoryCard data={trajectoryQuery.data ?? null} />
          <CurrentEraCard />
          <SummaryGrid logs={logsQuery.data ?? []} />
          <StreakGrid logs={logsQuery.data ?? []} />
          <PersonalRecords logs={logsQuery.data ?? []} />
          <MoodEnergyChart logs={logsQuery.data ?? []} />
          <InsightsGrid logs={logsQuery.data ?? []} />
          <Heatmap logs={logsQuery.data ?? []} />
        </View>
      )}

      <ShortcutsSheet
        key={shortcutsOpen ? `open-${pinnedShortcuts.map((s) => s.id).join(',')}` : 'closed'}
        visible={shortcutsOpen}
        initialPinnedIds={pinnedShortcuts.map((s) => s.id)}
        invalidSavedIds={invalidIds}
        saving={savingShortcuts}
        errorMessage={shortcutError}
        onClose={() => setShortcutsOpen(false)}
        onSave={handleSaveShortcuts}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  greetingBlock: {
    paddingHorizontal: 2,
    paddingTop: 6,
    paddingBottom: 14,
  },
  greetingTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  greetingSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  cadenceCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  cadenceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cadenceMicro: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  cadenceTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 17,
    fontWeight: '800',
    marginTop: 3,
  },
  attentionPill: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  attentionPillText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  calmPill: {
    backgroundColor: 'rgba(107,142,123,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(107,142,123,0.35)',
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  calmPillText: {
    color: darkTheme.colors.status.success,
    fontSize: 11,
    fontWeight: '700',
  },
  cadenceMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: palette.neutral[800],
    paddingTop: 10,
  },
  cadenceMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
  },
  shortcutHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  shortcutSectionTitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  customizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(217,139,43,0.1)',
  },
  customizeBtnText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  shortcutRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 18,
    flexWrap: 'wrap',
  },
  shortcutChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
  },
  shortcutLabel: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  loadingWrap: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  loadingText: {
    color: darkTheme.colors.text.muted,
    marginTop: 12,
    fontSize: 13,
  },
});
