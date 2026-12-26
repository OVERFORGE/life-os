import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Calendar, Check, ChevronDown, ChevronRight, Flame, Trash2 } from 'lucide-react-native';
import { fetchWithAuth } from '../../../../utils/api';
import { invalidateGoals, invalidateTasksAndTimeline } from '../../../../utils/queryClient';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function formatShortDate(raw?: string | Date | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function normalizePct100(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  if (raw > 0 && raw <= 1) return Math.min(100, Math.max(0, Math.round(raw * 100)));
  return Math.min(100, Math.max(0, Math.round(raw)));
}

export default function GoalDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [expandedMs, setExpandedMs] = useState<Record<string, boolean>>({});
  const [availableSignals, setAvailableSignals] = useState<any[]>([]);

  const loadAll = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [goalRes, sigRes] = await Promise.all([
        fetchWithAuth(`/goals/${id}`),
        fetchWithAuth('/signals'),
      ]);

      if (goalRes.ok) {
        const d = await goalRes.json();
        setData(d);
        if (Array.isArray(d?.goal?.milestones)) {
          const init: Record<string, boolean> = {};
          for (const ms of d.goal.milestones) {
            init[String(ms.milestoneId || ms._id)] = !ms.completed;
          }
          setExpandedMs((prev) => (Object.keys(prev).length > 0 ? prev : init));
        }
      }
      if (sigRes.ok) {
        const sigData = await sigRes.json();
        setAvailableSignals(Array.isArray(sigData?.signals) ? sigData.signals : []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const toggleMilestone = async (msId: string) => {
    const goal = data?.goal;
    if (!goal || !Array.isArray(goal.milestones)) return;
    const nextMilestones = goal.milestones.map((m: any) => {
      const curId = String(m.milestoneId || m._id);
      if (curId !== msId) return m;
      return {
        ...m,
        completed: !m.completed,
        completedAt: !m.completed ? new Date().toISOString() : undefined,
      };
    });
    const completedCount = nextMilestones.filter((m: any) => m.completed).length;
    const deliverableProgressPercent =
      nextMilestones.length > 0 ? Math.round((completedCount / nextMilestones.length) * 100) : 0;

    setData((prev: any) => ({
      ...prev,
      goal: { ...prev.goal, milestones: nextMilestones, deliverableProgressPercent },
    }));

    const res = await fetchWithAuth(`/goals/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ milestones: nextMilestones, deliverableProgressPercent }),
    });
    if (res.ok) {
      void invalidateGoals();
    } else {
      void loadAll();
    }
  };

  const toggleTask = async (task: any) => {
    const tid = String(task._id || task.id);
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
    const res = await fetchWithAuth('/tasks/update', {
      method: 'POST',
      body: JSON.stringify({ id: tid, status: nextStatus }),
    });
    if (res.ok) {
      void invalidateTasksAndTimeline();
      void invalidateGoals();
      void loadAll();
    }
  };

  const deleteGoal = () => {
    Alert.alert('Delete goal', 'This will remove the goal from your active list.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await fetchWithAuth(`/goals/${id}`, { method: 'DELETE' });
          if (res.ok) {
            void invalidateGoals();
            router.back();
          }
        },
      },
    ]);
  };

  const getSignalLabel = (key: string) => {
    const found = availableSignals.find((s) => s.key === key);
    if (found?.label) return found.label;
    return key.replace(/^custom\./, '').replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center} edges={['top']}>
        <ActivityIndicator size="large" color="#D98B2B" />
      </SafeAreaView>
    );
  }

  if (!data?.goal) {
    return (
      <SafeAreaView style={styles.center} edges={['top']}>
        <Text style={{ color: '#E07A5F', fontSize: 15 }}>Goal not found.</Text>
        <TouchableOpacity onPress={() => router.back()} style={styles.backFallbackBtn}>
          <Text style={{ color: '#F5E6C8', fontWeight: '600' }}>Go back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const { goal, stats, pressure, tasksByMilestone = {} } = data;
  const isDeliverable = goal.nature === 'finite_deliverable';
  const loadPct = normalizePct100(pressure?.score ?? stats?.pressureScore);
  const loadColor = loadPct >= 83 ? '#E05A5A' : loadPct >= 65 ? '#D98B2B' : loadPct >= 40 ? '#E5B45B' : '#6B8E7B';
  const loadLabel = loadPct >= 83 ? 'Overloaded' : loadPct >= 65 ? 'Strained' : loadPct >= 40 ? 'Elevated' : 'Balanced';
  const milestones: any[] = Array.isArray(goal.milestones) ? goal.milestones : [];
  const signals: any[] = Array.isArray(goal.signals) ? goal.signals : [];
  const progressPct = isDeliverable
    ? milestones.length > 0
      ? Math.round((milestones.filter((m) => m.completed).length / milestones.length) * 100)
      : Math.min(100, Math.max(0, Math.round(stats?.deliverableProgressPercent ?? goal.deliverableProgressPercent ?? 0)))
    : Math.min(100, Math.max(0, Math.round(data.consistencyPercent ?? stats?.currentScore ?? 0)));

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Top Bar */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <ArrowLeft color="#F5E6C8" size={18} />
        </TouchableOpacity>
        <Text style={styles.headerEyebrow}>
          {isDeliverable ? 'ACTIVE GOAL' : 'SUPPORTING HABIT'}
        </Text>
        <TouchableOpacity onPress={deleteGoal} style={styles.iconBtn}>
          <Trash2 color="#E07A5F" size={16} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Hero Card */}
        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>{goal.title}</Text>
          {goal.description ? <Text style={styles.heroDesc}>{goal.description}</Text> : null}

          <View style={styles.metaStrip}>
            <View style={styles.metaPill}>
              <Text style={styles.metaPillLabel}>LOAD</Text>
              <Text style={[styles.metaPillValue, { color: loadColor }]}>
                {loadPct}% · {loadLabel}
              </Text>
            </View>

            {isDeliverable ? (
              <View style={styles.metaPill}>
                <Calendar size={12} color="#8E8E98" />
                <Text style={styles.metaPillValue}>
                  {goal.targetCompletionDate ? formatShortDate(goal.targetCompletionDate) : goal.horizon || 'No deadline'}
                </Text>
              </View>
            ) : (
              <View style={styles.metaPill}>
                <Flame size={12} color="#D98B2B" />
                <Text style={styles.metaPillValue}>
                  {stats?.currentStreak ?? 0}d streak · {goal.cadence || 'daily'}
                </Text>
              </View>
            )}
          </View>

          <View style={{ marginTop: 14 }}>
            <View style={styles.progressHeader}>
              <Text style={styles.progressLabel}>{isDeliverable ? 'Progress' : 'Consistency'}</Text>
              <Text style={styles.progressVal}>{progressPct}%</Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.max(3, progressPct)}%`, backgroundColor: loadColor }]} />
            </View>
          </View>
        </View>

        {/* Finite Goal: Milestones & Nested Tasks */}
        {isDeliverable ? (
          <View style={{ gap: 10 }}>
            <Text style={styles.sectionEyebrow}>MILESTONES ({milestones.filter((m) => m.completed).length}/{milestones.length})</Text>
            {milestones.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>No milestones planned yet. Ask Aven to break this goal into dated milestones and tasks.</Text>
              </View>
            ) : (
              milestones.map((ms: any) => {
                const msId = String(ms.milestoneId || ms._id);
                const msTasks: any[] = tasksByMilestone[msId] || [];
                const isOpen = Boolean(expandedMs[msId]);
                return (
                  <View key={msId} style={styles.milestoneCard}>
                    <View style={styles.msHeader}>
                      <TouchableOpacity
                        onPress={() => void toggleMilestone(msId)}
                        style={[styles.checkbox, ms.completed && styles.checkboxDone]}
                      >
                        {ms.completed ? <Check size={12} color="#111113" /> : null}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => setExpandedMs((p) => ({ ...p, [msId]: !p[msId] }))}
                      >
                        <Text style={[styles.msTitle, ms.completed && styles.msTitleDone]}>{ms.title}</Text>
                        <Text style={styles.msMeta}>
                          {ms.targetDate ? `Target ${formatShortDate(ms.targetDate)}` : 'No target date'}
                          {msTasks.length > 0 ? ` · ${msTasks.filter((t) => t.status === 'completed').length}/${msTasks.length} tasks` : ''}
                        </Text>
                      </TouchableOpacity>
                      {msTasks.length > 0 ? (
                        <TouchableOpacity onPress={() => setExpandedMs((p) => ({ ...p, [msId]: !p[msId] }))}>
                          {isOpen ? <ChevronDown size={16} color="#8E8E98" /> : <ChevronRight size={16} color="#8E8E98" />}
                        </TouchableOpacity>
                      ) : null}
                    </View>

                    {isOpen && msTasks.length > 0 ? (
                      <View style={styles.msTasksWrap}>
                        {msTasks.map((t: any) => {
                          const done = t.status === 'completed';
                          return (
                            <TouchableOpacity
                              key={String(t._id)}
                              onPress={() => void toggleTask(t)}
                              style={styles.taskRow}
                            >
                              <View style={[styles.taskDot, done && styles.taskDotDone]}>
                                {done ? <Check size={10} color="#111113" /> : null}
                              </View>
                              <Text style={[styles.taskTitle, done && styles.msTitleDone]} numberOfLines={1}>
                                {t.title}
                              </Text>
                              <Text style={styles.taskDue}>
                                {t.dueDate ? formatShortDate(t.dueDate) : ''}
                                {t.dueTime ? ` · ${t.dueTime}` : ''}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        ) : (
          /* Supporting Habit: Weighted Signals with Fair 14-Day Progress */
          <View style={{ gap: 10 }}>
            <Text style={styles.sectionEyebrow}>
              TRACKED SIGNALS ({Array.isArray(data.signalBreakdown) ? data.signalBreakdown.length : signals.length})
            </Text>
            {(Array.isArray(data.signalBreakdown) && data.signalBreakdown.length > 0 ? data.signalBreakdown : signals).length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>No signals linked yet. Ask Aven to attach 2–4 signals to track this habit.</Text>
              </View>
            ) : (
              (Array.isArray(data.signalBreakdown) && data.signalBreakdown.length > 0 ? data.signalBreakdown : signals).map((sig: any) => (
                <View key={sig.key} style={styles.signalCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.signalTitle}>{sig.label || getSignalLabel(sig.key)}</Text>
                    <Text style={styles.signalKey}>
                      {sig.targetDaysPerWeek ? `${sig.targetDaysPerWeek}d/wk` : '7d/wk'}
                      {typeof sig.hitDays14d === 'number' && typeof sig.expectedDays14d === 'number'
                        ? ` · ${sig.hitDays14d}/${sig.expectedDays14d} (${sig.adherencePercent ?? 0}%)`
                        : ''}
                    </Text>
                  </View>
                  <View style={styles.weightBadge}>
                    <Text style={styles.weightText}>{sig.weight}%</Text>
                  </View>
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111113' },
  center: { flex: 1, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center' },
  backFallbackBtn: { marginTop: 14, backgroundColor: '#17171A', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#23242A' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center' },
  headerEyebrow: { color: '#8E8E98', fontSize: 11, fontWeight: '700', letterSpacing: 1.4 },
  scroll: { paddingHorizontal: 16, paddingBottom: 60, gap: 16 },
  heroCard: { backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 18, padding: 18 },
  heroTitle: { color: '#F5E6C8', fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  heroDesc: { color: '#9A9AA4', fontSize: 13.5, marginTop: 6, lineHeight: 19 },
  metaStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  metaPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1E1E24', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  metaPillLabel: { color: '#71717A', fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  metaPillValue: { color: '#F5E6C8', fontSize: 12, fontWeight: '600', fontFamily: MONO_FONT },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progressLabel: { color: '#8E8E98', fontSize: 12, fontWeight: '500' },
  progressVal: { color: '#F5E6C8', fontSize: 12, fontWeight: '700', fontFamily: MONO_FONT },
  progressTrack: { height: 6, borderRadius: 99, backgroundColor: '#23242A', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 99 },
  sectionEyebrow: { color: '#71717A', fontSize: 10.5, fontWeight: '700', letterSpacing: 1.3 },
  emptyBox: { backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 18 },
  emptyText: { color: '#8E8E98', fontSize: 13, lineHeight: 19 },
  milestoneCard: { backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 14 },
  msHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: '#4A4B55', alignItems: 'center', justifyContent: 'center' },
  checkboxDone: { backgroundColor: '#6B8E7B', borderColor: '#6B8E7B' },
  msTitle: { color: '#F5E6C8', fontSize: 14.5, fontWeight: '600' },
  msTitleDone: { color: '#6E6E76', textDecorationLine: 'line-through' },
  msMeta: { color: '#8A8A94', fontSize: 12, marginTop: 2 },
  msTasksWrap: { marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#26272F', gap: 10 },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  taskDot: { width: 17, height: 17, borderRadius: 5, borderWidth: 1.5, borderColor: '#4A4B55', alignItems: 'center', justifyContent: 'center' },
  taskDotDone: { backgroundColor: '#D98B2B', borderColor: '#D98B2B' },
  taskTitle: { flex: 1, color: '#E5E4DE', fontSize: 13.5 },
  taskDue: { color: '#7F7F8A', fontSize: 11.5, fontFamily: MONO_FONT },
  signalCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 15, paddingHorizontal: 14, paddingVertical: 13 },
  signalTitle: { color: '#F5E6C8', fontSize: 14, fontWeight: '600' },
  signalKey: { color: '#8A8A94', fontSize: 12, marginTop: 2 },
  weightBadge: { backgroundColor: 'rgba(217,139,43,0.16)', borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5 },
  weightText: { color: '#D98B2B', fontFamily: MONO_FONT, fontSize: 12, fontWeight: '700' },
});
