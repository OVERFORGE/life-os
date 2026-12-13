import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { useFocusQuery } from '../../utils/useFocusQuery';

export type Log = {
  date: string;
  mental?: { mood?: number; energy?: number; stress?: number; anxiety?: number; focus?: number };
  sleep?: { hours?: number; quality?: number };
  physical?: { gym?: boolean };
  work?: { coded?: boolean; deepWorkHours?: number };
  habits?: { noFap?: boolean };
};

export type SystemInsightItem =
  | string
  | {
      title?: string;
      message?: string;
      summary?: string;
      severity?: string;
      type?: string;
    };

export type SystemInsightPayload = {
  phase?: string;
  confidence?: number;
  capacity?: {
    effectiveCapacity?: number;
    score?: number;
    availableMinutes?: number;
    label?: string;
  } | null;
  demand?: {
    totalDemand?: number;
    loadRatio?: number;
    scheduledMinutes?: number;
  } | null;
  sleepRecovery?: {
    recoveryScore?: number;
    sleepDurationHours?: number;
    sleepDebtHours?: number;
    averageHours?: number;
  } | null;
  goalPressure?: {
    averagePressure?: number;
    overallPressure?: number;
    score?: number;
  } | null;
  cognitiveState?: {
    energyLevel?: number;
    stressLevel?: number;
    focusIndex?: number;
  } | null;
  insights?: SystemInsightItem[];
};

const PHASE_LABELS: Record<string, string> = {
  FocusedExecution: 'Focused Execution',
  HighMomentum: 'High Momentum',
  Stable: 'Balanced Cadence',
  Recovery: 'Recovery Window',
  Stagnant: 'Low Momentum',
  Burnout: 'Overloaded / Recovery Needed',
  InsufficientData: 'Gathering Baseline',
};

export function formatSystemPhase(phase?: string): string {
  if (!phase) return 'Gathering Baseline';
  return PHASE_LABELS[phase] || phase.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
}

function formatInsightEntry(item: SystemInsightItem): { title?: string; body: string } {
  if (typeof item === 'string') return { body: item };
  const body = item.message || item.summary || item.title || '';
  return {
    title: item.title && item.title !== body ? item.title : undefined,
    body,
  };
}

function readMetricScore(
  value: number | undefined | null,
  isUnitScale = false
): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const pct = isUnitScale && value <= 1 ? Math.round(value * 100) : Math.round(value);
  return `${pct}%`;
}

export function calculateStreak<T>(logs: T[], predicate: (log: T) => boolean): number {
  let streak = 0;
  for (let i = logs.length - 1; i >= 0; i--) {
    if (predicate(logs[i])) streak++;
    else break;
  }
  return streak;
}

export function average(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function StatCard({ title, value }: { title: string; value: string }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statTitle} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

export function SummaryGrid({ logs }: { logs: Log[] }) {
  const last7 = logs.slice(-7);
  const moodVals = last7.map((l) => l.mental?.mood).filter((v): v is number => typeof v === 'number');
  const energyVals = last7.map((l) => l.mental?.energy).filter((v): v is number => typeof v === 'number');
  const avgMood = average(moodVals);
  const avgEnergy = average(energyVals);
  const gymDays = last7.filter((l) => l.physical?.gym).length;
  const codingDays = last7.filter((l) => l.work?.coded).length;

  return (
    <View style={styles.summaryWrap}>
      <Text style={styles.sectionTitle}>7-Day Telemetry</Text>
      <View style={styles.summaryGrid}>
        <StatCard title="Avg Mood" value={moodVals.length ? avgMood.toFixed(1) : '—'} />
        <StatCard title="Avg Energy" value={energyVals.length ? avgEnergy.toFixed(1) : '—'} />
        <StatCard title="Gym Sessions" value={String(gymDays)} />
        <StatCard title="Deep Coding" value={String(codingDays)} />
      </View>
    </View>
  );
}

export function SystemInsightCard({
  insight: providedInsight,
  loading: providedLoading,
}: {
  insight?: SystemInsightPayload | null;
  loading?: boolean;
} = {}) {
  const router = useRouter();
  const shouldFetch = providedInsight === undefined;

  const query = useFocusQuery<{ ok?: boolean; insight?: SystemInsightPayload | null }>({
    queryKey: QUERY_KEYS.insights('system'),
    queryFn: () => apiClient.get<{ ok?: boolean; insight?: SystemInsightPayload | null }>('/insights/system'),
    staleTime: STALE_TIMES.insights,
    enabled: shouldFetch,
  });

  const loading = shouldFetch ? query.isLoading && !query.data : Boolean(providedLoading);
  const insight = shouldFetch ? query.data?.insight ?? null : providedInsight ?? null;

  if (loading) {
    return (
      <View style={styles.cardCenter}>
        <ActivityIndicator color={darkTheme.colors.brand.primary} size="small" />
        <Text style={styles.loadingText}>Calibrating system telemetry...</Text>
      </View>
    );
  }

  if (!insight) {
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push('/(dashboard)/tools/daily-log' as any)}
        style={styles.card}
        accessibilityRole="button"
        accessibilityLabel="Aven System Intelligence empty state"
      >
        <View style={styles.cardHeader}>
          <View style={styles.dotRow}>
            <View style={styles.amberDot} />
            <Text style={styles.headerLabel}>Aven System State</Text>
          </View>
          <Text style={styles.headerAction}>LOG SIGNAL</Text>
        </View>
        <Text style={styles.emptyBody}>
          No daily telemetry recorded yet. Log mood, energy, or sleep to calibrate your personal baseline.
        </Text>
      </TouchableOpacity>
    );
  }

  const phaseLabel = formatSystemPhase(insight.phase);
  const confidencePct =
    typeof insight.confidence === 'number' && Number.isFinite(insight.confidence)
      ? Math.round(insight.confidence <= 1 ? insight.confidence * 100 : insight.confidence)
      : null;

  const capacityScore = readMetricScore(
    insight.capacity?.effectiveCapacity ?? insight.capacity?.score,
    true
  );
  const demandRatio = readMetricScore(insight.demand?.loadRatio, true);
  const recoveryScore = readMetricScore(insight.sleepRecovery?.recoveryScore, true);
  const goalPressure = readMetricScore(
    insight.goalPressure?.overallPressure ?? insight.goalPressure?.averagePressure ?? insight.goalPressure?.score,
    true
  );
  const energyMetric = readMetricScore(insight.cognitiveState?.energyLevel, true);

  const telemetryPills = [
    confidencePct !== null ? { label: 'Confidence', value: `${confidencePct}%` } : null,
    capacityScore ? { label: 'Capacity', value: capacityScore } : null,
    recoveryScore ? { label: 'Recovery', value: recoveryScore } : null,
    goalPressure ? { label: 'Goal Load', value: goalPressure } : null,
    demandRatio ? { label: 'Demand', value: demandRatio } : null,
    energyMetric ? { label: 'Cognitive', value: energyMetric } : null,
  ].filter((item): item is { label: string; value: string } => item !== null);

  const parsedInsights = (Array.isArray(insight.insights) ? insight.insights : [])
    .map(formatInsightEntry)
    .filter((item) => item.body.trim().length > 0);

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push('/(modals)/aven' as any)}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`System state ${phaseLabel}. Tap to discuss with Aven.`}
    >
      <View style={styles.cardHeader}>
        <View style={styles.dotRow}>
          <View style={styles.amberDot} />
          <Text style={styles.headerLabel}>Aven Intelligence</Text>
        </View>
        <Text style={styles.headerAction}>ASK AVEN</Text>
      </View>

      <Text style={styles.microLabel}>Current Phase</Text>
      <Text style={styles.phaseTitle}>{phaseLabel}</Text>

      {telemetryPills.length > 0 && (
        <View style={styles.pillRow}>
          {telemetryPills.slice(0, 4).map((pill) => (
            <View key={pill.label} style={styles.telemetryPill}>
              <Text style={styles.pillLabel}>{pill.label}</Text>
              <Text style={styles.pillValue}>{pill.value}</Text>
            </View>
          ))}
        </View>
      )}

      {parsedInsights.length > 0 ? (
        <View style={styles.insightsList}>
          {parsedInsights.slice(0, 4).map((entry, idx) => (
            <View key={`${entry.body.slice(0, 24)}-${idx}`} style={styles.insightRow}>
              <View style={styles.insightAccent} />
              <View style={styles.insightCopyWrap}>
                {entry.title ? <Text style={styles.insightTitle}>{entry.title}</Text> : null}
                <Text style={styles.insightBody}>{entry.body}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.calmHint}>
          Baseline signals look steady. Continue checking in to sharpen pattern detection.
        </Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  summaryWrap: {
    marginBottom: 20,
  },
  sectionTitle: {
    color: darkTheme.colors.text.primary,
    fontWeight: '700',
    marginBottom: 10,
    fontSize: 16,
    paddingHorizontal: 4,
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  statCard: {
    backgroundColor: darkTheme.colors.background.card,
    flex: 1,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    margin: 4,
    minWidth: '45%',
  },
  statTitle: {
    fontSize: 11,
    color: darkTheme.colors.text.muted,
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '800',
    color: darkTheme.colors.text.primary,
  },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
  },
  cardCenter: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    alignItems: 'center',
    paddingVertical: 28,
  },
  loadingText: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  amberDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: darkTheme.colors.brand.primary,
    marginRight: 8,
  },
  headerLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: darkTheme.colors.text.primary,
  },
  headerAction: {
    fontSize: 10,
    color: darkTheme.colors.brand.primary,
    fontWeight: '700',
    letterSpacing: 1,
  },
  emptyBody: {
    color: darkTheme.colors.text.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  microLabel: {
    fontSize: 10,
    color: darkTheme.colors.text.muted,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 4,
  },
  phaseTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: darkTheme.colors.text.primary,
    marginBottom: 12,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  telemetryPill: {
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minWidth: '22%',
  },
  pillLabel: {
    fontSize: 10,
    color: darkTheme.colors.text.muted,
    textTransform: 'uppercase',
  },
  pillValue: {
    fontSize: 14,
    fontWeight: '700',
    color: darkTheme.colors.brand.lighter,
    marginTop: 2,
  },
  insightsList: {
    gap: 10,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  insightAccent: {
    width: 2,
    alignSelf: 'stretch',
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 2,
    marginRight: 10,
  },
  insightCopyWrap: {
    flex: 1,
  },
  insightTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: darkTheme.colors.brand.lighter,
    marginBottom: 2,
  },
  insightBody: {
    fontSize: 13,
    color: darkTheme.colors.text.secondary,
    lineHeight: 18,
  },
  calmHint: {
    fontSize: 12,
    color: darkTheme.colors.text.muted,
    lineHeight: 18,
  },
});
