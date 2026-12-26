import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Calendar, Clock, Plus, Trash2 } from 'lucide-react-native';
import { fetchWithAuth } from '../../../../utils/api';
import { invalidateGoals, invalidateTasksAndTimeline } from '../../../../utils/queryClient';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

type CategoryKey = 'fitness' | 'focus' | 'sleep' | 'mind' | 'custom';

const SIGNAL_CATEGORIES: Array<{
  id: CategoryKey;
  label: string;
  items: Array<{ key: string; label: string }>;
}> = [
  {
    id: 'fitness',
    label: 'Fitness',
    items: [
      { key: 'physical.gym', label: 'Gym' },
      { key: 'physical.steps', label: 'Steps' },
      { key: 'physical.calories', label: 'Calories' },
      { key: 'physical.bodyFeeling', label: 'Body readiness' },
    ],
  },
  {
    id: 'focus',
    label: 'Focus',
    items: [
      { key: 'work.deepWorkHours', label: 'Deep work' },
      { key: 'work.coded', label: 'Coding' },
      { key: 'work.studied', label: 'Studying' },
      { key: 'intellect.reading', label: 'Reading' },
    ],
  },
  {
    id: 'sleep',
    label: 'Sleep',
    items: [
      { key: 'sleep.hours', label: 'Sleep hours' },
      { key: 'sleep.quality', label: 'Sleep quality' },
      { key: 'health.hydration', label: 'Hydration' },
      { key: 'health.meditation', label: 'Meditation' },
    ],
  },
  {
    id: 'mind',
    label: 'Mind',
    items: [
      { key: 'mental.energy', label: 'Energy' },
      { key: 'mental.focus', label: 'Focus quality' },
      { key: 'mental.mood', label: 'Mood' },
      { key: 'mental.stress', label: 'Stress' },
    ],
  },
  {
    id: 'custom',
    label: 'Custom',
    items: [],
  },
];

const PRIORITY_LEVELS: Array<{ id: 'low' | 'medium' | 'high'; label: string; weight: number }> = [
  { id: 'low', label: 'Low', weight: 1 },
  { id: 'medium', label: 'Med', weight: 2 },
  { id: 'high', label: 'High', weight: 4 },
];

interface DraftTask {
  id: string;
  title: string;
  dueDate: string;
  dueTime: string;
}

interface DraftMilestone {
  id: string;
  title: string;
  targetDate: string;
  targetTime: string;
  tasks: DraftTask[];
}

interface DraftSignal {
  key: string;
  label: string;
  priority: 'low' | 'medium' | 'high';
  targetDaysPerWeek: number;
  isCustom?: boolean;
}

const defaultDaysForKey = (key: string) =>
  key === 'physical.gym' ? 4 : key === 'physical.steps' || key.startsWith('work.') || key.startsWith('intellect.') ? 5 : 7;

type PickerTarget =
  | { kind: 'goal_date' }
  | { kind: 'ms_date'; msId: string }
  | { kind: 'ms_time'; msId: string }
  | { kind: 'task_date'; msId: string; taskId: string }
  | { kind: 'task_time'; msId: string; taskId: string }
  | null;

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toTimeStr(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatShortDate(raw?: string): string {
  if (!raw) return 'Date';
  const d = new Date(`${raw}T12:00:00`);
  if (!Number.isFinite(d.getTime())) return raw;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function NewGoalOrHabitScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode: 'goal' | 'habit' = params.mode === 'habit' ? 'habit' : 'goal';

  const [saving, setSaving] = useState(false);

  // Shared
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  // Goal Builder state (starts EMPTY — zero hardcoded milestones!)
  const [horizon, setHorizon] = useState<'1 Month' | '3 Months' | '6 Months' | '1 Year' | 'Custom'>('3 Months');
  const [targetDate, setTargetDate] = useState('');
  const [milestones, setMilestones] = useState<DraftMilestone[]>([]);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);

  // Habit Builder state
  const [cadence, setCadence] = useState<'daily' | 'weekly' | 'flexible'>('daily');
  const [activeCat, setActiveCat] = useState<CategoryKey>('fitness');
  const [selectedSignals, setSelectedSignals] = useState<DraftSignal[]>([]);
  const [customSignalName, setCustomSignalName] = useState('');

  const weightShares = useMemo(() => {
    const raw = selectedSignals.map(
      (s) => PRIORITY_LEVELS.find((p) => p.id === s.priority)?.weight || 2
    );
    const total = raw.reduce((a, b) => a + b, 0);
    if (total <= 0) return {};
    const out: Record<string, number> = {};
    let used = 0;
    selectedSignals.forEach((s, idx) => {
      if (idx === selectedSignals.length - 1) {
        out[s.key] = Math.max(1, 100 - used);
      } else {
        const pct = Math.max(1, Math.round((raw[idx] / total) * 100));
        used += pct;
        out[s.key] = pct;
      }
    });
    return out;
  }, [selectedSignals]);

  const applyHorizon = (h: '1 Month' | '3 Months' | '6 Months' | '1 Year' | 'Custom') => {
    setHorizon(h);
    if (h === 'Custom') return;
    const d = new Date();
    if (h === '1 Month') d.setMonth(d.getMonth() + 1);
    if (h === '3 Months') d.setMonth(d.getMonth() + 3);
    if (h === '6 Months') d.setMonth(d.getMonth() + 6);
    if (h === '1 Year') d.setFullYear(d.getFullYear() + 1);
    setTargetDate(toDateStr(d));
  };

  const addMilestone = () => {
    setMilestones((prev) => [
      ...prev,
      {
        id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: '',
        targetDate: '',
        targetTime: '',
        tasks: [],
      },
    ]);
  };

  const updateMilestone = (msId: string, patch: Partial<DraftMilestone>) => {
    setMilestones((prev) => prev.map((m) => (m.id === msId ? { ...m, ...patch } : m)));
  };

  const removeMilestone = (msId: string) => {
    setMilestones((prev) => prev.filter((m) => m.id !== msId));
  };

  const addTask = (msId: string) => {
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === msId
          ? {
              ...m,
              tasks: [
                ...m.tasks,
                {
                  id: `tk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  title: '',
                  dueDate: m.targetDate || '',
                  dueTime: '',
                },
              ],
            }
          : m
      )
    );
  };

  const updateTask = (msId: string, taskId: string, patch: Partial<DraftTask>) => {
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === msId
          ? { ...m, tasks: m.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) }
          : m
      )
    );
  };

  const removeTask = (msId: string, taskId: string) => {
    setMilestones((prev) =>
      prev.map((m) => (m.id === msId ? { ...m, tasks: m.tasks.filter((t) => t.id !== taskId) } : m))
    );
  };

  const toggleSignal = (item: { key: string; label: string }) => {
    setSelectedSignals((prev) => {
      if (prev.some((s) => s.key === item.key)) {
        return prev.filter((s) => s.key !== item.key);
      }
      return [...prev, { key: item.key, label: item.label, priority: 'medium', targetDaysPerWeek: defaultDaysForKey(item.key) }];
    });
  };

  const addCustomSignal = () => {
    const cleanLabel = customSignalName.trim();
    if (!cleanLabel) return;
    const slug = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const key = `custom.${slug || 'signal'}`;
    if (!selectedSignals.some((s) => s.key === key)) {
      setSelectedSignals((prev) => [...prev, { key, label: cleanLabel, priority: 'medium', targetDaysPerWeek: 7, isCustom: true }]);
    }
    setCustomSignalName('');
  };

  const setSignalPriority = (key: string, priority: 'low' | 'medium' | 'high') => {
    setSelectedSignals((prev) => prev.map((s) => (s.key === key ? { ...s, priority } : s)));
  };

  const handleSave = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const payload =
        mode === 'goal'
          ? {
              title: title.trim(),
              description: description.trim() || undefined,
              nature: 'finite_deliverable',
              type: 'performance',
              horizon,
              targetCompletionDate: targetDate || undefined,
              milestones: milestones
                .filter((m) => m.title.trim())
                .map((m, idx) => ({
                  title: m.title.trim(),
                  targetDate: m.targetDate || undefined,
                  targetTime: m.targetTime || undefined,
                  order: idx,
                  tasks: m.tasks
                    .filter((t) => t.title.trim())
                    .map((t) => ({
                      title: t.title.trim(),
                      dueDate: t.dueDate || m.targetDate || undefined,
                      dueTime: t.dueTime || undefined,
                    })),
                })),
              status: 'active',
            }
          : {
              title: title.trim(),
              description: description.trim() || undefined,
              nature: 'habitual_cadence',
              type: 'identity',
              cadence,
              signals: selectedSignals.map((s) => ({
                key: s.key,
                weight: weightShares[s.key] || 25,
                direction: 'higher_better',
                targetDaysPerWeek: s.targetDaysPerWeek,
              })),
              newSignals: selectedSignals
                .filter((s) => s.isCustom)
                .map((s) => ({
                  key: s.key,
                  label: s.label,
                  inputType: 'boolean',
                  categoryKey: 'habits',
                  weight: weightShares[s.key] || 25,
                })),
              status: 'active',
            };

      const res = await fetchWithAuth('/goals/create', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        Alert.alert('Could not save', json?.error || 'Please try again.');
        return;
      }
      void invalidateGoals();
      if (mode === 'goal') void invalidateTasksAndTimeline();
      const newId = json?.id || json?.goal?._id;
      if (newId) {
        router.replace(`/(dashboard)/tools/goals/${newId}` as any);
      } else {
        router.back();
      }
    } catch {
      Alert.alert('Connection error', 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handlePickerChange = (_evt: any, date?: Date) => {
    const target = pickerTarget;
    setPickerTarget(null);
    if (!target || !date) return;
    if (target.kind === 'goal_date') {
      setTargetDate(toDateStr(date));
      setHorizon('Custom');
    } else if (target.kind === 'ms_date') {
      updateMilestone(target.msId, { targetDate: toDateStr(date) });
    } else if (target.kind === 'ms_time') {
      updateMilestone(target.msId, { targetTime: toTimeStr(date) });
    } else if (target.kind === 'task_date') {
      updateTask(target.msId, target.taskId, { dueDate: toDateStr(date) });
    } else if (target.kind === 'task_time') {
      updateTask(target.msId, target.taskId, { dueTime: toTimeStr(date) });
    }
  };

  const currentCatItems = SIGNAL_CATEGORIES.find((c) => c.id === activeCat)?.items || [];

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <ArrowLeft color="#F5E6C8" size={18} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{mode === 'goal' ? 'New Goal' : 'New Habit'}</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Title */}
        <View style={styles.field}>
          <Text style={styles.label}>TITLE</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder={mode === 'goal' ? 'e.g. Launch LifeOS Beta' : 'e.g. Morning Workout'}
            placeholderTextColor="#666670"
            style={styles.input}
          />
        </View>

        {/* Description (optional) */}
        <View style={styles.field}>
          <Text style={styles.label}>DESCRIPTION (OPTIONAL)</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder={mode === 'goal' ? 'What does done look like?' : 'Short reminder of why this matters'}
            placeholderTextColor="#666670"
            multiline
            style={[styles.input, { minHeight: 68, textAlignVertical: 'top' }]}
          />
        </View>

        {mode === 'goal' ? (
          <>
            {/* Target Date */}
            <View style={styles.field}>
              <Text style={styles.label}>TARGET DATE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {(['1 Month', '3 Months', '6 Months', '1 Year'] as const).map((h) => {
                  const active = horizon === h;
                  return (
                    <TouchableOpacity
                      key={h}
                      onPress={() => applyHorizon(h)}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{h}</Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  onPress={() => setPickerTarget({ kind: 'goal_date' })}
                  style={[styles.chip, styles.dateChip, horizon === 'Custom' && styles.chipActive]}
                >
                  <Calendar size={13} color={horizon === 'Custom' ? '#D98B2B' : '#9A9AA4'} />
                  <Text style={[styles.chipText, horizon === 'Custom' && styles.chipTextActive]}>
                    {targetDate ? formatShortDate(targetDate) : 'Pick date'}
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            </View>

            {/* Milestones & Nested Tasks (Starts Empty!) */}
            <View style={styles.field}>
              <View style={styles.sectionHeader}>
                <Text style={styles.label}>MILESTONES</Text>
                <TouchableOpacity onPress={addMilestone} style={styles.inlineAddBtn}>
                  <Plus size={13} color="#D98B2B" />
                  <Text style={styles.inlineAddText}>Add milestone</Text>
                </TouchableOpacity>
              </View>

              {milestones.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyText}>No milestones yet. Tap &ldquo;Add milestone&rdquo; to break this goal down.</Text>
                </View>
              ) : (
                <View style={{ gap: 12 }}>
                  {milestones.map((ms, idx) => (
                    <View key={ms.id} style={styles.msCard}>
                      <View style={styles.msTopRow}>
                        <Text style={styles.msIndex}>{idx + 1}</Text>
                        <TextInput
                          value={ms.title}
                          onChangeText={(txt) => updateMilestone(ms.id, { title: txt })}
                          placeholder="Milestone title"
                          placeholderTextColor="#666670"
                          style={styles.msTitleInput}
                        />
                        <TouchableOpacity onPress={() => removeMilestone(ms.id)} hitSlop={8}>
                          <Trash2 size={15} color="#7A7A84" />
                        </TouchableOpacity>
                      </View>

                      <View style={styles.metaBtnRow}>
                        <TouchableOpacity
                          onPress={() => setPickerTarget({ kind: 'ms_date', msId: ms.id })}
                          style={styles.smallMetaBtn}
                        >
                          <Calendar size={12} color="#9A9AA4" />
                          <Text style={styles.smallMetaText}>
                            {ms.targetDate ? formatShortDate(ms.targetDate) : 'Set date'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => setPickerTarget({ kind: 'ms_time', msId: ms.id })}
                          style={styles.smallMetaBtn}
                        >
                          <Clock size={12} color="#9A9AA4" />
                          <Text style={styles.smallMetaText}>{ms.targetTime || 'Time'}</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Tasks inside this Milestone */}
                      <View style={styles.tasksBox}>
                        {ms.tasks.map((tk) => (
                          <View key={tk.id} style={styles.taskDraftRow}>
                            <TextInput
                              value={tk.title}
                              onChangeText={(txt) => updateTask(ms.id, tk.id, { title: txt })}
                              placeholder="Task title"
                              placeholderTextColor="#666670"
                              style={styles.taskTitleInput}
                            />
                            <TouchableOpacity
                              onPress={() => setPickerTarget({ kind: 'task_date', msId: ms.id, taskId: tk.id })}
                              style={styles.tinyBtn}
                            >
                              <Text style={styles.tinyBtnText}>
                                {tk.dueDate ? formatShortDate(tk.dueDate) : 'Date'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => setPickerTarget({ kind: 'task_time', msId: ms.id, taskId: tk.id })}
                              style={styles.tinyBtn}
                            >
                              <Text style={styles.tinyBtnText}>{tk.dueTime || 'Time'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => removeTask(ms.id, tk.id)} hitSlop={6}>
                              <Trash2 size={13} color="#6E6E78" />
                            </TouchableOpacity>
                          </View>
                        ))}
                        <TouchableOpacity onPress={() => addTask(ms.id)} style={styles.addTaskBtn}>
                          <Plus size={12} color="#9A9AA4" />
                          <Text style={styles.addTaskText}>Add task</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </>
        ) : (
          <>
            {/* Habit Cadence */}
            <View style={styles.field}>
              <Text style={styles.label}>FREQUENCY</Text>
              <View style={styles.segmented}>
                {(['daily', 'weekly', 'flexible'] as const).map((c) => {
                  const active = cadence === c;
                  return (
                    <TouchableOpacity
                      key={c}
                      onPress={() => setCadence(c)}
                      style={[styles.segBtn, active && styles.segBtnActive]}
                    >
                      <Text style={[styles.segText, active && styles.segTextActive]}>
                        {c === 'daily' ? 'Daily' : c === 'weekly' ? 'Weekly' : 'Flexible'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Categorized Signal Picker */}
            <View style={styles.field}>
              <Text style={styles.label}>TRACK WITH</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 12 }}>
                {SIGNAL_CATEGORIES.map((cat) => {
                  const active = activeCat === cat.id;
                  return (
                    <TouchableOpacity
                      key={cat.id}
                      onPress={() => setActiveCat(cat.id)}
                      style={[styles.catTab, active && styles.catTabActive]}
                    >
                      <Text style={[styles.catTabText, active && styles.catTabTextActive]}>{cat.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {activeCat === 'custom' ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    value={customSignalName}
                    onChangeText={setCustomSignalName}
                    placeholder="e.g. Guitar practice"
                    placeholderTextColor="#666670"
                    style={[styles.input, { flex: 1, paddingVertical: 11 }]}
                  />
                  <TouchableOpacity onPress={addCustomSignal} style={styles.customAddBtn}>
                    <Text style={styles.customAddText}>Add</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.chipWrap}>
                  {currentCatItems.map((item) => {
                    const selected = selectedSignals.some((s) => s.key === item.key);
                    return (
                      <TouchableOpacity
                        key={item.key}
                        onPress={() => toggleSignal(item)}
                        style={[styles.chip, selected && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextActive]}>{item.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Selected Signals & Auto-Balanced Priority */}
            {selectedSignals.length > 0 && (
              <View style={styles.field}>
                <Text style={styles.label}>PRIORITY MIX</Text>
                <View style={{ gap: 8 }}>
                  {selectedSignals.map((sig) => (
                    <View key={sig.key} style={styles.sigRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.sigLabel}>{sig.label}</Text>
                        <Text style={styles.sigPct}>{weightShares[sig.key] || 0}% weight</Text>
                      </View>
                      <TouchableOpacity
                        onPress={() =>
                          setSelectedSignals((prev) =>
                            prev.map((x) =>
                              x.key === sig.key
                                ? { ...x, targetDaysPerWeek: x.targetDaysPerWeek >= 7 ? 1 : x.targetDaysPerWeek + 1 }
                                : x
                            )
                          )
                        }
                        style={styles.prioBtn}
                      >
                        <Text style={[styles.prioText, { color: '#F5E6C8' }]}>{sig.targetDaysPerWeek}d/wk</Text>
                      </TouchableOpacity>
                      <View style={styles.prioRow}>
                        {PRIORITY_LEVELS.map((p) => {
                          const active = sig.priority === p.id;
                          return (
                            <TouchableOpacity
                              key={p.id}
                              onPress={() => setSignalPriority(sig.key, p.id)}
                              style={[styles.prioBtn, active && styles.prioBtnActive]}
                            >
                              <Text style={[styles.prioText, active && styles.prioTextActive]}>{p.label}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <TouchableOpacity onPress={() => toggleSignal(sig)} hitSlop={8}>
                        <Trash2 size={14} color="#7A7A84" />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </>
        )}

        {/* Primary CTA */}
        <TouchableOpacity
          onPress={() => void handleSave()}
          disabled={!title.trim() || saving}
          style={[styles.saveBtn, (!title.trim() || saving) && { opacity: 0.45 }]}
        >
          {saving ? (
            <ActivityIndicator color="#111113" />
          ) : (
            <Text style={styles.saveText}>{mode === 'goal' ? 'Create Goal' : 'Create Habit'}</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      {pickerTarget && (
        <DateTimePicker
          value={new Date()}
          mode={pickerTarget.kind.endsWith('_time') ? 'time' : 'date'}
          onChange={handlePickerChange}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#111113' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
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
  headerTitle: { color: '#F5E6C8', fontSize: 17, fontWeight: '700' },
  scroll: { padding: 18, paddingBottom: 80, gap: 20 },
  field: { gap: 10 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: '#7E7E88', fontSize: 10.5, fontWeight: '700', letterSpacing: 1.3 },
  input: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: '#F5E6C8',
    fontSize: 14.5,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#25262E',
  },
  dateChip: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipActive: { backgroundColor: 'rgba(217,139,43,0.14)', borderColor: 'rgba(217,139,43,0.48)' },
  chipText: { color: '#9A9AA4', fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: '#D98B2B' },
  inlineAddBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  inlineAddText: { color: '#D98B2B', fontSize: 12.5, fontWeight: '700' },
  emptyCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    padding: 16,
  },
  emptyText: { color: '#8A8A94', fontSize: 13, lineHeight: 18 },
  msCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#25262E',
    borderRadius: 15,
    padding: 13,
    gap: 10,
  },
  msTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  msIndex: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(217,139,43,0.14)',
    color: '#D98B2B',
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 11,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  msTitleInput: { flex: 1, color: '#F5E6C8', fontSize: 14.5, fontWeight: '600', padding: 0 },
  metaBtnRow: { flexDirection: 'row', gap: 8, paddingLeft: 32 },
  smallMetaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1E1F25',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  smallMetaText: { color: '#B5B4AE', fontSize: 11.5, fontFamily: MONO_FONT },
  tasksBox: {
    marginTop: 2,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#282933',
    paddingLeft: 10,
    gap: 8,
  },
  taskDraftRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  taskTitleInput: {
    flex: 1,
    backgroundColor: '#121215',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: '#E5E4DE',
    fontSize: 13,
  },
  tinyBtn: { backgroundColor: '#1E1F25', borderRadius: 7, paddingHorizontal: 7, paddingVertical: 6 },
  tinyBtnText: { color: '#9A9AA4', fontSize: 10.5, fontFamily: MONO_FONT },
  addTaskBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 2 },
  addTaskText: { color: '#9A9AA4', fontSize: 12, fontWeight: '600' },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  segBtnActive: { backgroundColor: '#24252D' },
  segText: { color: '#8A8A94', fontSize: 13, fontWeight: '600' },
  segTextActive: { color: '#F5E6C8' },
  catTab: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, backgroundColor: '#17171A' },
  catTabActive: { backgroundColor: '#262730' },
  catTabText: { color: '#80808A', fontSize: 12.5, fontWeight: '600' },
  catTabTextActive: { color: '#F5E6C8' },
  customAddBtn: {
    backgroundColor: '#D98B2B',
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  customAddText: { color: '#111113', fontSize: 13.5, fontWeight: '700' },
  sigRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sigLabel: { color: '#F5E6C8', fontSize: 13.5, fontWeight: '600' },
  sigPct: { color: '#8A8A94', fontSize: 11, fontFamily: MONO_FONT, marginTop: 1 },
  prioRow: { flexDirection: 'row', gap: 4 },
  prioBtn: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7, backgroundColor: '#202128' },
  prioBtnActive: { backgroundColor: 'rgba(217,139,43,0.2)' },
  prioText: { color: '#80808A', fontSize: 11, fontWeight: '600' },
  prioTextActive: { color: '#D98B2B' },
  saveBtn: {
    marginTop: 6,
    backgroundColor: '#D98B2B',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
  },
  saveText: { color: '#111113', fontSize: 15, fontWeight: '700' },
});
