import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { apiClient } from '../../utils/apiClient';
import { formatLocalDateOnly } from '../../utils/timezone';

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

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const ENERGY_PILLS = [
  { label: 'Drained', value: 2 },
  { label: 'Low', value: 4 },
  { label: 'Steady', value: 6 },
  { label: 'Strong', value: 8 },
  { label: 'Peak', value: 10 },
];

const STRESS_PILLS = [
  { label: 'Calm', value: 2 },
  { label: 'Easy', value: 4 },
  { label: 'Tense', value: 7 },
  { label: 'Heavy', value: 9 },
];

function getBucketLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'RECENT ACTIVITY';
  const itemDate = formatLocalDateOnly(d);
  const today = formatLocalDateOnly(new Date());
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = formatLocalDateOnly(y);
  if (itemDate === today) return "TODAY'S ACTIVITY";
  if (itemDate === yesterday) return 'YESTERDAY';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function ActivityInboxScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [actingId, setActingId] = useState<string | null>(null);
  const [selectedEnergy, setSelectedEnergy] = useState<number>(6);
  const [selectedStress, setSelectedStress] = useState<number>(4);
  const [savingPulse, setSavingPulse] = useState(false);
  const [showInlinePulse, setShowInlinePulse] = useState(false);

  const markReadInFlightRef = React.useRef(false);

  const userQuery = useFocusQuery<{ preferences?: { windingDownTime?: string; windDownTime?: string } }>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () =>
      apiClient
        .get<{ preferences?: { windingDownTime?: string; windDownTime?: string } }>('/user')
        .catch(() => ({})),
    staleTime: STALE_TIMES.userProfile,
  });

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
    queryKey: QUERY_KEYS.trayPending(),
    queryFn: () => apiClient.get<TrayPendingResponse>('/tray/pending'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const attentionPrompts = useMemo(() => {
    if (Array.isArray(trayQuery.data?.prompts)) {
      return trayQuery.data.prompts;
    }
    return trayQuery.data?.activePrompt ? [trayQuery.data.activePrompt] : [];
  }, [trayQuery.data]);

  const historyItems = useMemo(
    () => notificationsQuery.data?.notifications ?? [],
    [notificationsQuery.data]
  );

  const groupedHistory = useMemo(() => {
    const groups: Array<{ label: string; items: ActivityItem[] }> = [];
    const byLabel = new Map<string, ActivityItem[]>();
    for (const item of historyItems) {
      const label = getBucketLabel(item.createdAt);
      const list = byLabel.get(label);
      if (list) list.push(item);
      else {
        const arr = [item];
        byLabel.set(label, arr);
        groups.push({ label, items: arr });
      }
    }
    return groups;
  }, [historyItems]);

  const isLoading =
    (notificationsQuery.isLoading && !notificationsQuery.data) ||
    (trayQuery.isLoading && !trayQuery.data);

  const windDown =
    userQuery.data?.preferences?.windingDownTime ||
    userQuery.data?.preferences?.windDownTime ||
    '23:00';

  const handleDispatchPrompt = async (
    prompt: TrayPrompt,
    actionType: 'start_execution' | 'defer_execution' | 'cancel_execution'
  ) => {
    const entityId = prompt.occurrenceId || prompt.taskId || prompt.id;
    setActingId(prompt.id);
    const prevTray = qc.getQueryData<TrayPendingResponse>(QUERY_KEYS.trayPending());

    if (prevTray) {
      qc.setQueryData<TrayPendingResponse>(QUERY_KEYS.trayPending(), {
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
        qc.invalidateQueries({ queryKey: QUERY_KEYS.trayPending() }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.surfaceState() }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.activity() }),
        qc.invalidateQueries({ queryKey: ['timeline'] }),
      ]);
    } catch (err: any) {
      if (prevTray) {
        qc.setQueryData(QUERY_KEYS.trayPending(), prevTray);
      }
      Alert.alert('Action Failed', err?.message || 'Could not apply decision');
    } finally {
      setActingId(null);
    }
  };

  const handleSavePulse = async (prompt?: TrayPrompt) => {
    setSavingPulse(true);
    try {
      await apiClient.post('/daily-log/today', {
        mental: {
          energy: selectedEnergy,
          stress: selectedStress,
        },
      });
      setShowInlinePulse(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.trayPending() }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.surfaceState() }),
        qc.invalidateQueries({ queryKey: ['health'] }),
      ]);
    } catch (err: any) {
      Alert.alert('Pulse Error', err?.message || 'Could not save pulse');
    } finally {
      setSavingPulse(false);
    }
  };

  const showAttention = filter === 'all' || filter === 'attention';
  const showHistory = filter === 'all' || filter === 'history';

  return (
    <ScreenContainer>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Minimal Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/cockpit' as any))}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.backBtn}
          >
            <ArrowLeft size={20} color="#F7F5F0" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Activity</Text>
        </View>

        {/* Compact Rounded Filter Pills */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            onPress={() => setFilter('all')}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === 'all' }}
            style={[styles.filterPill, filter === 'all' && styles.filterPillActive]}
          >
            <Text style={[styles.filterText, filter === 'all' && styles.filterTextActive]}>
              All
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setFilter('attention')}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === 'attention' }}
            style={[styles.filterPill, filter === 'attention' && styles.filterPillActive]}
          >
            {attentionPrompts.length > 0 ? <View style={styles.pillAmberDot} /> : null}
            <Text style={[styles.filterText, filter === 'attention' && styles.filterTextActive]}>
              Attention · {attentionPrompts.length}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setFilter('history')}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === 'history' }}
            style={[styles.filterPill, filter === 'history' && styles.filterPillActive]}
          >
            <Text style={[styles.filterText, filter === 'history' && styles.filterTextActive]}>
              History
            </Text>
          </TouchableOpacity>
        </View>

        {isLoading ? (
          <View style={styles.centerWrap}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : (
          <>
            {/* Attention Section */}
            {showAttention && (
              attentionPrompts.length === 0 ? (
                <View>
                  <View style={styles.calmCard}>
                    <View style={styles.calmTopRow}>
                      <View style={styles.sageDot} />
                      <Text style={styles.calmTitle}>All clear — nothing needs your input</Text>
                    </View>
                    <Text style={styles.calmMeta}>
                      Wind-down {windDown} · Synced just now
                    </Text>
                    <TouchableOpacity
                      onPress={() => setShowInlinePulse((v) => !v)}
                      style={styles.calmLinkBtn}
                    >
                      <Text style={styles.calmLinkText}>
                        {showInlinePulse ? 'Hide quick pulse' : 'Log quick energy pulse'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {showInlinePulse ? (
                    <View style={[styles.pulseCard, { marginTop: 10 }]}>
                      <Text style={styles.pulseEyebrow}>QUICK PULSE</Text>
                      <Text style={styles.pulseTitle}>How is your energy right now?</Text>

                      <View style={styles.pulsePillsRow}>
                        {ENERGY_PILLS.map((p) => {
                          const active = selectedEnergy === p.value;
                          return (
                            <TouchableOpacity
                              key={p.label}
                              onPress={() => setSelectedEnergy(p.value)}
                              style={[styles.pulseChip, active && styles.pulseChipActive]}
                            >
                              <Text
                                style={[
                                  styles.pulseChipText,
                                  active && styles.pulseChipTextActive,
                                ]}
                              >
                                {p.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <View style={styles.stressRow}>
                        <Text style={styles.stressLabel}>STRESS</Text>
                        <View style={styles.stressPills}>
                          {STRESS_PILLS.map((p) => {
                            const active = selectedStress === p.value;
                            return (
                              <TouchableOpacity
                                key={p.label}
                                onPress={() => setSelectedStress(p.value)}
                                style={[styles.pulseChip, active && styles.pulseChipActive]}
                              >
                                <Text
                                  style={[
                                    styles.pulseChipText,
                                    active && styles.pulseChipTextActive,
                                  ]}
                                >
                                  {p.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      <View style={styles.pulseFooter}>
                        <TouchableOpacity onPress={() => setShowInlinePulse(false)}>
                          <Text style={styles.snoozeText}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={savingPulse}
                          onPress={() => void handleSavePulse()}
                        >
                          <Text style={styles.saveText}>
                            {savingPulse ? 'Saving...' : 'Save'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionLabel}>NEEDS YOUR ATTENTION</Text>
                  {attentionPrompts.map((prompt) => {
                    const isTaskPrompt = prompt.kind === 'TASK_START_PROMPT';
                    const isActing = actingId === prompt.id;

                    if (!isTaskPrompt) {
                      const eyebrow =
                        prompt.kind === 'MORNING_WAKE_CHECKIN'
                          ? 'MORNING CHECK-IN'
                          : prompt.kind === 'EOD_REFLECTION'
                            ? 'EVENING WIND-DOWN'
                            : 'ENERGY & STRESS PULSE';

                      return (
                        <View key={prompt.id} style={styles.pulseCard}>
                          <Text style={styles.pulseEyebrow}>{eyebrow}</Text>
                          <Text style={styles.pulseTitle}>How is your energy right now?</Text>

                          <View style={styles.pulsePillsRow}>
                            {ENERGY_PILLS.map((p) => {
                              const active = selectedEnergy === p.value;
                              return (
                                <TouchableOpacity
                                  key={p.label}
                                  onPress={() => setSelectedEnergy(p.value)}
                                  style={[styles.pulseChip, active && styles.pulseChipActive]}
                                >
                                  <Text
                                    style={[
                                      styles.pulseChipText,
                                      active && styles.pulseChipTextActive,
                                    ]}
                                  >
                                    {p.label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>

                          <View style={styles.stressRow}>
                            <Text style={styles.stressLabel}>STRESS</Text>
                            <View style={styles.stressPills}>
                              {STRESS_PILLS.map((p) => {
                                const active = selectedStress === p.value;
                                return (
                                  <TouchableOpacity
                                    key={p.label}
                                    onPress={() => setSelectedStress(p.value)}
                                    style={[styles.pulseChip, active && styles.pulseChipActive]}
                                  >
                                    <Text
                                      style={[
                                        styles.pulseChipText,
                                        active && styles.pulseChipTextActive,
                                      ]}
                                    >
                                      {p.label}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          </View>

                          <View style={styles.pulseFooter}>
                            <TouchableOpacity
                              disabled={isActing || savingPulse}
                              onPress={() => void handleDispatchPrompt(prompt, 'defer_execution')}
                            >
                              <Text style={styles.snoozeText}>Snooze 15m</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={savingPulse}
                              onPress={() => void handleSavePulse(prompt)}
                            >
                              <Text style={styles.saveText}>
                                {savingPulse ? 'Saving...' : 'Save'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    }

                    const heading = prompt.title || 'Scheduled Session Ready';
                    return (
                      <View key={prompt.id} style={styles.attentionCard}>
                        <Text style={styles.attentionEyebrow}>
                          EXECUTION READY{prompt.plannedDurationMinutes ? ` · ${prompt.plannedDurationMinutes}M` : ''}
                        </Text>
                        <Text style={styles.attentionTitle}>{heading}</Text>
                        <Text style={styles.attentionBody}>
                          Start this scheduled block now, defer by 15 minutes, or dismiss.
                        </Text>

                        <View style={styles.attentionActions}>
                          <TouchableOpacity
                            disabled={isActing}
                            onPress={() => void handleDispatchPrompt(prompt, 'start_execution')}
                            accessibilityRole="button"
                            accessibilityLabel={`Start ${heading}`}
                            style={styles.primaryAmberBtn}
                          >
                            <Text style={styles.primaryAmberText}>Start Now</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            disabled={isActing}
                            onPress={() => void handleDispatchPrompt(prompt, 'defer_execution')}
                            accessibilityRole="button"
                            accessibilityLabel={`Snooze ${heading} 15 minutes`}
                            style={styles.secondaryDarkBtn}
                          >
                            <Text style={styles.secondaryDarkText}>+15m</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            disabled={isActing}
                            onPress={() => void handleDispatchPrompt(prompt, 'cancel_execution')}
                            accessibilityRole="button"
                            accessibilityLabel={`Dismiss ${heading}`}
                            style={styles.ghostLinkBtn}
                          >
                            <Text style={styles.ghostLinkText}>Dismiss</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )
            )}

            {/* Grouped Recent Activity */}
            {showHistory && groupedHistory.length > 0 && (
              <View style={styles.historyWrap}>
                {groupedHistory.map((group) => (
                  <View key={group.label} style={styles.historyGroup}>
                    <Text style={styles.sectionLabel}>{group.label}</Text>
                    <View style={styles.historyCard}>
                      {group.items.map((item, idx) => {
                        const dotColor = !item.read
                          ? darkTheme.colors.brand.primary
                          : item.type === 'alert'
                            ? darkTheme.colors.brand.primary
                            : darkTheme.colors.status.success;
                        return (
                          <TouchableOpacity
                            key={item._id}
                            onPress={() => router.push('/(modals)/aven' as any)}
                            accessibilityRole="button"
                            accessibilityLabel={`${item.title}. ${item.body}`}
                            activeOpacity={0.8}
                            style={[
                              styles.historyRow,
                              idx < group.items.length - 1 && styles.historyRowDivider,
                            ]}
                          >
                            <View style={[styles.historyDot, { backgroundColor: dotColor }]} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.historyTitle} numberOfLines={2}>
                                {item.title}
                              </Text>
                              {item.body ? (
                                <Text style={styles.historyBody} numberOfLines={1}>
                                  {item.body}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={styles.historyTime}>{formatClock(item.createdAt)}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    paddingBottom: 14,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    color: '#F7F5F0',
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  filterPillActive: {
    backgroundColor: '#23242A',
    borderColor: '#32343D',
  },
  pillAmberDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  filterText: {
    color: '#85827A',
    fontSize: 12.5,
    fontWeight: '500',
  },
  filterTextActive: {
    color: '#F7F5F0',
    fontWeight: '600',
  },
  centerWrap: {
    paddingTop: 64,
    alignItems: 'center',
  },
  calmCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 16,
    marginBottom: 22,
  },
  calmTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sageDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: darkTheme.colors.status.success,
  },
  calmTitle: {
    color: '#F7F5F0',
    fontSize: 15,
    fontWeight: '600',
  },
  calmMeta: {
    color: '#85827A',
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginTop: 6,
    marginLeft: 15,
  },
  calmLinkBtn: {
    marginTop: 12,
    marginLeft: 15,
  },
  calmLinkText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  sectionBlock: {
    gap: 12,
    marginBottom: 22,
  },
  sectionLabel: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    letterSpacing: 1.4,
    marginBottom: 2,
  },
  attentionCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.38)',
    borderRadius: 16,
    padding: 16,
  },
  attentionEyebrow: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 6,
  },
  attentionTitle: {
    color: '#F7F5F0',
    fontSize: 16,
    fontWeight: '600',
  },
  attentionBody: {
    color: '#9A968E',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 5,
    marginBottom: 14,
  },
  attentionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryAmberBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 10,
  },
  primaryAmberText: {
    color: '#111113',
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryDarkBtn: {
    backgroundColor: '#1E1F24',
    borderWidth: 1,
    borderColor: '#2A2B33',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  secondaryDarkText: {
    color: '#F7F5F0',
    fontSize: 13,
    fontWeight: '600',
  },
  ghostLinkBtn: {
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  ghostLinkText: {
    color: '#C5C2BA',
    fontSize: 12.5,
    fontWeight: '500',
  },
  pulseCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 16,
  },
  pulseEyebrow: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  pulseTitle: {
    color: '#F7F5F0',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  pulsePillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  pulseChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#131316',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  pulseChipActive: {
    backgroundColor: 'rgba(217,139,43,0.14)',
    borderColor: darkTheme.colors.brand.primary,
  },
  pulseChipText: {
    color: '#C5C2BA',
    fontSize: 12,
    fontWeight: '500',
  },
  pulseChipTextActive: {
    color: darkTheme.colors.brand.lighter,
    fontWeight: '600',
  },
  stressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  stressLabel: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    letterSpacing: 1,
  },
  stressPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  pulseFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#23242A',
  },
  snoozeText: {
    color: '#85827A',
    fontSize: 12.5,
    fontWeight: '500',
  },
  saveText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  historyWrap: {
    gap: 18,
  },
  historyGroup: {
    gap: 8,
  },
  historyCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    overflow: 'hidden',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 10,
  },
  historyRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  historyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 6,
  },
  historyTitle: {
    color: '#F7F5F0',
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
  historyBody: {
    color: '#85827A',
    fontSize: 12,
    marginTop: 2,
  },
  historyTime: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
});
