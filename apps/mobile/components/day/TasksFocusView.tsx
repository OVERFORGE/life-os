import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { CheckCircle2, Circle, Pause, Play, Plus, Repeat, Timer } from 'lucide-react-native';

export type TaskFilterTab = 'all' | 'todo' | 'recurring' | 'backlog';

export interface ActiveExecutionProjection {
  taskId?: string;
  occurrenceId?: string;
  title?: string;
  status?: string; // 'ACTIVE' | 'PAUSED' | 'PROPOSAL_PENDING' | etc.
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
  onExecutionAction: (
    actionType: 'pause_execution' | 'resume_execution' | 'complete_task' | 'defer_execution'
  ) => void;
}

export function TasksFocusView({
  tasksData,
  activeExecution,
  loading = false,
  isMutating = false,
  onToggleTask,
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
      {/* Active IN FOCUS Chronometer Card (handles ACTIVE and PAUSED cleanly) */}
      {isFocusVisible && (
        <View style={styles.focusCard}>
          <View style={styles.focusTopRow}>
            <View style={styles.focusBadgeRow}>
              <View
                style={[
                  styles.pulseDot,
                  {
                    backgroundColor: isPaused
                      ? darkTheme.colors.text.muted
                      : darkTheme.colors.brand.primary,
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
              <CheckCircle2 size={14} color={palette.neutral[950]} />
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
                <Play size={14} color={darkTheme.colors.text.primary} />
              ) : (
                <Pause size={14} color={darkTheme.colors.text.primary} />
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

      {/* Filter Chips */}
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
          onPress={() => router.push('/(dashboard)/tools/tasks/new' as any)}
          accessibilityRole="button"
          accessibilityLabel="Create new task"
          style={styles.addTaskBtn}
        >
          <Plus size={14} color={palette.neutral[950]} />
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
        filteredTasks.map((task) => {
          const isDone = task.status === 'completed';
          const isRecurring = Boolean(task.recurring && task.recurring.type !== 'none');
          const id = task._id || task.id;
          return (
            <TouchableOpacity
              key={id}
              activeOpacity={0.8}
              onPress={() => router.push(`/(dashboard)/tools/tasks/${id}` as any)}
              style={styles.taskRow}
            >
              <TouchableOpacity
                onPress={() => onToggleTask(task)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isDone }}
                accessibilityLabel={`Toggle ${task.title}`}
                style={styles.checkBtn}
              >
                {isDone ? (
                  <CheckCircle2 size={20} color={darkTheme.colors.status.success} />
                ) : (
                  <Circle size={20} color={darkTheme.colors.text.muted} />
                )}
              </TouchableOpacity>

              <View style={styles.taskBody}>
                <Text
                  numberOfLines={1}
                  style={[styles.taskTitle, isDone && styles.taskTitleDone]}
                >
                  {task.title}
                </Text>
                <View style={styles.taskMetaRow}>
                  {task.dueTime ? (
                    <Text style={styles.taskMeta}>{task.dueTime}</Text>
                  ) : null}
                  {task.dueDate ? (
                    <Text style={styles.taskMeta}>{String(task.dueDate).slice(0, 10)}</Text>
                  ) : null}
                  {isRecurring ? (
                    <View style={styles.recurBadge}>
                      <Repeat size={10} color={darkTheme.colors.brand.primary} />
                      <Text style={styles.recurText}>{task.recurring.type}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </TouchableOpacity>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 100 },
  focusCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  focusTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  focusBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pulseDot: { width: 8, height: 8, borderRadius: 4 },
  focusBadgeText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  focusTimer: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 13,
    fontWeight: '700',
  },
  focusTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 16,
    fontWeight: '700',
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
    borderRadius: 10,
  },
  focusDoneText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 12,
  },
  focusSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[600],
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  focusSecondaryText: {
    color: darkTheme.colors.text.primary,
    fontWeight: '700',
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
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  filterChipActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  filterChipText: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: darkTheme.colors.brand.primary,
    fontWeight: '700',
  },
  addTaskBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  addTaskBtnText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 12,
  },
  centerBox: { paddingVertical: 40, alignItems: 'center' },
  emptyBox: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
  },
  emptyTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  emptySub: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  checkBtn: { marginRight: 12 },
  taskBody: { flex: 1 },
  taskTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  taskTitleDone: {
    color: darkTheme.colors.text.muted,
    textDecorationLine: 'line-through',
  },
  taskMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  taskMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
  },
  recurBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(217,139,43,0.12)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  recurText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
});
