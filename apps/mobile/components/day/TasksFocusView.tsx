import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { Check, Pause, Play, Plus, Repeat, Timer } from 'lucide-react-native';

export type TaskFilterTab = 'all' | 'todo' | 'recurring' | 'backlog';

export interface ActiveExecutionProjection {
  taskId?: string;
  occurrenceId?: string;
  title?: string;
  status?: string;
  startedAtMs?: number;
  pausedAtMs?: number;
  elapsedMinutes?: number;
  plannedDurationMinutes?: number;
}

interface TasksFocusViewProps {
  tasksData: {
    today?: any[];
    overdue?: any[];
    upcoming?: any[];
    backlog?: any[];
  } | null;
  activeExecution?: ActiveExecutionProjection | null;
  loading?: boolean;
  isMutating?: boolean;
  onToggleTask: (task: any) => void;
  onOpenCreateTask?: () => void;
  onExecutionAction: (
    actionType: 'pause_execution' | 'resume_execution' | 'complete_task' | 'defer_execution'
  ) => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export function TasksFocusView({
  tasksData,
  activeExecution,
  loading = false,
  isMutating = false,
  onToggleTask,
  onOpenCreateTask,
  onExecutionAction,
}: TasksFocusViewProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<TaskFilterTab>('all');

  const allTasks = useMemo(() => {
    const overdue = tasksData?.overdue || [];
    const today = tasksData?.today || [];
    const upcoming = tasksData?.upcoming || [];
    const backlog = tasksData?.backlog || [];
    const seen = new Set<string>();
    const combined: Array<any & { _bucket: string }> = [];

    for (const [bucket, list] of [
      ['overdue', overdue],
      ['today', today],
      ['upcoming', upcoming],
      ['backlog', backlog],
    ] as const) {
      for (const item of list) {
        const id = String(item._id || item.id || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        combined.push({ ...item, _bucket: bucket });
      }
    }
    return combined;
  }, [tasksData]);

  const filteredTasks = useMemo(() => {
    return allTasks.filter((t) => {
      if (filter === 'all') return true;
      if (filter === 'recurring') return Boolean(t.recurring && t.recurring.type !== 'none');
      if (filter === 'backlog') return t._bucket === 'backlog' || t._bucket === 'upcoming';
      return t.status !== 'completed' && (t._bucket === 'today' || t._bucket === 'overdue');
    });
  }, [allTasks, filter]);

  const isFocusVisible =
    activeExecution &&
    (activeExecution.status === 'ACTIVE' || activeExecution.status === 'PAUSED');
  const isPaused = activeExecution?.status === 'PAUSED';

  const plannedMin = activeExecution?.plannedDurationMinutes ?? 30;
  const elapsedMin = activeExecution?.elapsedMinutes ?? 0;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {isFocusVisible && (
        <View style={styles.focusCard}>
          <View style={styles.focusTopRow}>
            <View style={styles.focusBadgeRow}>
              <View
                style={[
                  styles.pulseDot,
                  {
                    backgroundColor: isPaused ? '#85827A' : darkTheme.colors.brand.primary,
                  },
                ]}
              />
              <Text style={styles.focusBadgeText}>
                {isPaused ? 'PAUSED SESSION' : 'IN FOCUS'}
              </Text>
            </View>
            <Text style={styles.focusTimer}>
              {elapsedMin}m / {plannedMin}m
            </Text>
          </View>

          <Text style={styles.focusTitle} numberOfLines={2}>
            {activeExecution?.title || 'Focused Session'}
          </Text>

          <View style={styles.focusActionsRow}>
            <TouchableOpacity
              onPress={() => onExecutionAction('complete_task')}
              disabled={isMutating}
              accessibilityRole="button"
              accessibilityLabel="Complete active focus session"
              style={styles.focusDoneBtn}
            >
              <Check size={14} color={palette.neutral[950]} />
              <Text style={styles.focusDoneText}>Done</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() =>
                onExecutionAction(isPaused ? 'resume_execution' : 'pause_execution')
              }
              disabled={isMutating}
              accessibilityRole="button"
              accessibilityLabel={isPaused ? 'Resume focus session' : 'Pause focus session'}
              style={styles.focusSecondaryBtn}
            >
              {isPaused ? (
                <Play size={14} color="#F7F5F0" />
              ) : (
                <Pause size={14} color="#F7F5F0" />
              )}
              <Text style={styles.focusSecondaryText}>
                {isPaused ? 'Resume' : 'Pause'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => onExecutionAction('defer_execution')}
              disabled={isMutating}
              accessibilityRole="button"
              accessibilityLabel="Extend focus block by 15 minutes"
              style={styles.focusSecondaryBtn}
            >
              <Timer size={14} color={darkTheme.colors.brand.primary} />
              <Text style={[styles.focusSecondaryText, { color: darkTheme.colors.brand.primary }]}>
                +15m
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Subtle Filter Chips + Task CTA */}
      <View style={styles.filterHeaderRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {([
            { id: 'all', label: 'All' },
            { id: 'todo', label: 'To Do' },
            { id: 'recurring', label: 'Recurring' },
            { id: 'backlog', label: 'Backlog' },
          ] as const).map((chip) => {
            const active = filter === chip.id;
            return (
              <TouchableOpacity
                key={chip.id}
                onPress={() => setFilter(chip.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {chip.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <TouchableOpacity
          onPress={() => {
            if (onOpenCreateTask) onOpenCreateTask();
            else router.push('/(dashboard)/tools/tasks/new' as any);
          }}
          accessibilityRole="button"
          accessibilityLabel="Create new task"
          style={styles.addTaskBtn}
        >
          <Plus size={13} color={palette.neutral[950]} />
          <Text style={styles.addTaskBtnText}>Task</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
        </View>
      ) : filteredTasks.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>Nothing in {filter} right now</Text>
          <Text style={styles.emptySub}>
            Create a task or switch filters to review upcoming work.
          </Text>
        </View>
      ) : (
        <View style={styles.listCard}>
          {filteredTasks.map((task, idx) => {
            const isDone = task.status === 'completed';
            const isRecurring = Boolean(task.recurring && task.recurring.type !== 'none');
            const id = task._id || task.id;
            return (
              <TouchableOpacity
                key={id}
                activeOpacity={0.8}
                onPress={() => router.push(`/(dashboard)/tools/tasks/${id}` as any)}
                style={[styles.taskRow, idx < filteredTasks.length - 1 && styles.taskRowDivider]}
              >
                <TouchableOpacity
                  onPress={() => onToggleTask(task)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isDone }}
                  accessibilityLabel={`Toggle ${task.title}`}
                  style={[styles.checkSquare, isDone && styles.checkSquareDone]}
                >
                  {isDone ? <Check size={11} color="#111113" /> : null}
                </TouchableOpacity>

                <View style={styles.taskBody}>
                  <Text
                    numberOfLines={1}
                    style={[styles.taskTitle, isDone && styles.taskTitleDone]}
                  >
                    {task.title}
                  </Text>
                </View>

                <View style={styles.taskRightMeta}>
                  {isRecurring ? (
                    <View style={styles.recurBadge}>
                      <Repeat size={10} color={darkTheme.colors.brand.primary} />
                      <Text style={styles.recurText}>{task.recurring.type}</Text>
                    </View>
                  ) : task.dueTime ? (
                    <Text style={styles.taskMeta}>{task.dueTime}</Text>
                  ) : task.dueDate ? (
                    <Text style={styles.taskMeta}>{String(task.dueDate).slice(5, 10)}</Text>
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 110 },
  focusCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.4)',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  focusTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  focusBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pulseDot: { width: 6, height: 6, borderRadius: 3 },
  focusBadgeText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  focusTimer: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  focusTitle: {
    color: '#F7F5F0',
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 12,
  },
  focusActionsRow: { flexDirection: 'row', gap: 8 },
  focusDoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  focusDoneText: {
    color: '#111113',
    fontWeight: '700',
    fontSize: 12,
  },
  focusSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1E1F24',
    borderWidth: 1,
    borderColor: '#23242A',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  focusSecondaryText: {
    color: '#F7F5F0',
    fontWeight: '600',
    fontSize: 12,
  },
  filterHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 8,
  },
  chipRow: { gap: 6, paddingRight: 8 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  filterChipActive: {
    backgroundColor: '#23242A',
    borderColor: '#32343D',
  },
  filterChipText: {
    color: '#85827A',
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#F7F5F0',
  },
  addTaskBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  addTaskBtnText: {
    color: '#111113',
    fontWeight: '700',
    fontSize: 12,
  },
  centerBox: { paddingVertical: 40, alignItems: 'center' },
  emptyBox: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
  },
  emptyTitle: {
    color: '#F7F5F0',
    fontSize: 14,
    fontWeight: '600',
  },
  emptySub: {
    color: '#85827A',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
  listCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    overflow: 'hidden',
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  taskRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  checkSquare: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.4,
    borderColor: '#3A3B44',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSquareDone: {
    backgroundColor: darkTheme.colors.status.success,
    borderColor: darkTheme.colors.status.success,
  },
  taskBody: { flex: 1 },
  taskTitle: {
    color: '#F7F5F0',
    fontSize: 14,
    fontWeight: '500',
  },
  taskTitleDone: {
    color: '#85827A',
    textDecorationLine: 'line-through',
  },
  taskRightMeta: {
    alignItems: 'flex-end',
  },
  taskMeta: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  recurBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(217,139,43,0.12)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  recurText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
});
