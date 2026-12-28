// CACHE BUST 
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, FlatList, TouchableOpacity, ActivityIndicator,
  Modal, Alert, Animated, PanResponder, Dimensions, TextInput
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusCallback } from '../../../../utils/useFocusQuery';
import { invalidateTasksAndTimeline } from '../../../../utils/queryClient';
import {
  ArrowLeft, Plus, CheckCircle2, Circle, Clock,
  Trash2, Edit3, X, ChevronRight, AlertCircle, Calendar,
  AlarmClock, History
} from 'lucide-react-native';
import { useConfirm } from '../../../../components/ui/ConfirmSheet';
import { fetchWithAuth } from '../../../../utils/api';
import { formatLocalDateOnly, getRelativeLocalDateOnly, parseLocalDateOnly } from '../../../../utils/timezone';
import { scheduleAllTaskReminders } from '../../../../utils/notifications';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

const PRIORITY_CONFIG: Record<string, { color: string; border: string; label: string }> = {
  high:   { color: '#E05A5A', border: 'rgba(224,90,90,0.35)', label: 'High' },
  medium: { color: '#D98B2B', border: 'rgba(217,139,43,0.35)', label: 'Medium' },
  low:    { color: '#A1A1AA', border: 'rgba(161,161,170,0.25)', label: 'Low' },
};

export default function TasksScreen() {
  const { confirm } = useConfirm();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [tasksData, setTasksData] = useState<any>(null);
  const [selectedTask, setSelectedTask] = useState<any>(null);
  const [rescheduleTask, setRescheduleTask] = useState<any>(null);
  const [rescheduleDays, setRescheduleDays] = useState('1');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const slideAnim = useRef(new Animated.Value(SCREEN_HEIGHT)).current;

  const loadTasks = async (silent = false) => {
    if (!silent && !tasksData) setLoading(true);
    try {
      const res = await fetchWithAuth('/tasks/list');
      if (res.ok) setTasksData(await res.json());
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  useFocusCallback(useCallback(() => { void loadTasks(); }, []));

  const openModal = (task: any) => {
    setSelectedTask(task);
    Animated.spring(slideAnim, { toValue: 0, useNativeDriver: true, damping: 20, stiffness: 200 }).start();
  };

  const closeModal = () => {
    Animated.timing(slideAnim, { toValue: SCREEN_HEIGHT, duration: 260, useNativeDriver: true }).start(() => {
      setSelectedTask(null);
    });
  };

  const toggleComplete = async (task: any) => {
    const action = task.status === 'completed' ? 'uncomplete' : 'complete';
    const newStatus = action === 'complete' ? 'completed' : 'pending';
    const upd = (list: any[]) => list?.map(t => t._id === task._id ? { ...t, status: newStatus } : t);
    setTasksData((prev: any) => ({ today: upd(prev.today), upcoming: upd(prev.upcoming), overdue: upd(prev.overdue) }));
    if (selectedTask?._id === task._id) setSelectedTask({ ...selectedTask, status: newStatus });
    fetchWithAuth('/tasks/complete', { method: 'POST', body: JSON.stringify({ taskId: task._id, action }) })
      .then(() => {
        void invalidateTasksAndTimeline();
        scheduleAllTaskReminders().catch(() => {});
      })
      .catch(() => loadTasks(true));
  };

  const handleDelete = async (taskId: string) => {
    const ok = await confirm({
      title: 'Delete task?',
      description: 'This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    // Optimistic — remove immediately, send request in bg
    const upd = (list: any[]) => list?.filter(t => t._id !== taskId);
    setTasksData((prev: any) => ({ today: upd(prev.today), upcoming: upd(prev.upcoming), overdue: upd(prev.overdue) }));
    closeModal();
    fetchWithAuth('/tasks/delete', { method: 'POST', body: JSON.stringify({ taskId }) })
      .then(() => {
        void invalidateTasksAndTimeline();
        scheduleAllTaskReminders().catch(() => {});
      })
      .catch(() => loadTasks(true));
  };

  const handleReschedule = async () => {
    if (!rescheduleTask) return;
    const days = parseInt(rescheduleDays) || 1;
    const dateStr = getRelativeLocalDateOnly(days);
    const upd = (list: any[]) => list?.filter(t => t._id !== rescheduleTask._id);
    setTasksData((prev: any) => ({ today: upd(prev.today), upcoming: upd(prev.upcoming), overdue: upd(prev.overdue) }));
    const targetTask = rescheduleTask;
    setRescheduleTask(null);
    closeModal();
    fetchWithAuth('/tasks/update', {
      method: 'POST',
      body: JSON.stringify({ taskId: targetTask._id, dueDate: dateStr, dueTime: rescheduleTime || null })
    }).then(() => {
      void invalidateTasksAndTimeline();
      loadTasks(true);
      scheduleAllTaskReminders().catch(() => {});
    })
      .catch(e => { console.error(e); loadTasks(true); });
  };

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#111113', alignItems: 'center', justifyContent: 'center' }} edges={['top']}>
        <ActivityIndicator color="#D98B2B" size="large" />
      </SafeAreaView>
    );
  }

  const allCount = (tasksData?.today?.length || 0) + (tasksData?.overdue?.length || 0);
  const doneCount = [...(tasksData?.today || []), ...(tasksData?.overdue || [])].filter((t: any) => t.status === 'completed').length;
  const pct = allCount > 0 ? Math.round((doneCount / allCount) * 100) : 0;

  const renderTask = (task: any, isOverdue = false) => {
    const p = PRIORITY_CONFIG[task.priority] || PRIORITY_CONFIG.medium;
    const isDone = task.status === 'completed';
    return (
      <TouchableOpacity
        key={task._id}
        onPress={() => openModal(task)}
        accessibilityRole="button"
        accessibilityLabel={`Open task ${task.title}`}
        activeOpacity={0.75}
        style={{
          backgroundColor: '#17171A',
          borderRadius: 14,
          marginBottom: 8,
          borderWidth: 1,
          borderColor: isOverdue && !isDone ? 'rgba(217,139,43,0.25)' : '#23242A',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}>
          <TouchableOpacity
            onPress={() => toggleComplete(task)}
            accessibilityRole="button"
            accessibilityLabel={isDone ? `Mark ${task.title} incomplete` : `Mark ${task.title} complete`}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{ marginRight: 12 }}
          >
            {isDone
              ? <CheckCircle2 size={22} color="#D98B2B" />
              : <Circle size={22} color={isOverdue ? '#D98B2B' : 'rgba(236,231,227,0.25)'} />
            }
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={2} style={{
              color: isDone ? 'rgba(236,231,227,0.35)' : '#F5E6C8',
              fontWeight: '600', fontSize: 14,
              textDecorationLine: isDone ? 'line-through' : 'none',
            }}>
              {task.title}
            </Text>
            <View style={{ flexDirection: 'row', marginTop: 6, gap: 8, flexWrap: 'wrap' }}>
              {task.dueTime && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <Clock size={10} color="rgba(236,231,227,0.4)" />
                  <Text style={{ color: 'rgba(236,231,227,0.4)', fontSize: 11 }}>{task.dueTime}</Text>
                </View>
              )}
              {!isDone && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99, borderWidth: 1, borderColor: p.border }}>
                  <Text style={{ color: p.color, fontSize: 10, fontWeight: '700' }}>{p.label}</Text>
                </View>
              )}
              {isOverdue && !isDone && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <AlertCircle size={10} color="#D98B2B" />
                  <Text style={{ color: '#D98B2B', fontSize: 10, fontWeight: '600' }}>Overdue</Text>
                </View>
              )}
            </View>
            {task.subtasks?.length > 0 && (
              <View style={{ marginTop: 8 }}>
                <View style={{ height: 2, backgroundColor: '#23242A', borderRadius: 2 }}>
                  <View style={{
                    height: 2, borderRadius: 2,
                    width: `${(task.subtasks.filter((s: any) => s.done).length / task.subtasks.length) * 100}%`,
                    backgroundColor: '#D98B2B'
                  }} />
                </View>
                <Text style={{ color: 'rgba(236,231,227,0.4)', fontSize: 10, marginTop: 3 }}>
                  {task.subtasks.filter((s: any) => s.done).length}/{task.subtasks.length} subtasks
                </Text>
              </View>
            )}
          </View>
          <ChevronRight size={16} color="rgba(236,231,227,0.2)" style={{ marginLeft: 8 }} />
        </View>
      </TouchableOpacity>
    );
  };

  const panResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 5,
    onPanResponderMove: (_, g) => { if (g.dy > 0) slideAnim.setValue(g.dy); },
    onPanResponderRelease: (_, g) => {
      if (g.dy > 120) closeModal();
      else Animated.spring(slideAnim, { toValue: 0, useNativeDriver: true }).start();
    },
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113' }} edges={['top']}>
      {/* Header */}
      <View style={{ paddingTop: 12, paddingBottom: 16, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#23242A' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <TouchableOpacity
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center' }}
          >
            <ArrowLeft color="rgba(236,231,227,0.7)" size={17} />
          </TouchableOpacity>

          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 16 }}>Tasks</Text>
            {allCount > 0 && (
              <Text style={{ color: 'rgba(236,231,227,0.5)', fontSize: 11, marginTop: 2 }}>{doneCount}/{allCount} done today</Text>
            )}
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => router.push('/(dashboard)/tools/tasks/history' as any)}
              accessibilityRole="button"
              accessibilityLabel="Task history"
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center' }}
            >
              <History color="rgba(236,231,227,0.7)" size={17} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/(dashboard)/tools/tasks/new')}
              accessibilityRole="button"
              accessibilityLabel="New task"
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#D98B2B', alignItems: 'center', justifyContent: 'center' }}
            >
              <Plus color="#F5E6C8" size={20} />
            </TouchableOpacity>
          </View>
        </View>

        {allCount > 0 && (
          <View style={{ marginTop: 14, height: 2, backgroundColor: '#23242A', borderRadius: 2 }}>
            <View style={{ height: 2, width: `${pct}%`, backgroundColor: pct === 100 ? '#F5E6C8' : '#D98B2B', borderRadius: 2 }} />
          </View>
        )}
      </View>

      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
        removeClippedSubviews
        data={(() => {
          const rows: Array<
            | { key: string; kind: 'header'; title: string; tone: 'overdue' | 'today' | 'upcoming' }
            | { key: string; kind: 'today-empty' }
            | { key: string; kind: 'task'; task: any; isOverdue: boolean }
          > = [];
          if (tasksData?.overdue?.length > 0) {
            rows.push({ key: 'h-overdue', kind: 'header', title: 'Overdue', tone: 'overdue' });
            for (const t of tasksData.overdue) {
              rows.push({ key: `overdue-${t._id}`, kind: 'task', task: t, isOverdue: true });
            }
          }
          rows.push({ key: 'h-today', kind: 'header', title: 'Today', tone: 'today' });
          if (tasksData?.today?.length > 0) {
            for (const t of tasksData.today) {
              rows.push({ key: `today-${t._id}`, kind: 'task', task: t, isOverdue: false });
            }
          } else {
            rows.push({ key: 'today-empty', kind: 'today-empty' });
          }
          if (tasksData?.upcoming?.length > 0) {
            const grouped = tasksData.upcoming.reduce((acc: any, task: any) => {
              const date = task.dueDate || 'No Date';
              if (!acc[date]) acc[date] = [];
              acc[date].push(task);
              return acc;
            }, {});
            for (const [dateStr, tasks] of Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)) as Array<[string, any[]]>) {
              let label = dateStr;
              if (dateStr !== 'No Date') {
                const d = parseLocalDateOnly(dateStr);
                const tomorrowStr = getRelativeLocalDateOnly(1);
                label =
                  dateStr === tomorrowStr
                    ? `Tomorrow · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
                    : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
              }
              rows.push({ key: `h-up-${dateStr}`, kind: 'header', title: label, tone: 'upcoming' });
              for (const t of tasks) {
                rows.push({ key: `up-${t._id}`, kind: 'task', task: t, isOverdue: false });
              }
            }
          }
          return rows;
        })()}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            const color =
              item.tone === 'overdue'
                ? '#D98B2B'
                : item.tone === 'today'
                  ? 'rgba(236,231,227,0.6)'
                  : 'rgba(236,231,227,0.35)';
            return (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: item.tone === 'overdue' ? 0 : 16, marginBottom: 10 }}>
                {item.tone === 'overdue' ? <AlertCircle size={12} color={color} /> : <Calendar size={12} color={color} />}
                <Text style={{ color, fontWeight: '700', fontSize: 10, letterSpacing: 1.5, textTransform: 'uppercase' }}>{item.title}</Text>
              </View>
            );
          }
          if (item.kind === 'today-empty') {
            return (
              <View style={{ backgroundColor: '#17171A', borderRadius: 14, borderWidth: 1, borderColor: '#23242A', padding: 28, alignItems: 'center', marginBottom: 8 }}>
                <CheckCircle2 size={28} color="#23242A" />
                <Text style={{ color: 'rgba(236,231,227,0.4)', marginTop: 10, fontSize: 13 }}>All clear for today</Text>
              </View>
            );
          }
          return renderTask(item.task, item.isOverdue);
        }}
      />

      {/* Task Detail Modal */}
      <Modal visible={!!selectedTask} transparent animationType="none" onRequestClose={closeModal}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.65)' }}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeModal} />
          <Animated.View style={{ transform: [{ translateY: slideAnim }] }} {...panResponder.panHandlers}>
            <View style={{
              backgroundColor: '#17171A',
              borderTopLeftRadius: 24, borderTopRightRadius: 24,
              borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1,
              borderColor: '#23242A',
              paddingBottom: 40,
            }}>
              <View style={{ alignItems: 'center', paddingTop: 12, paddingBottom: 8 }}>
                <View style={{ width: 32, height: 3, backgroundColor: '#23242A', borderRadius: 99 }} />
              </View>
              {selectedTask && (() => {
                const p = PRIORITY_CONFIG[selectedTask.priority] || PRIORITY_CONFIG.medium;
                const isDone = selectedTask.status === 'completed';
                return (
                  <View style={{ paddingHorizontal: 22 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 14 }}>
                      <TouchableOpacity onPress={() => toggleComplete(selectedTask)} style={{ marginTop: 3, marginRight: 12 }}>
                        {isDone
                          ? <CheckCircle2 size={24} color="#D98B2B" />
                          : <Circle size={24} color="rgba(236,231,227,0.3)" />
                        }
                      </TouchableOpacity>
                      <Text style={{
                        flex: 1, color: isDone ? 'rgba(236,231,227,0.4)' : '#F5E6C8',
                        fontWeight: '700', fontSize: 18, lineHeight: 26,
                        textDecorationLine: isDone ? 'line-through' : 'none'
                      }}>
                        {selectedTask.title}
                      </Text>
                      <TouchableOpacity onPress={closeModal} style={{ marginLeft: 8, marginTop: 2 }}>
                        <X size={18} color="rgba(236,231,227,0.4)" />
                      </TouchableOpacity>
                    </View>

                    {selectedTask.description && (
                      <Text style={{ color: 'rgba(236,231,227,0.6)', fontSize: 13, lineHeight: 20, marginBottom: 14, backgroundColor: '#111113', padding: 12, borderRadius: 10 }}>
                        {selectedTask.description}
                      </Text>
                    )}

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
                      {selectedTask.dueDate && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#23242A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99 }}>
                          <Calendar size={12} color="rgba(236,231,227,0.6)" />
                          <Text style={{ color: 'rgba(236,231,227,0.8)', fontSize: 12 }}>
                            {selectedTask.dueDate} {selectedTask.dueTime || ''}
                          </Text>
                        </View>
                      )}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#23242A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: p.border }}>
                        <Text style={{ color: p.color, fontSize: 12, fontWeight: '600' }}>{p.label} Priority</Text>
                      </View>
                    </View>

                    {selectedTask.subtasks?.length > 0 && (
                      <View style={{ marginBottom: 18 }}>
                        <Text style={{ color: 'rgba(236,231,227,0.4)', fontWeight: '700', fontSize: 10, textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 8 }}>Subtasks</Text>
                        {selectedTask.subtasks.map((sub: any, idx: number) => (
                          <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                            {sub.done
                              ? <CheckCircle2 size={16} color="#D98B2B" />
                              : <Circle size={16} color="rgba(236,231,227,0.25)" />
                            }
                            <Text style={{ color: sub.done ? 'rgba(236,231,227,0.35)' : 'rgba(236,231,227,0.8)', fontSize: 13, textDecorationLine: sub.done ? 'line-through' : 'none' }}>
                              {sub.title}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}

                    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                      <TouchableOpacity
                        onPress={() => { const id = selectedTask._id; closeModal(); router.push(`/(dashboard)/tools/tasks/${id}` as any); }}
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#23242A', paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: '#23242A' }}
                      >
                        <Edit3 size={15} color="rgba(236,231,227,0.7)" />
                        <Text style={{ color: 'rgba(236,231,227,0.8)', fontWeight: '600', fontSize: 14 }}>Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => { setRescheduleTask(selectedTask); setRescheduleTime(selectedTask.dueTime || ''); }}
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#23242A', paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: '#23242A' }}
                      >
                        <AlarmClock size={15} color="rgba(236,231,227,0.7)" />
                        <Text style={{ color: 'rgba(236,231,227,0.8)', fontWeight: '600', fontSize: 14 }}>Delay</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleDelete(selectedTask._id)}
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: 'rgba(217,139,43,0.1)', paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(217,139,43,0.25)' }}
                    >
                      <Trash2 size={15} color="#D98B2B" />
                      <Text style={{ color: '#D98B2B', fontWeight: '600', fontSize: 14 }}>Delete Task</Text>
                    </TouchableOpacity>
                  </View>
                );
              })()}
            </View>
          </Animated.View>
        </View>
      </Modal>

      {/* Reschedule Modal */}
      <Modal visible={!!rescheduleTask} transparent animationType="fade" onRequestClose={() => setRescheduleTask(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', paddingHorizontal: 20 }}>
          <View style={{ backgroundColor: '#17171A', borderRadius: 20, padding: 22, borderWidth: 1, borderColor: '#23242A' }}>
            <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 17, marginBottom: 6 }}>Delay Task</Text>
            <Text style={{ color: 'rgba(236,231,227,0.5)', fontSize: 13, marginBottom: 18 }} numberOfLines={1}>
              &quot;{rescheduleTask?.title}&quot;
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
              {[1, 2, 3, 7].map(d => (
                <TouchableOpacity
                  key={d}
                  onPress={() => setRescheduleDays(d.toString())}
                  style={{
                    flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center',
                    backgroundColor: rescheduleDays === d.toString() ? 'rgba(217,139,43,0.15)' : '#111113',
                    borderWidth: 1,
                    borderColor: rescheduleDays === d.toString() ? 'rgba(217,139,43,0.4)' : '#23242A'
                  }}
                >
                  <Text style={{ color: rescheduleDays === d.toString() ? '#D98B2B' : 'rgba(236,231,227,0.6)', fontWeight: '700', fontSize: 14 }}>{d}d</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#111113', borderRadius: 12, paddingHorizontal: 14, marginBottom: 10, borderWidth: 1, borderColor: '#23242A' }}>
              <Text style={{ color: 'rgba(236,231,227,0.5)', flex: 1, fontSize: 13 }}>Custom days:</Text>
              <TextInput
                style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 17, textAlign: 'right', paddingVertical: 12 }}
                keyboardType="numeric"
                value={rescheduleDays}
                onChangeText={setRescheduleDays}
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#111113', borderRadius: 12, paddingHorizontal: 14, marginBottom: 18, borderWidth: 1, borderColor: '#23242A' }}>
              <Text style={{ color: 'rgba(236,231,227,0.5)', flex: 1, fontSize: 13 }}>Time (HH:MM):</Text>
              <TextInput
                style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 17, textAlign: 'right', paddingVertical: 12 }}
                placeholder="Optional"
                placeholderTextColor="rgba(236,231,227,0.3)"
                value={rescheduleTime}
                onChangeText={setRescheduleTime}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setRescheduleTask(null)}
                style={{ flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: '#111113', alignItems: 'center', borderWidth: 1, borderColor: '#23242A' }}
              >
                <Text style={{ color: 'rgba(236,231,227,0.6)', fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleReschedule}
                style={{ flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: '#D98B2B', alignItems: 'center' }}
              >
                <Text style={{ color: '#F5E6C8', fontWeight: '700' }}>Delay Task</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
