import React from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowRight, Plus, Target } from 'lucide-react-native';

export interface GoalSummaryItem {
  id: string;
  _id?: string;
  title: string;
  category?: string;
  priority?: string;
  status?: string;
  nature?: string;
  progress?: number;
  pressureScore?: number;
  streakDays?: number;
  streak?: number;
  targetDays?: number;
  targetDateStr?: string;
  targetCompletionDate?: string;
  completedMilestones?: number;
  totalMilestones?: number;
  recent5Days?: Array<{ date: string; completed: boolean }>;
  signals?: Array<{ key: string; weight: number }>;
}

interface GoalsStripProps {
  goals: GoalSummaryItem[];
  goalLoad?: any;
  compact?: boolean;
  onOpenFullGoals?: () => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export function GoalsStrip({
  goals,
  goalLoad,
  compact = false,
  onOpenFullGoals,
}: GoalsStripProps) {
  const router = useRouter();
  const safeGoals = Array.isArray(goals) ? goals : [];
  const perGoal: Array<{
    goalId?: string;
    pressureScore?: number;
    status?: string;
    pressureStatus?: string;
    deliverableProgressPercent?: number;
    habitMetrics?: { completedThisWeek?: number; targetPerWeek?: number; streakDays?: number };
  }> = Array.isArray(goalLoad?.perGoal) ? goalLoad.perGoal : [];

  const normalizePct100 = (raw: number | undefined | null): number => {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
    if (raw > 0 && raw <= 1) return Math.min(100, Math.max(0, Math.round(raw * 100)));
    return Math.min(100, Math.max(0, Math.round(raw)));
  };

  const globalScore =
    typeof goalLoad?.global?.globalPressureScore === 'number'
      ? normalizePct100(goalLoad.global.globalPressureScore)
      : typeof goalLoad?.global?.score === 'number'
        ? normalizePct100(goalLoad.global.score)
        : perGoal.length > 0
          ? Math.round(
              perGoal.reduce((sum, g) => sum + normalizePct100(g?.pressureScore), 0) / perGoal.length
            )
          : null;

  const avgPressure = globalScore;

  const activeGoals = safeGoals.filter(
    (g) => g && g.status !== 'completed' && g.status !== 'archived'
  );
  const deliverableGoals = activeGoals.filter((g) => g.nature !== 'habitual_cadence');
  const supportingHabits = activeGoals.filter((g) => g.nature === 'habitual_cadence');

  const navigateGoals = () => {
    if (onOpenFullGoals) {
      onOpenFullGoals();
    } else {
      router.push('/(dashboard)/tools/goals' as any);
    }
  };

  const navigateGoalDetail = (goal: GoalSummaryItem) => {
    const targetId = goal.id || goal._id;
    if (targetId && targetId !== 'undefined' && targetId !== 'null') {
      router.push(`/(dashboard)/tools/goals/${targetId}` as any);
    } else {
      navigateGoals();
    }
  };

  if (compact) {
    if (activeGoals.length === 0) return null;
    const first = activeGoals[0];
    const second = activeGoals[1] ?? null;

    const firstId = first.id || first._id || first.title;
    const firstLoad = perGoal.find((p) => p.goalId === first.id || p.goalId === first._id);
    const firstPct = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          typeof first.progress === 'number'
            ? first.progress
            : typeof firstLoad?.deliverableProgressPercent === 'number'
              ? firstLoad.deliverableProgressPercent
              : typeof firstLoad?.pressureScore === 'number'
                ? firstLoad.pressureScore * 100
                : 0
        )
      )
    );

    const secondLoad = second
      ? perGoal.find((p) => p.goalId === second.id || p.goalId === second._id)
      : null;
    const totalDots = 5;
    const secondTarget = secondLoad?.habitMetrics?.targetPerWeek || second?.targetDays || 5;
    const secondDone =
      secondLoad?.habitMetrics?.completedThisWeek ??
      second?.streakDays ??
      Math.round(
        ((typeof second?.progress === 'number'
          ? second.progress
          : typeof secondLoad?.pressureScore === 'number'
            ? secondLoad.pressureScore * 100
            : 0) /
          100) *
          totalDots
      );
    const filledDots = Math.max(0, Math.min(totalDots, Math.round(secondDone)));

    return (
      <View style={styles.compactRow}>
        <TouchableOpacity
          key={firstId}
          onPress={navigateGoals}
          activeOpacity={0.82}
          accessibilityRole="button"
          accessibilityLabel={`Goal ${first.title}`}
          style={styles.compactCard}
        >
          <View style={styles.compactTop}>
            <Text style={styles.compactTitle} numberOfLines={1}>
              {first.title}
            </Text>
            <Text style={styles.compactAmber}>{firstPct}%</Text>
          </View>
          <View style={styles.compactTrack}>
            <View
              style={[
                styles.compactFill,
                { width: `${Math.max(6, firstPct)}%` },
              ]}
            />
          </View>
        </TouchableOpacity>

        {second ? (
          <TouchableOpacity
            onPress={navigateGoals}
            activeOpacity={0.82}
            accessibilityRole="button"
            accessibilityLabel={`Goal ${second.title}`}
            style={styles.compactCard}
          >
            <View style={styles.compactTop}>
              <Text style={styles.compactTitle} numberOfLines={1}>
                {second.title}
              </Text>
              <Text style={styles.compactSage}>
                {filledDots}/{secondTarget}d
              </Text>
            </View>
            <View style={styles.dotsRow}>
              {Array.from({ length: totalDots }).map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.dot,
                    i < filledDots ? styles.dotFilled : styles.dotEmpty,
                  ]}
                />
              ))}
            </View>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Goals</Text>
          <Text style={styles.subtitle}>
            {deliverableGoals.length} {deliverableGoals.length === 1 ? 'goal' : 'goals'}
            {' · '}
            {supportingHabits.length} {supportingHabits.length === 1 ? 'habit' : 'habits'}
            {avgPressure !== null ? ` · ${avgPressure}% load` : ''}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/tools/goals' as any)}
          accessibilityRole="button"
          accessibilityLabel="Manage all goals"
          style={styles.manageBtn}
        >
          <Plus size={13} color={darkTheme.colors.brand.primary} />
          <Text style={styles.manageBtnText}>New</Text>
        </TouchableOpacity>
      </View>

      {activeGoals.length === 0 ? (
        <View style={styles.emptyCard}>
          <Target size={22} color={darkTheme.colors.text.muted} />
          <Text style={styles.emptyTitle}>No active goals yet</Text>
          <Text style={styles.emptyDesc}>
            Define a milestone to track goal load alongside your daily schedule.
          </Text>
          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/tools/goals' as any)}
            style={styles.emptyCta}
          >
            <Text style={styles.emptyCtaText}>Create Goal</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {deliverableGoals.length > 0 ? (
            <View style={{ marginBottom: 16 }}>
              <Text style={styles.groupEyebrow}>ACTIVE GOALS ({deliverableGoals.length})</Text>
              {deliverableGoals.map((goal) => {
                const id = goal.id || goal._id || goal.title;
                const loadItem = perGoal.find((p) => p.goalId === goal.id || p.goalId === goal._id);
                const pct =
                  typeof goal.progress === 'number'
                    ? Math.round(goal.progress)
                    : typeof loadItem?.deliverableProgressPercent === 'number' &&
                        loadItem.deliverableProgressPercent > 0
                      ? Math.round(loadItem.deliverableProgressPercent)
                      : typeof goal.totalMilestones === 'number' && goal.totalMilestones > 0
                        ? Math.round(((goal.completedMilestones || 0) / goal.totalMilestones) * 100)
                        : normalizePct100(loadItem?.pressureScore);
                const rawStatus = String(loadItem?.pressureStatus || loadItem?.status || '').toUpperCase();
                const statusColor =
                  rawStatus === 'OVERLOADED' || rawStatus === 'TOXIC'
                    ? darkTheme.colors.status.error
                    : rawStatus === 'STRAINED' || rawStatus === 'CONFLICTING'
                      ? darkTheme.colors.brand.primary
                      : rawStatus === 'ELEVATED'
                        ? '#E5B45B'
                        : darkTheme.colors.status.success;
                const milestoneInfo =
                  typeof goal.totalMilestones === 'number' && goal.totalMilestones > 0
                    ? `${goal.completedMilestones || 0}/${goal.totalMilestones} milestones`
                    : goal.category || 'Goal';
                const targetInfo = goal.targetDateStr ? ` · ${goal.targetDateStr}` : '';

                return (
                  <TouchableOpacity
                    key={id}
                    activeOpacity={0.8}
                    onPress={() => navigateGoalDetail(goal)}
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
                    <View style={styles.goalMetaRow}>
                      <Text style={styles.goalMeta}>
                        {milestoneInfo}
                        {targetInfo}
                      </Text>
                      <ArrowRight size={12} color={darkTheme.colors.text.muted} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          {supportingHabits.length > 0 ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.groupEyebrow}>SUPPORTING HABITS ({supportingHabits.length})</Text>
              {supportingHabits.map((habit) => {
                const id = habit.id || habit._id || habit.title;
                const loadItem = perGoal.find((p) => p.goalId === habit.id || p.goalId === habit._id);
                const streak = habit.streak ?? habit.streakDays ?? loadItem?.habitMetrics?.streakDays ?? 0;
                const recent = Array.isArray(habit.recent5Days) ? habit.recent5Days.slice(-5) : null;
                const fallbackDone = Math.min(
                  5,
                  Math.max(0, loadItem?.habitMetrics?.completedThisWeek ?? (streak > 0 ? Math.min(5, streak) : 0))
                );
                const habitPressure = normalizePct100(loadItem?.pressureScore);
                const sigCount = Array.isArray(habit.signals) ? habit.signals.length : 0;

                return (
                  <TouchableOpacity
                    key={id}
                    activeOpacity={0.82}
                    onPress={() => navigateGoalDetail(habit)}
                    style={styles.goalCard}
                  >
                    <View style={styles.goalTop}>
                      <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.habitTitle} numberOfLines={1}>
                          {habit.title}
                        </Text>
                        <Text style={styles.habitMeta}>
                          {streak > 0 ? `${streak}d streak` : 'Ongoing habit'}
                          {sigCount > 0 ? ` · ${sigCount} ${sigCount === 1 ? 'signal' : 'signals'}` : ''}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 6 }}>
                        <Text
                          style={{
                            color: habitPressure >= 65 ? darkTheme.colors.brand.primary : darkTheme.colors.status.success,
                            fontFamily: MONO_FONT,
                            fontSize: 11,
                            fontWeight: '700',
                          }}
                        >
                          {habitPressure}% load
                        </Text>
                        <View style={styles.dotsRow}>
                          {Array.from({ length: 5 }).map((_, i) => {
                            const filled = recent ? Boolean(recent[i]?.completed) : i < fallbackDone;
                            return (
                              <View
                                key={i}
                                style={[
                                  styles.dot,
                                  filled ? styles.dotFilled : styles.dotEmpty,
                                ]}
                              />
                            );
                          })}
                        </View>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  compactRow: {
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  compactCard: {
    flex: 1,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
    justifyContent: 'space-between',
  },
  compactTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 8,
  },
  compactTitle: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 12.5,
    fontWeight: '600',
  },
  compactAmber: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  compactSage: {
    color: darkTheme.colors.status.success,
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  compactTrack: {
    height: 4,
    borderRadius: 99,
    backgroundColor: '#23242A',
    overflow: 'hidden',
  },
  compactFill: {
    height: '100%',
    borderRadius: 99,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  dotFilled: {
    backgroundColor: darkTheme.colors.status.success,
  },
  dotEmpty: {
    backgroundColor: '#2A2B33',
  },
  container: {
    paddingHorizontal: 16,
    paddingBottom: 120,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    color: darkTheme.colors.text.primary,
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(217,139,43,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
  },
  manageBtnText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 15,
    fontWeight: '600',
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
    borderRadius: 999,
  },
  emptyCtaText: {
    color: palette.neutral[950],
    fontWeight: '700',
    fontSize: 13,
  },
  goalCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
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
    fontSize: 14.5,
    fontWeight: '600',
    flex: 1,
    marginRight: 8,
  },
  goalPct: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  progressTrack: {
    height: 4,
    borderRadius: 99,
    backgroundColor: '#23242A',
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 99,
  },
  goalMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  goalMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 11.5,
  },
  groupEyebrow: {
    color: darkTheme.colors.text.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.2,
    marginBottom: 8,
    marginLeft: 2,
  },
  habitsCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    overflow: 'hidden',
  },
  habitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  habitRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  habitTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  habitMeta: {
    color: darkTheme.colors.status.success,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
});
