import React from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { Lightbulb, Trophy } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { Log, average, calculateStreak } from './StatCards';

export function StreakGrid({ logs }: { logs: Log[] }) {
  const isGym = (l: Log) => !!l.physical?.gym;
  const isCode = (l: Log) => !!l.work?.coded;
  const isDiscipline = (l: Log) => !!l.habits?.noFap;

  const gymStreak = calculateStreak(logs, isGym);
  const codeStreak = calculateStreak(logs, isCode);
  const disciplineStreak = calculateStreak(logs, isDiscipline);

  return (
    <View style={styles.sectionWrap}>
      <Text style={styles.sectionTitle}>Current Streaks</Text>
      <View style={styles.streakRow}>
        <View style={[styles.streakCard, { marginRight: 8 }]}>
          <Text style={styles.streakLabel}>Gym</Text>
          <Text style={styles.streakValue}>{gymStreak}</Text>
        </View>
        <View style={[styles.streakCard, { marginRight: 8 }]}>
          <Text style={styles.streakLabel}>Deep Work</Text>
          <Text style={styles.streakValue}>{codeStreak}</Text>
        </View>
        <View style={styles.streakCard}>
          <Text style={styles.streakLabel}>Discipline</Text>
          <Text style={styles.streakValue}>{disciplineStreak}</Text>
        </View>
      </View>
    </View>
  );
}

export function PersonalRecords({ logs }: { logs: Log[] }) {
  const maxDeepWork = Math.max(...logs.map((l) => l.work?.deepWorkHours || 0), 0);
  const bestSleep = Math.max(...logs.map((l) => l.sleep?.hours || 0), 0);

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Trophy size={17} color={darkTheme.colors.brand.primary} />
        <Text style={styles.cardTitle}>Personal Records</Text>
      </View>

      <View style={styles.recordRow}>
        <Text style={styles.recordLabel}>Longest Deep Work Day</Text>
        <Text style={styles.recordValue}>{maxDeepWork.toFixed(1)} h</Text>
      </View>
      <View style={styles.recordRow}>
        <Text style={styles.recordLabel}>Best Recovery Sleep</Text>
        <Text style={styles.recordValue}>{bestSleep > 0 ? `${bestSleep.toFixed(1)} h` : '—'}</Text>
      </View>
    </View>
  );
}

export function InsightsGrid({ logs }: { logs: Log[] }) {
  const validLogs = Array.isArray(logs) ? logs : [];
  const hasBaseline = validLogs.length >= 3;
  const recentLogs = validLogs.slice(-3);

  const consecutiveLowMood =
    hasBaseline && recentLogs.every((l) => typeof l.mental?.mood === 'number' && l.mental.mood < 5);

  const consecutiveLowSleep =
    hasBaseline &&
    recentLogs.every((l) => typeof l.sleep?.hours === 'number' && l.sleep.hours < 6.5);

  const gymEnergyVals = validLogs
    .filter((l) => l.physical?.gym && typeof l.mental?.energy === 'number')
    .map((l) => l.mental!.energy as number);
  const restEnergyVals = validLogs
    .filter((l) => !l.physical?.gym && typeof l.mental?.energy === 'number')
    .map((l) => l.mental!.energy as number);

  const gymDelta =
    gymEnergyVals.length >= 2 && restEnergyVals.length >= 2
      ? average(gymEnergyVals) - average(restEnergyVals)
      : null;

  const deepWorkLogs = validLogs.filter((l) => typeof l.work?.deepWorkHours === 'number');
  const avgDeepWork = deepWorkLogs.length >= 3
    ? average(deepWorkLogs.map((l) => l.work!.deepWorkHours as number))
    : null;

  const computedInsights: Array<{ text: string; tone: 'warning' | 'positive' | 'neutral' }> = [];

  if (consecutiveLowMood) {
    computedInsights.push({
      text: 'Mood has stayed below baseline across your last 3 logged days. Consider protecting a recovery block.',
      tone: 'warning',
    });
  }

  if (consecutiveLowSleep) {
    computedInsights.push({
      text: 'Sleep duration averaged under 6.5 hours across your last 3 entries. Earlier wind-down can restore baseline energy.',
      tone: 'warning',
    });
  }

  if (gymDelta !== null && gymDelta >= 0.5) {
    computedInsights.push({
      text: `Energy averages ${gymDelta.toFixed(1)} pts higher on training days (${gymEnergyVals.length} sessions logged).`,
      tone: 'positive',
    });
  }

  if (avgDeepWork !== null && avgDeepWork > 0) {
    computedInsights.push({
      text: `Your recent deep-work baseline averages ${avgDeepWork.toFixed(1)} hours per logged day.`,
      tone: 'neutral',
    });
  }

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Lightbulb size={17} color={darkTheme.colors.brand.primary} />
        <Text style={styles.cardTitle}>Recent Insights</Text>
      </View>

      {!hasBaseline ? (
        <View style={[styles.insightItem, { borderColor: palette.neutral[600] }]}>
          <Text style={styles.mutedInsight}>
            Log at least 3 daily check-ins ({validLogs.length}/3 complete) to surface reliable mood, energy, and recovery patterns.
          </Text>
        </View>
      ) : computedInsights.length === 0 ? (
        <View style={[styles.insightItem, { borderColor: darkTheme.colors.status.success }]}>
          <Text style={styles.insightText}>
            Your recent telemetry shows balanced mood, energy, and recovery without warning drifts.
          </Text>
        </View>
      ) : (
        computedInsights.map((item, idx) => (
          <View
            key={idx}
            style={[
              styles.insightItem,
              {
                borderColor:
                  item.tone === 'warning'
                    ? darkTheme.colors.brand.primary
                    : item.tone === 'positive'
                      ? darkTheme.colors.status.success
                      : palette.neutral[500],
              },
            ]}
          >
            <Text style={styles.insightText}>{item.text}</Text>
          </View>
        ))
      )}
    </View>
  );
}

export function Heatmap({ logs }: { logs: Log[] }) {
  const recent = logs.slice(-21);

  return (
    <View style={{ marginBottom: 32 }}>
      <Text style={styles.sectionTitle}>Consistency Matrix</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ paddingLeft: 4 }}>
        <View style={styles.heatmapGrid}>
          {recent.map((l, i) => {
            const coded = Boolean(l.work?.coded);
            const gym = Boolean(l.physical?.gym);
            let color: string = palette.neutral[700];
            if (coded && gym) color = darkTheme.colors.brand.primary;
            else if (coded) color = darkTheme.colors.brand.lighter;
            else if (gym) color = darkTheme.colors.status.success;

            return (
              <View
                key={`${l.date}-${i}`}
                style={[styles.heatmapCell, { backgroundColor: color }]}
              />
            );
          })}
          {recent.length === 0 && (
            <Text style={styles.emptyHeatmap}>No daily logs recorded yet.</Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionWrap: {
    marginBottom: 20,
  },
  sectionTitle: {
    color: darkTheme.colors.text.primary,
    fontWeight: '700',
    fontSize: 16,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  streakRow: {
    flexDirection: 'row',
  },
  streakCard: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
  },
  streakLabel: {
    fontSize: 12,
    color: darkTheme.colors.text.muted,
    marginBottom: 4,
  },
  streakValue: {
    fontSize: 22,
    fontWeight: '800',
    color: darkTheme.colors.text.primary,
  },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 18,
    marginBottom: 18,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardTitle: {
    color: darkTheme.colors.text.primary,
    fontWeight: '700',
    marginLeft: 8,
    fontSize: 15,
  },
  recordRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: palette.neutral[800],
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    marginBottom: 8,
  },
  recordLabel: {
    fontSize: 13,
    color: darkTheme.colors.text.secondary,
  },
  recordValue: {
    fontWeight: '700',
    color: darkTheme.colors.text.primary,
  },
  insightItem: {
    marginBottom: 10,
    borderLeftWidth: 2,
    paddingLeft: 12,
  },
  insightText: {
    color: darkTheme.colors.text.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  mutedInsight: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  heatmapGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: 250,
    alignContent: 'flex-start',
  },
  heatmapCell: {
    width: 14,
    height: 14,
    borderRadius: 4,
    margin: 3,
  },
  emptyHeatmap: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
  },
});
