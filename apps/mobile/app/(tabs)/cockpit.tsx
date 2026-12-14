import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AudioLines, Sparkles } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { GlobalHeader } from '../../components/navigation/GlobalHeader';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { AvenOrb } from '../../components/aven/AvenOrb';
import { ContinuousStreamCard } from '../../components/cockpit/ContinuousStreamCard';
import { CockpitEnergyCard } from '../../components/cockpit/CockpitEnergyCard';
import { CockpitGoalLoadCard } from '../../components/cockpit/CockpitGoalLoadCard';
import { CockpitFocusCard } from '../../components/cockpit/CockpitFocusCard';
import { ShortcutsSheet } from '../../components/cockpit/ShortcutsSheet';
import { resolvePinnedShortcuts } from '../../components/cockpit/shortcutCatalog';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { formatLocalDateOnly, getDeviceTimezone } from '../../utils/timezone';
import { useFocusQuery } from '../../utils/useFocusQuery';

interface UserProfileResponse {
  name?: string;
  email?: string;
  avatar?: string | null;
  preferences?: {
    mobileShortcuts?: string[];
  };
}

const PHASE_LABELS: Record<string, string> = {
  FocusedExecution: 'Focused Execution',
  HighMomentum: 'High Momentum',
  Stable: 'Balanced',
  Recovery: 'Recovery',
  Stagnant: 'Low Momentum',
  Burnout: 'Overloaded',
  InsufficientData: 'Ready',
};

function formatCadenceState(raw?: string | null): string {
  if (!raw) return 'Ready';
  return PHASE_LABELS[raw] || String(raw).replace(/_/g, ' ');
}

function getTimeGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 21) return 'Good evening';
  if (hour >= 21 || hour < 5) return 'Good night';
  return 'Good morning';
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export default function CockpitScreen() {
  const router = useRouter();
  const qc = useQueryClient();

  const [now, setNow] = useState<Date>(() => new Date());
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [savingShortcuts, setSavingShortcuts] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const todayDate = formatLocalDateOnly(now);

  const userQuery = useFocusQuery<UserProfileResponse>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<UserProfileResponse>('/user'),
    staleTime: STALE_TIMES.userProfile,
  });

  const dashboardQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.insights('cockpit-dashboard'),
    queryFn: async () => {
      const res = await apiClient.get<{ data?: any; lifeState?: any }>('/dashboard');
      return res?.data ?? res;
    },
    staleTime: STALE_TIMES.insights,
  });

  const systemInsightQuery = useFocusQuery<{ insight?: any }>({
    queryKey: QUERY_KEYS.insights('system'),
    queryFn: () => apiClient.get<{ insight?: any }>('/insights/system'),
    staleTime: STALE_TIMES.insights,
  });

  const timelineQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.timelineDay(todayDate),
    queryFn: async () => {
      const tz = getDeviceTimezone();
      const res = await apiClient.get<{ data?: any; blocks?: any[] }>(
        `/calendar/timeline?date=${todayDate}&view=day&timezone=${encodeURIComponent(tz)}`
      );
      return res?.data ?? res;
    },
    staleTime: STALE_TIMES.timeline,
  });

  const goalLoadQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.insights('goal-load'),
    queryFn: async () => {
      const res = await apiClient.get<{ ok?: boolean; goalLoad?: any }>('/dashboard/goal-load');
      return res?.goalLoad ?? res;
    },
    staleTime: STALE_TIMES.goals,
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
    queryKey: QUERY_KEYS.trayPending(),
    queryFn: () => apiClient.get('/tray/pending'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const pendingAttentionCount = Array.isArray(trayQuery.data?.prompts)
    ? trayQuery.data.prompts.length
    : trayQuery.data?.visible || trayQuery.data?.activePrompt
      ? 1 + (trayQuery.data?.queuedCount ?? 0)
      : 0;
  const hasUnreadActivity =
    pendingAttentionCount > 0 ||
    Boolean(notificationsQuery.data?.notifications?.some((n) => !n.read));

  const firstName = String(userQuery.data?.name || '').trim().split(/\s+/)[0] || '';
  const greeting = getTimeGreeting(now);

  const rawState =
    dashboardQuery.data?.lifeState?.state ||
    systemInsightQuery.data?.insight?.phase ||
    null;
  const cadenceLabel = formatCadenceState(rawState);

  const rawConfidence =
    dashboardQuery.data?.lifeState?.confidence ??
    systemInsightQuery.data?.insight?.confidence ??
    null;
  const clarityPct =
    typeof rawConfidence === 'number' ? Math.round(rawConfidence * 100) : null;

  const todayBlocks: any[] = useMemo(
    () => (Array.isArray(timelineQuery.data?.blocks) ? timelineQuery.data.blocks : []),
    [timelineQuery.data]
  );

  const shieldedHours = useMemo(() => {
    const focusMinutes = todayBlocks
      .filter((b) => {
        if (!b || b.status === 'CANCELLED') return false;
        const kind = String(b.kind || '').toUpperCase();
        return !kind.includes('BREAK') && !kind.includes('REST');
      })
      .reduce((sum, b) => sum + (Number(b.planned?.durationMinutes) || 60), 0);
    return (focusMinutes / 60).toFixed(1);
  }, [todayBlocks]);

  const savedShortcutIds = userQuery.data?.preferences?.mobileShortcuts;
  const { resolved: pinnedShortcuts, invalidIds } = useMemo(
    () => resolvePinnedShortcuts(savedShortcutIds),
    [savedShortcutIds]
  );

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
    <ScreenContainer scrollable hasBottomDock keyboardAvoiding>
      <GlobalHeader
        flushHorizontal
        hasUnreadActivity={hasUnreadActivity}
        userName={userQuery.data?.name}
        userEmail={userQuery.data?.email}
        userAvatar={userQuery.data?.avatar}
      />

      {/* Greeting & Borderless System Cadence (Matches Desktop Electron) */}
      <View style={styles.greetingBlock}>
        <Text style={styles.greetingTitle}>
          {greeting}
          {firstName ? (
            <>
              {', '}
              <Text style={styles.greetingName}>{firstName}.</Text>
            </>
          ) : (
            '.'
          )}
        </Text>

        <View style={styles.cadenceRow}>
          <View style={styles.cadenceCol}>
            <Text style={styles.cadenceMetaLabel}>CADENCE STATE</Text>
            <View style={styles.cadenceValueRow}>
              <Text style={styles.cadenceValue}>{cadenceLabel}</Text>
              {clarityPct !== null ? (
                <Text style={styles.cadenceAccent}>{clarityPct}% clarity</Text>
              ) : null}
            </View>
          </View>

          <View style={styles.cadenceDivider} />

          <View style={styles.cadenceCol}>
            <Text style={styles.cadenceMetaLabel}>SHIELDED TIME</Text>
            <View style={styles.cadenceValueRow}>
              <Text style={styles.cadenceValue}>{shieldedHours}h</Text>
              <Text style={styles.cadenceMuted}>uninterrupted</Text>
            </View>
          </View>
        </View>
      </View>

      {/* Continuous Stream (Sliding Schedule Window + Live Needle) */}
      <ContinuousStreamCard
        blocks={todayBlocks}
        loading={timelineQuery.isLoading && !timelineQuery.data}
        now={now}
        onPress={() => router.push('/(tabs)/day' as any)}
      />

      {/* Central Living Aven Orb */}
      <View
        style={styles.orbSection}
        accessible={false}
        accessibilityLabel="Open Aven"
        accessibilityHint="Touch and drag to interact with Aven, tap to chat, hold to speak"
      >
        <AvenOrb
          state="IDLE"
          size={196}
          variant="hero"
          interactive
          onTap={() => router.push('/(modals)/aven' as any)}
          onLongPress={() => router.push('/(modals)/aven-voice' as any)}
        />
      </View>

      {/* Quick Ask Aven Trigger Pill (Opens Aven Chat Immediately) */}
      <View style={styles.askBar}>
        <TouchableOpacity
          onPress={() =>
            router.push({
              pathname: '/(modals)/aven',
              params: { autoFocus: '1' },
            } as any)
          }
          accessibilityRole="button"
          accessibilityLabel="Ask Aven anything"
          activeOpacity={0.82}
          style={styles.askTrigger}
        >
          <Sparkles size={14} color={darkTheme.colors.brand.primary} />
          <Text style={styles.askPlaceholder} numberOfLines={1}>
            Ask Aven anything...
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/(modals)/aven-voice' as any)}
          accessibilityRole="button"
          accessibilityLabel="Start Aven voice"
          activeOpacity={0.8}
          style={styles.askActionBtn}
        >
          <AudioLines size={16} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
      </View>

      {/* Horizontal Scrollable Shortcuts */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.shortcutsStrip}
        style={styles.shortcutsScroll}
      >
        {pinnedShortcuts.map((item) => (
          <TouchableOpacity
            key={item.id}
            onPress={() => router.push(item.route as any)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            activeOpacity={0.8}
            style={styles.shortcutChip}
          >
            <Text style={styles.shortcutChipText}>{item.shortLabel}</Text>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          onPress={() => {
            setShortcutError(null);
            setShortcutsOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Customize Cockpit shortcuts"
          activeOpacity={0.8}
          style={styles.editChip}
        >
          <Text style={styles.editChipText}>+ Edit</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Energy & Daily Rhythm */}
      <CockpitEnergyCard />

      {/* Goal Load (between Energy & Daily Rhythm and Today's Focus) */}
      <CockpitGoalLoadCard
        goalLoad={goalLoadQuery.data ?? null}
        onPress={() => router.push('/(dashboard)/tools/goals' as any)}
      />

      {/* Today's Focus */}
      <CockpitFocusCard />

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
    paddingTop: 4,
    paddingBottom: 16,
  },
  greetingTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 30,
    fontWeight: '600',
    letterSpacing: -0.7,
  },
  greetingName: {
    color: darkTheme.colors.brand.lighter,
    fontWeight: '400',
    fontStyle: 'italic',
  },
  cadenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  cadenceCol: {
    justifyContent: 'center',
  },
  cadenceMetaLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontFamily: MONO_FONT,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  cadenceValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 3,
  },
  cadenceValue: {
    color: darkTheme.colors.text.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  cadenceAccent: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  cadenceMuted: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  cadenceDivider: {
    width: 1,
    height: 26,
    backgroundColor: '#23242A',
    marginHorizontal: 18,
  },
  orbSection: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  askBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    paddingLeft: 16,
    paddingRight: 6,
    height: 48,
    marginBottom: 14,
  },
  askTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: '100%',
  },
  askPlaceholder: {
    color: '#66635B',
    fontSize: 13.5,
  },
  askActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: palette.neutral[700],
    borderWidth: 1,
    borderColor: '#2A2B33',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutsScroll: {
    marginBottom: 16,
  },
  shortcutsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 4,
  },
  shortcutChip: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  shortcutChipText: {
    color: darkTheme.colors.text.primary,
    fontSize: 13,
    fontWeight: '500',
  },
  editChip: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: palette.neutral[500],
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  editChipText: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    fontWeight: '500',
  },
});
