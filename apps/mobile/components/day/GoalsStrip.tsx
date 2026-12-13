import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowRight, Target } from 'lucide-react-native';

export interface GoalSummaryItem {
  id: string;
  _id?: string;
  title: string;
  category?: string;
  priority?: string;
  status?: string;
  progress?: number;
  pressureScore?: number;
}

interface GoalsStripProps {
  goals: GoalSummaryItem[];
  goalLoad?: any;
  compact?: boolean;
  onOpenFullGoals?: () => void;
}

export function GoalsStrip({
  goals,
  goalLoad,
  compact = false,
  onOpenFullGoals,
}: GoalsStripProps) {
  const router = useRouter();
  const perGoal: Array<{ goalId?: string; pressureScore?: number; status?: string }> =
    goalLoad?.perGoal || [];

  const avgPressure =
    perGoal.length > 0
      ? Math.round(
          (perGoal.reduce((sum, g) => sum + (g.pressureScore || 0), 0) / perGoal.length) * 100
        )
      : null;

  const activeGoals = goals.filter((g) => g.status !== 'completed' && g.status !== 'archived');

  const navigateGoals = () => {
    if (onOpenFullGoals) {
      onOpenFullGoals();
    } else {
      router.push('/(dashboard)/tools/goals' as any);
    }
  };

  if (compact) {
    return (
      <TouchableOpacity
        onPress={navigateGoals}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="View active goals and goal pressure"
        style={styles.compactStrip}
      >
        <View style={styles.compactLeft}>
          <View style={styles.iconPill}>
            <Target size={13} color={darkTheme.colors.brand.primary} />
          </View>
          <Text style={styles.compactTitle}>
            {activeGoals.length} active {activeGoals.length === 1 ? 'goal' : 'goals'}
          </Text>
          {avgPressure !== null && (
            <Text style={styles.compactMeta}>· {avgPressure}% pressure</Text>
          )}
        </View>
        <ArrowRight size={14} color={darkTheme.colors.text.muted} />
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Active Goals</Text>
          <Text style={styles.subtitle}>
            {activeGoals.length} in focus
            {avgPressure !== null ? ` • ${avgPressure}% average goal load` : ''}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/tools/goals' as any)}
          accessibilityRole="button"
          accessibilityLabel="Manage all goals"
          style={styles.manageBtn}
        >
          <Text style={styles.manageBtnText}>Manage</Text>
          <ArrowRight size={13} color={darkTheme.colors.brand.primary} />
        </TouchableOpacity>
      </View>

      {activeGoals.length === 0 ? (
        <View style={styles.emptyCard}>
          <Target size={24} color={darkTheme.colors.text.muted} />
          <Text style={styles.emptyTitle}>No active goals yet</Text>
          <Text style={styles.emptyDesc}>
            Define a milestone to track goal load alongside your daily tasks and schedule.
          </Text>
          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/tools/goals' as any)}
            style={styles.emptyCta}
          >
            <Text style={styles.emptyCtaText}>Create Goal</Text>
          </TouchableOpacity>
        </View>
      ) : (
        activeGoals.map((goal) => {
          const id = goal.id || goal._id || goal.title;
          const loadItem = perGoal.find((p) => p.goalId === goal.id || p.goalId === goal._id);
          const pct =
            typeof goal.progress === 'number'
              ? Math.round(goal.progress)
              : typeof loadItem?.pressureScore === 'number'
                ? Math.round(loadItem.pressureScore * 100)
                : 0;
          const statusColor =
            loadItem?.status === 'toxic'
              ? darkTheme.colors.status.error
              : loadItem?.status === 'conflicting' || loadItem?.status === 'strained'
                ? darkTheme.colors.brand.primary
                : darkTheme.colors.status.success;

          return (
            <TouchableOpacity
              key={id}
              activeOpacity={0.8}
              onPress={() => router.push('/(dashboard)/tools/goals' as any)}
              style={styles.goalCard}
            >
              <View style={styles.goalTop}>
                <Text style={styles.goalTitle} numberOfLines={1}>
                  {goal.title}
                </Text>
                <Text style={[styles.goalPct, { color: statusColor }]}>{pct}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.min(100, Math.max(4, pct))}%`, backgroundColor: statusColor },
                  ]}
                />
              </View>
              <Text style={styles.goalMeta}>
                {goal.category || 'Personal'} • {loadItem?.status || goal.priority || 'aligned'}
              </Text>
            </TouchableOpacity>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  compactStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  compactLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconPill: {
    width: 24,
    height: 24,
    borderRadius: 8,
    backgroundColor: 'rgba(217,139,43,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  compactMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
  },
  container: {
    paddingHorizontal: 16,
    paddingBottom: 90,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '800',
  },
  subtitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: 'rgba(217,139,43,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
  },
  manageBtnText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },
  emptyDesc: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  emptyCta: {
    marginTop: 14,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
  },
  emptyCtaText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 13,
  },
  goalCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  goalTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  goalTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  goalPct: {
    fontSize: 12,
    fontWeight: '800',
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: palette.neutral[800],
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  goalMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    textTransform: 'capitalize',
  },
});
