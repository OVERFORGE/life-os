import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Flame,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import { useConfirm } from '../../../../components/ui/ConfirmSheet';
import { useToast } from '../../../../components/ui/Toast';
import { fetchWithAuth } from '../../../../utils/api';
import {
  QUERY_KEYS,
  invalidateGoals,
  invalidateTasksAndTimeline,
  queryClient,
} from '../../../../utils/queryClient';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

interface DraftSignal {
  key: string;
  label: string;
  weight: number;
  direction: 'higher_better' | 'lower_better';
  targetDaysPerWeek: number;
  hitDays14d: number;
}

interface DraftMilestone {
  milestoneId: string;
  title: string;
  completed?: boolean;
  completedAt?: string;
  targetDate?: string;
  targetTime?: string;
  order?: number;
}

const SIGNAL_GROUPS = [
  {
    id: 'fitness',
    label: 'Fitness',
    items: [
      { key: 'physical.gym', label: 'Gym', days: 4 },
      { key: 'physical.steps', label: 'Steps', days: 5 },
      { key: 'physical.calories', label: 'Calories', days: 7 },
      { key: 'physical.bodyFeeling', label: 'Body readiness', days: 7 },
    ],
  },
  {
    id: 'focus',
    label: 'Focus',
    items: [
      { key: 'work.deepWorkHours', label: 'Deep work', days: 5 },
      { key: 'work.coded', label: 'Coding', days: 5 },
      { key: 'work.studied', label: 'Studying', days: 5 },
      { key: 'intellect.reading', label: 'Reading', days: 5 },
    ],
  },
  {
    id: 'sleep',
    label: 'Sleep',
    items: [
      { key: 'sleep.hours', label: 'Sleep hours', days: 7 },
      { key: 'sleep.quality', label: 'Sleep quality', days: 7 },
      { key: 'health.hydration', label: 'Hydration', days: 7 },
      { key: 'health.meditation', label: 'Meditation', days: 7 },
    ],
  },
  {
    id: 'mind',
    label: 'Mind',
    items: [
      { key: 'mental.energy', label: 'Energy', days: 7 },
      { key: 'mental.focus', label: 'Focus quality', days: 7 },
      { key: 'mental.mood', label: 'Mood', days: 7 },
      { key: 'mental.stress', label: 'Stress', days: 7 },
    ],
  },
];

const CADENCE_OPTIONS: Array<{ id: 'daily' | 'weekly' | 'flexible'; label: string }> = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'flexible', label: 'Flexible' },
];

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

function normalizeWeightsLocal<T extends { weight: number }>(items: T[]): T[] {
  if (items.length === 0) return items;
  const safe = items.map((item) => Math.max(1, Number(item.weight) || 1));
  const total = safe.reduce((sum, w) => sum + w, 0);
  const raw = safe.map((w) => (w / total) * 100);
  const floored = raw.map((v) => Math.floor(v));
  const remainder = 100 - floored.reduce((sum, v) => sum + v, 0);
  const order = raw
    .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder && i < order.length; i++) {
    floored[order[i].idx] += 1;
  }
  return items.map((item, idx) => ({ ...item, weight: floored[idx] }));
}

function computeBreakdownFromDraft(draftSignals: DraftSignal[]) {
  const normalized = normalizeWeightsLocal(draftSignals);
  const signalBreakdown = normalized.map((s) => {
    const targetDaysPerWeek = Math.max(1, Math.min(7, Math.round(s.targetDaysPerWeek || 7)));
    const expectedDays14d = Math.max(1, 2 * targetDaysPerWeek);
    const adherencePercent = Math.min(100, Math.round((s.hitDays14d / expectedDays14d) * 100));
    return {
      key: s.key,
      label: s.label,
      weight: s.weight,
      direction: s.direction,
      targetDaysPerWeek,
      hitDays14d: s.hitDays14d,
      expectedDays14d,
      adherencePercent,
    };
  });
  const consistencyPercent =
    signalBreakdown.length > 0
      ? Math.round(
          signalBreakdown.reduce((acc, s) => acc + (s.weight / 100) * s.adherencePercent, 0)
        )
      : 0;
  return { signalBreakdown, consistencyPercent };
}

export default function GoalDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { confirm } = useConfirm();
  const toast = useToast();

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [expandedMs, setExpandedMs] = useState<Record<string, boolean>>({});
  const [availableSignals, setAvailableSignals] = useState<any[]>([]);
  const [addingSignal, setAddingSignal] = useState(false);
  const [activeGroup, setActiveGroup] = useState('fitness');

  // Edit mode draft state
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftCadence, setDraftCadence] = useState<'daily' | 'weekly' | 'flexible'>('daily');
  const [draftSignals, setDraftSignals] = useState<DraftSignal[]>([]);
  const [draftMilestones, setDraftMilestones] = useState<DraftMilestone[]>([]);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');

  const loadAll = useCallback(async (showSpinner = true) => {
    if (!id) return;
    if (showSpinner) setLoading(true);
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
      } else if (goalRes.status === 404) {
        setData(null);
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
      void loadAll(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const getSignalLabel = (key: string) => {
    const found = availableSignals.find((s) => s.key === key);
    if (found?.label) return found.label;
    return key
      .replace(/^custom\./, '')
      .replace(/[._]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const enterEditMode = () => {
    if (!data?.goal) return;
    const g = data.goal;
    const rawList: any[] =
      Array.isArray(data.signalBreakdown) && data.signalBreakdown.length > 0
        ? data.signalBreakdown
        : Array.isArray(g.signals)
          ? g.signals
          : [];
    setDraftTitle(String(g.title || ''));
    setDraftDescription(String(g.description || ''));
    setDraftCadence(
      g.cadence === 'weekly' || g.cadence === 'flexible' ? g.cadence : 'daily'
    );
    setDraftSignals(
      normalizeWeightsLocal(
        rawList.map((s: any) => ({
          key: String(s.key),
          label: s.label || getSignalLabel(String(s.key)),
          weight: Number(s.weight) > 0 ? Number(s.weight) : 25,
          direction: s.direction === 'lower_better' ? 'lower_better' : 'higher_better',
          targetDaysPerWeek:
            typeof s.targetDaysPerWeek === 'number' && s.targetDaysPerWeek >= 1
              ? Math.min(7, Math.round(s.targetDaysPerWeek))
              : 7,
          hitDays14d: typeof s.hitDays14d === 'number' ? s.hitDays14d : 0,
        }))
      )
    );
    setDraftMilestones(
      Array.isArray(g.milestones)
        ? g.milestones.map((m: any, idx: number) => ({
            milestoneId: String(m.milestoneId || m._id || `m_${idx}`),
            title: String(m.title || ''),
            completed: Boolean(m.completed),
            completedAt: m.completedAt,
            targetDate: m.targetDate,
            targetTime: m.targetTime,
            order: typeof m.order === 'number' ? m.order : idx,
          }))
        : []
    );
    setNewMilestoneTitle('');
    setAddingSignal(false);
    setIsEditing(true);
  };

  const cancelEditMode = () => {
    setAddingSignal(false);
    setNewMilestoneTitle('');
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    if (!data?.goal) return;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) return;

    const isDeliverable = data.goal.nature === 'finite_deliverable';
    const prevData = data;
    const trimmedDesc = draftDescription.trim();
    const prevGoalsList = queryClient.getQueryData<any[]>(QUERY_KEYS.goals());

    let payload: Record<string, any> = {
      title: trimmedTitle,
      description: trimmedDesc,
    };

    let optimisticData: any = {
      ...data,
      goal: {
        ...data.goal,
        title: trimmedTitle,
        description: trimmedDesc,
      },
    };

    if (!isDeliverable) {
      const normalizedDraft = normalizeWeightsLocal(draftSignals);
      const { signalBreakdown, consistencyPercent } = computeBreakdownFromDraft(normalizedDraft);
      const signalPayload = normalizedDraft.map((s) => ({
        key: s.key,
        weight: s.weight,
        direction: s.direction,
        targetDaysPerWeek: Math.max(1, Math.min(7, Math.round(s.targetDaysPerWeek || 7))),
      }));
      payload = { ...payload, cadence: draftCadence, signals: signalPayload };
      optimisticData = {
        ...optimisticData,
        goal: { ...optimisticData.goal, cadence: draftCadence, signals: signalPayload },
        signalBreakdown,
        consistencyPercent,
      };
    } else {
      const cleanedMilestones = draftMilestones
        .map((m, idx) => ({ ...m, title: m.title.trim(), order: idx }))
        .filter((m) => m.title.length > 0);
      const doneCount = cleanedMilestones.filter((m) => m.completed).length;
      const pct =
        cleanedMilestones.length > 0
          ? Math.round((doneCount / cleanedMilestones.length) * 100)
          : 0;
      payload = {
        ...payload,
        milestones: cleanedMilestones,
        deliverableProgressPercent: pct,
      };
      optimisticData = {
        ...optimisticData,
        goal: {
          ...optimisticData.goal,
          milestones: cleanedMilestones,
          deliverableProgressPercent: pct,
        },
      };
    }

    // Immediate optimistic update (zero wait)
    setData(optimisticData);
    if (Array.isArray(prevGoalsList)) {
      queryClient.setQueryData(
        QUERY_KEYS.goals(),
        prevGoalsList.map((g: any) =>
          String(g.id ?? g._id) === String(id)
            ? {
                ...g,
                title: trimmedTitle,
                description: trimmedDesc,
                ...(!isDeliverable
                  ? { cadence: draftCadence, signals: payload.signals }
                  : { milestones: payload.milestones }),
              }
            : g
        )
      );
    }
    setAddingSignal(false);
    setNewMilestoneTitle('');
    setIsEditing(false);

    // Background DB sync
    void fetchWithAuth(`/goals/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Save failed');
        void invalidateGoals();
        void loadAll(false);
      })
      .catch(() => {
        setData(prevData);
        if (Array.isArray(prevGoalsList)) {
          queryClient.setQueryData(QUERY_KEYS.goals(), prevGoalsList);
        }
        toast.error("Couldn't save changes", 'Your previous settings were restored.');
      });
  };

  const toggleMilestone = (msId: string) => {
    const goal = data?.goal;
    if (!goal || !Array.isArray(goal.milestones)) return;
    const prevData = data;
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

    void fetchWithAuth(`/goals/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ milestones: nextMilestones, deliverableProgressPercent }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Update failed');
        void invalidateGoals();
      })
      .catch(() => {
        setData(prevData);
        toast.error("Couldn't update milestone");
      });
  };

  const toggleTask = (msId: string, task: any) => {
    if (!data) return;
    const prevData = data;
    const tid = String(task._id || task.id);
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';

    setData((prev: any) => ({
      ...prev,
      tasksByMilestone: {
        ...(prev?.tasksByMilestone || {}),
        [msId]: ((prev?.tasksByMilestone || {})[msId] || []).map((t: any) =>
          String(t._id || t.id) === tid ? { ...t, status: nextStatus } : t
        ),
      },
    }));

    void fetchWithAuth('/tasks/update', {
      method: 'POST',
      body: JSON.stringify({ id: tid, status: nextStatus }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Update failed');
        void invalidateTasksAndTimeline();
        void invalidateGoals();
      })
      .catch(() => {
        setData(prevData);
        toast.error("Couldn't update task");
      });
  };

  const deleteGoal = async () => {
    if (!data?.goal) return;
    const isDeliverable = data.goal.nature === 'finite_deliverable';
    const ok = await confirm({
      title: isDeliverable ? 'Delete goal?' : 'Delete habit?',
      description: `Remove "${data.goal.title}" from your active list?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;

    const prevList = queryClient.getQueryData<any[]>(QUERY_KEYS.goals());
    if (Array.isArray(prevList)) {
      queryClient.setQueryData(
        QUERY_KEYS.goals(),
        prevList.filter((g: any) => String(g.id ?? g._id) !== String(id))
      );
    }
    router.back();

    void fetchWithAuth(`/goals/${id}`, { method: 'DELETE' })
      .then((res) => {
        if (!res.ok) throw new Error('Delete failed');
        void invalidateGoals();
      })
      .catch(() => {
        if (Array.isArray(prevList)) {
          queryClient.setQueryData(QUERY_KEYS.goals(), prevList);
        }
        toast.error('Delete failed', 'Restored to your active list.');
      });
  };

  const stepDraftDays = (sigKey: string, delta: number) => {
    setDraftSignals((prev) =>
      prev.map((s) =>
        s.key === sigKey
          ? {
              ...s,
              targetDaysPerWeek: Math.max(1, Math.min(7, (s.targetDaysPerWeek || 7) + delta)),
            }
          : s
      )
    );
  };

  const stepDraftWeight = (sigKey: string, delta: number) => {
    setDraftSignals((prev) =>
      normalizeWeightsLocal(
        prev.map((s) =>
          s.key === sigKey ? { ...s, weight: Math.max(5, s.weight + delta) } : s
        )
      )
    );
  };

  const removeDraftSignal = (sigKey: string) => {
    setDraftSignals((prev) => normalizeWeightsLocal(prev.filter((s) => s.key !== sigKey)));
  };

  const addDraftSignal = (item: { key: string; label: string; days?: number }) => {
    setDraftSignals((prev) => {
      if (prev.some((s) => s.key === item.key)) return prev;
      return normalizeWeightsLocal([
        ...prev,
        {
          key: item.key,
          label: item.label,
          weight: 20,
          direction: 'higher_better',
          targetDaysPerWeek: item.days ?? 7,
          hitDays14d: 0,
        },
      ]);
    });
    setAddingSignal(false);
  };

  const addDraftMilestone = () => {
    const title = newMilestoneTitle.trim();
    if (!title) return;
    setDraftMilestones((prev) => [
      ...prev,
      {
        milestoneId: `m_${Date.now()}_${prev.length}`,
        title,
        completed: false,
        order: prev.length,
      },
    ]);
    setNewMilestoneTitle('');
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
        <Text style={{ color: '#E07A5F', fontSize: 15 }}>Not found.</Text>
        <TouchableOpacity onPress={() => router.back()} style={styles.backFallbackBtn}>
          <Text style={{ color: '#F5E6C8', fontWeight: '600' }}>Go back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const { goal, stats, pressure, tasksByMilestone = {} } = data;
  const isDeliverable = goal.nature === 'finite_deliverable';
  const loadPct = normalizePct100(pressure?.score ?? stats?.pressureScore);
  const loadColor =
    loadPct >= 83 ? '#E05A5A' : loadPct >= 65 ? '#D98B2B' : loadPct >= 40 ? '#E5B45B' : '#6B8E7B';
  const loadLabel =
    loadPct >= 83
      ? 'Overloaded'
      : loadPct >= 65
        ? 'Strained'
        : loadPct >= 40
          ? 'Elevated'
          : 'Balanced';
  const milestones: any[] = Array.isArray(goal.milestones) ? goal.milestones : [];
  const signals: any[] = Array.isArray(goal.signals) ? goal.signals : [];
  const breakdownSignals: any[] =
    Array.isArray(data.signalBreakdown) && data.signalBreakdown.length > 0
      ? data.signalBreakdown
      : signals;
  const progressPct = isDeliverable
    ? milestones.length > 0
      ? Math.round((milestones.filter((m) => m.completed).length / milestones.length) * 100)
      : Math.min(
          100,
          Math.max(
            0,
            Math.round(stats?.deliverableProgressPercent ?? goal.deliverableProgressPercent ?? 0)
          )
        )
    : Math.min(100, Math.max(0, Math.round(data.consistencyPercent ?? stats?.currentScore ?? 0)));

  const groupItems = SIGNAL_GROUPS.find((g) => g.id === activeGroup)?.items || [];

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
        <View style={styles.headerActions}>
          {isEditing ? (
            <>
              <TouchableOpacity onPress={cancelEditMode} style={styles.iconBtn}>
                <X color="#C5C2BA" size={16} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveEdit}
                disabled={!draftTitle.trim()}
                style={[styles.saveHeaderBtn, !draftTitle.trim() && { opacity: 0.4 }]}
              >
                <Check color="#111113" size={14} />
                <Text style={styles.saveHeaderText}>Save</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity onPress={enterEditMode} style={styles.iconBtn}>
                <Pencil color="#D98B2B" size={15} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => void deleteGoal()} style={styles.iconBtn}>
                <Trash2 color="#E07A5F" size={16} />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Hero Card */}
        <View style={styles.heroCard}>
          {isEditing ? (
            <View style={{ gap: 10 }}>
              <TextInput
                value={draftTitle}
                onChangeText={setDraftTitle}
                placeholder={isDeliverable ? 'Goal name' : 'Habit name'}
                placeholderTextColor="#6E6E78"
                style={styles.titleInput}
              />
              <TextInput
                value={draftDescription}
                onChangeText={setDraftDescription}
                placeholder="Short description (optional)"
                placeholderTextColor="#6E6E78"
                multiline
                style={styles.descInput}
              />
              {!isDeliverable ? (
                <View style={styles.cadenceRow}>
                  {CADENCE_OPTIONS.map((opt) => (
                    <TouchableOpacity
                      key={opt.id}
                      onPress={() => setDraftCadence(opt.id)}
                      style={[
                        styles.cadenceChip,
                        draftCadence === opt.id && styles.cadenceChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.cadenceChipText,
                          draftCadence === opt.id && styles.cadenceChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>
          ) : (
            <>
              <Text style={styles.heroTitle}>{goal.title}</Text>
              {goal.description ? <Text style={styles.heroDesc}>{goal.description}</Text> : null}
            </>
          )}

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
                  {goal.targetCompletionDate
                    ? formatShortDate(goal.targetCompletionDate)
                    : goal.horizon || 'No deadline'}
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
              <Text style={styles.progressLabel}>
                {isDeliverable ? 'Progress' : 'Consistency'}
              </Text>
              <Text style={styles.progressVal}>{progressPct}%</Text>
            </View>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.max(3, progressPct)}%`, backgroundColor: loadColor },
                ]}
              />
            </View>
          </View>
        </View>

        {/* Finite Goal: Milestones & Nested Tasks */}
        {isDeliverable ? (
          <View style={{ gap: 10 }}>
            <Text style={styles.sectionEyebrow}>
              MILESTONES (
              {isEditing
                ? draftMilestones.length
                : `${milestones.filter((m) => m.completed).length}/${milestones.length}`}
              )
            </Text>

            {isEditing ? (
              <View style={{ gap: 10 }}>
                {draftMilestones.map((ms) => (
                  <View key={ms.milestoneId} style={styles.editMilestoneRow}>
                    <TextInput
                      value={ms.title}
                      onChangeText={(txt) =>
                        setDraftMilestones((prev) =>
                          prev.map((m) =>
                            m.milestoneId === ms.milestoneId ? { ...m, title: txt } : m
                          )
                        )
                      }
                      style={styles.milestoneInput}
                      placeholderTextColor="#6E6E78"
                    />
                    <TouchableOpacity
                      onPress={() =>
                        setDraftMilestones((prev) =>
                          prev.filter((m) => m.milestoneId !== ms.milestoneId)
                        )
                      }
                      style={styles.trashIconBtn}
                    >
                      <Trash2 size={15} color="#E07A5F" />
                    </TouchableOpacity>
                  </View>
                ))}
                <View style={styles.addMilestoneRow}>
                  <TextInput
                    value={newMilestoneTitle}
                    onChangeText={setNewMilestoneTitle}
                    placeholder="Add milestone..."
                    placeholderTextColor="#6E6E78"
                    style={styles.milestoneInput}
                    onSubmitEditing={addDraftMilestone}
                    returnKeyType="done"
                  />
                  <TouchableOpacity onPress={addDraftMilestone} style={styles.addMsBtn}>
                    <Plus size={16} color="#111113" />
                  </TouchableOpacity>
                </View>
              </View>
            ) : milestones.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  No milestones planned yet. Tap Edit above or ask Aven to break this goal down.
                </Text>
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
                        onPress={() => toggleMilestone(msId)}
                        style={[styles.checkbox, ms.completed && styles.checkboxDone]}
                      >
                        {ms.completed ? <Check size={12} color="#111113" /> : null}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => setExpandedMs((p) => ({ ...p, [msId]: !p[msId] }))}
                      >
                        <Text style={[styles.msTitle, ms.completed && styles.msTitleDone]}>
                          {ms.title}
                        </Text>
                        {ms.description && ms.description !== ms.title ? (
                          <Text style={{ color: '#9A9AA4', fontSize: 12.5, lineHeight: 17, marginTop: 2 }}>
                            {ms.description}
                          </Text>
                        ) : null}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                          <Text style={styles.msMeta}>
                            {ms.targetDate ? `Target ${formatShortDate(ms.targetDate)}` : 'No date'}
                            {msTasks.length > 0
                              ? ` · ${msTasks.filter((t) => t.status === 'completed').length}/${msTasks.length} tasks`
                              : ''}
                          </Text>
                          {!ms.completed ? (
                            <TouchableOpacity
                              onPress={() => {
                                const prompt = `Break down my milestone "${ms.title}" for goal "${goal.title}"${ms.targetDate ? ` (due ${formatShortDate(ms.targetDate)})` : ''} into actionable day-by-day steps matched to my free windows and variable session durations.`;
                                router.push({ pathname: '/(dashboard)/aven', params: { prompt } } as any);
                              }}
                              style={{
                                paddingHorizontal: 8,
                                paddingVertical: 2,
                                borderRadius: 6,
                                backgroundColor: 'rgba(217,139,43,0.14)',
                                borderWidth: 1,
                                borderColor: 'rgba(217,139,43,0.32)',
                              }}
                            >
                              <Text style={{ color: '#E8C589', fontSize: 10.5, fontWeight: '600' }}>
                                Plan steps
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      </TouchableOpacity>
                      {msTasks.length > 0 ? (
                        <TouchableOpacity
                          onPress={() => setExpandedMs((p) => ({ ...p, [msId]: !p[msId] }))}
                        >
                          {isOpen ? (
                            <ChevronDown size={16} color="#8E8E98" />
                          ) : (
                            <ChevronRight size={16} color="#8E8E98" />
                          )}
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
                              onPress={() => toggleTask(msId, t)}
                              style={styles.taskRow}
                            >
                              <View style={[styles.taskDot, done && styles.taskDotDone]}>
                                {done ? <Check size={10} color="#111113" /> : null}
                              </View>
                              <Text
                                style={[styles.taskTitle, done && styles.msTitleDone]}
                                numberOfLines={1}
                              >
                                {t.title}
                              </Text>
                              <Text style={styles.taskDue}>
                                {t.dueDate ? formatShortDate(t.dueDate) : ''}
                                {t.dueTime ? ` · ${t.dueTime}` : ''}
                                {t.metadata?.estimatedDuration ? ` · ~${t.metadata.estimatedDuration}m` : ''}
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
            {!isEditing &&
            Array.isArray(tasksByMilestone._unassigned) &&
            tasksByMilestone._unassigned.length > 0 ? (
              <View style={styles.milestoneCard}>
                <Text style={[styles.sectionEyebrow, { marginBottom: 10 }]}>
                  LINKED TASKS ({tasksByMilestone._unassigned.length})
                </Text>
                <View style={{ gap: 10 }}>
                  {tasksByMilestone._unassigned.map((t: any) => {
                    const done = t.status === 'completed';
                    const dur = t.metadata?.estimatedDuration;
                    return (
                      <TouchableOpacity
                        key={String(t._id)}
                        onPress={() => toggleTask('_unassigned', t)}
                        style={styles.taskRow}
                      >
                        <View style={[styles.taskDot, done && styles.taskDotDone]}>
                          {done ? <Check size={10} color="#111113" /> : null}
                        </View>
                        <Text
                          style={[styles.taskTitle, done && styles.msTitleDone]}
                          numberOfLines={1}
                        >
                          {t.title}
                        </Text>
                        <Text style={styles.taskDue}>
                          {t.dueDate ? formatShortDate(t.dueDate) : ''}
                          {t.dueTime ? ` · ${t.dueTime}` : ''}
                          {dur ? ` · ~${dur}m` : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>
        ) : (
          /* Supporting Habit: Read-only signals or Edit mode controls */
          <View style={{ gap: 10 }}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionEyebrow}>
                TRACKED SIGNALS ({isEditing ? draftSignals.length : breakdownSignals.length})
              </Text>
              {isEditing ? (
                <TouchableOpacity
                  onPress={() => setAddingSignal((v) => !v)}
                  style={styles.addSignalToggle}
                >
                  <Plus size={14} color="#D98B2B" />
                  <Text style={styles.addSignalToggleText}>Add signal</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {isEditing && addingSignal ? (
              <View style={styles.signalPickerBox}>
                <View style={styles.groupTabsRow}>
                  {SIGNAL_GROUPS.map((g) => (
                    <TouchableOpacity
                      key={g.id}
                      onPress={() => setActiveGroup(g.id)}
                      style={[
                        styles.groupTab,
                        activeGroup === g.id && styles.groupTabActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.groupTabText,
                          activeGroup === g.id && styles.groupTabTextActive,
                        ]}
                      >
                        {g.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <View style={styles.signalChipGrid}>
                  {groupItems.map((item) => {
                    const exists = draftSignals.some((s) => s.key === item.key);
                    return (
                      <TouchableOpacity
                        key={item.key}
                        disabled={exists}
                        onPress={() => addDraftSignal(item)}
                        style={[styles.catalogChip, exists && styles.catalogChipDisabled]}
                      >
                        <Text
                          style={[
                            styles.catalogChipText,
                            exists && styles.catalogChipTextDisabled,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {isEditing ? (
              draftSignals.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>No signals linked. Tap Add signal above.</Text>
                </View>
              ) : (
                draftSignals.map((sig) => (
                  <View key={sig.key} style={styles.editSignalCard}>
                    <View style={styles.editSignalTop}>
                      <Text style={styles.signalTitle}>{sig.label}</Text>
                      <TouchableOpacity
                        onPress={() => removeDraftSignal(sig.key)}
                        style={styles.trashIconBtn}
                      >
                        <Trash2 size={14} color="#E07A5F" />
                      </TouchableOpacity>
                    </View>

                    <View style={styles.editSignalControls}>
                      <View style={styles.stepper}>
                        <TouchableOpacity
                          onPress={() => stepDraftDays(sig.key, -1)}
                          style={styles.stepperBtn}
                        >
                          <Text style={styles.stepperBtnText}>−</Text>
                        </TouchableOpacity>
                        <Text style={styles.stepperVal}>{sig.targetDaysPerWeek}d/wk</Text>
                        <TouchableOpacity
                          onPress={() => stepDraftDays(sig.key, 1)}
                          style={styles.stepperBtn}
                        >
                          <Text style={styles.stepperBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.stepper}>
                        <TouchableOpacity
                          onPress={() => stepDraftWeight(sig.key, -5)}
                          style={styles.stepperBtn}
                        >
                          <Text style={styles.stepperBtnText}>−</Text>
                        </TouchableOpacity>
                        <Text style={[styles.stepperVal, { color: '#D98B2B' }]}>
                          {sig.weight}%
                        </Text>
                        <TouchableOpacity
                          onPress={() => stepDraftWeight(sig.key, 5)}
                          style={styles.stepperBtn}
                        >
                          <Text style={styles.stepperBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                ))
              )
            ) : breakdownSignals.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  No signals linked yet. Tap Edit above or ask Aven to attach signals.
                </Text>
              </View>
            ) : (
              breakdownSignals.map((sig: any) => (
                <View key={sig.key} style={styles.signalCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.signalTitle}>{sig.label || getSignalLabel(sig.key)}</Text>
                    <Text style={styles.signalKey}>
                      {sig.targetDaysPerWeek ? `${sig.targetDaysPerWeek}d/wk` : '7d/wk'}
                      {typeof sig.hitDays14d === 'number' &&
                      typeof sig.expectedDays14d === 'number'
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
  backFallbackBtn: {
    marginTop: 14,
    backgroundColor: '#17171A',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#23242A',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    backgroundColor: '#D98B2B',
  },
  saveHeaderText: { color: '#111113', fontSize: 13, fontWeight: '700' },
  headerEyebrow: { color: '#8E8E98', fontSize: 11, fontWeight: '700', letterSpacing: 1.4 },
  scroll: { paddingHorizontal: 16, paddingBottom: 60, gap: 16 },
  heroCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 18,
    padding: 18,
  },
  heroTitle: { color: '#F5E6C8', fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  heroDesc: { color: '#9A9AA4', fontSize: 13.5, marginTop: 6, lineHeight: 19 },
  titleInput: {
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#2B2C35',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F5E6C8',
    fontSize: 18,
    fontWeight: '700',
  },
  descInput: {
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#C5C2BA',
    fontSize: 13.5,
    minHeight: 44,
  },
  cadenceRow: { flexDirection: 'row', gap: 8 },
  cadenceChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  cadenceChipActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: 'rgba(217,139,43,0.5)',
  },
  cadenceChipText: { color: '#8E8E98', fontSize: 12, fontWeight: '600' },
  cadenceChipTextActive: { color: '#F5E6C8' },
  metaStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E1E24',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  metaPillLabel: { color: '#71717A', fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  metaPillValue: { color: '#F5E6C8', fontSize: 12, fontWeight: '600', fontFamily: MONO_FONT },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progressLabel: { color: '#8E8E98', fontSize: 12, fontWeight: '500' },
  progressVal: { color: '#F5E6C8', fontSize: 12, fontWeight: '700', fontFamily: MONO_FONT },
  progressTrack: { height: 6, borderRadius: 99, backgroundColor: '#23242A', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 99 },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionEyebrow: { color: '#71717A', fontSize: 10.5, fontWeight: '700', letterSpacing: 1.3 },
  addSignalToggle: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  addSignalToggleText: { color: '#D98B2B', fontSize: 12.5, fontWeight: '600' },
  signalPickerBox: {
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 15,
    padding: 12,
    gap: 10,
  },
  groupTabsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  groupTab: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  groupTabActive: { backgroundColor: '#24252D' },
  groupTabText: { color: '#80808A', fontSize: 12, fontWeight: '600' },
  groupTabTextActive: { color: '#F5E6C8' },
  signalChipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catalogChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#2B2C35',
  },
  catalogChipDisabled: { borderColor: '#1E1E24', opacity: 0.45 },
  catalogChipText: { color: '#F5E6C8', fontSize: 12.5, fontWeight: '500' },
  catalogChipTextDisabled: { color: '#6E6E78' },
  emptyBox: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 18,
  },
  emptyText: { color: '#8E8E98', fontSize: 13, lineHeight: 19 },
  milestoneCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 14,
  },
  msHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#4A4B55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { backgroundColor: '#6B8E7B', borderColor: '#6B8E7B' },
  msTitle: { color: '#F5E6C8', fontSize: 14.5, fontWeight: '600' },
  msTitleDone: { color: '#6E6E76', textDecorationLine: 'line-through' },
  msMeta: { color: '#8A8A94', fontSize: 12, marginTop: 2 },
  msTasksWrap: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#26272F',
    gap: 10,
  },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  taskDot: {
    width: 17,
    height: 17,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#4A4B55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskDotDone: { backgroundColor: '#D98B2B', borderColor: '#D98B2B' },
  taskTitle: { flex: 1, color: '#E5E4DE', fontSize: 13.5 },
  taskDue: { color: '#7F7F8A', fontSize: 11.5, fontFamily: MONO_FONT },
  editMilestoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addMilestoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  milestoneInput: {
    flex: 1,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F5E6C8',
    fontSize: 14,
  },
  addMsBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#D98B2B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trashIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(224,122,95,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  editSignalCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  editSignalTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  editSignalControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#26272F',
    borderRadius: 10,
    paddingHorizontal: 4,
    height: 36,
  },
  stepperBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  stepperBtnText: { color: '#C5C2BA', fontSize: 16, fontWeight: '600' },
  stepperVal: {
    color: '#F5E6C8',
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    minWidth: 48,
    textAlign: 'center',
  },
  signalTitle: { color: '#F5E6C8', fontSize: 14, fontWeight: '600' },
  signalKey: { color: '#8A8A94', fontSize: 12, marginTop: 2 },
  weightBadge: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  weightText: { color: '#D98B2B', fontFamily: MONO_FONT, fontSize: 12, fontWeight: '700' },
});
