import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { scheduleAllTaskReminders } from '../../utils/notifications';
import { getDeviceTimezone } from '../../utils/timezone';
import { useFocusQuery } from '../../utils/useFocusQuery';

interface TaskListResponse {
  inProgress?: any[];
  today?: any[];
  overdue?: any[];
  completed?: any[];
}

export function CockpitFocusCard() {
  const router = useRouter();
  const qc = useQueryClient();

  const tasksQuery = useFocusQuery<TaskListResponse>({
    queryKey: QUERY_KEYS.tasks('cockpit-today'),
    queryFn: () => {
      const tz = getDeviceTimezone();
      return apiClient.get<TaskListResponse>(
        `/tasks/list?filter=today&timezone=${encodeURIComponent(tz)}`
      );
    },
    staleTime: STALE_TIMES.tasks,
  });

  const { visibleTasks, completedCount, totalCount } = useMemo(() => {
    const data = tasksQuery.data;
    const combined = [
      ...(Array.isArray(data?.inProgress) ? data.inProgress : []),
      ...(Array.isArray(data?.today) ? data.today : []),
      ...(Array.isArray(data?.overdue) ? data.overdue : []),
      ...(Array.isArray(data?.completed) ? data.completed : []),
    ];

    const seen = new Set<string>();
    const unique: any[] = [];
    for (const item of combined) {
      const id = String(item?._id || item?.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(item);
    }

    unique.sort((a, b) => {
      const aDone = a.status === 'completed';
      const bDone = b.status === 'completed';
      if (aDone !== bDone) return aDone ? 1 : -1;
      if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
      if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
      return 0;
    });

    const done = unique.filter((t) => t.status === 'completed').length;
    return {
      visibleTasks: unique.slice(0, 5),
      completedCount: done,
      totalCount: unique.length,
    };
  }, [tasksQuery.data]);

  const overdueIds = useMemo(() => {
    return new Set(
      (Array.isArray(tasksQuery.data?.overdue) ? tasksQuery.data!.overdue! : []).map((t) =>
        String(t?._id || t?.id || '')
      )
    );
  }, [tasksQuery.data]);

  const toggleComplete = async (task: any) => {
    const taskId = String(task._id || task.id);
    const isCompleted = task.status === 'completed';
    const action = isCompleted ? 'uncomplete' : 'complete';
    const nextStatus = isCompleted ? 'pending' : 'completed';

    const queryKey = QUERY_KEYS.tasks('cockpit-today');
    const prevData = qc.getQueryData<TaskListResponse>(queryKey);

    if (prevData) {
      const updateList = (list?: any[]) =>
        list?.map((item) =>
          String(item._id || item.id) === taskId ? { ...item, status: nextStatus } : item
        ) ?? [];

      qc.setQueryData<TaskListResponse>(queryKey, {
        ...prevData,
        inProgress: updateList(prevData.inProgress),
        today: updateList(prevData.today),
        overdue: updateList(prevData.overdue),
        completed: updateList(prevData.completed),
      });
    }

    try {
      await apiClient.post('/tasks/complete', { taskId, action });
      scheduleAllTaskReminders().catch(() => {});
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['timeline'] });
    } catch {
      if (prevData) {
        qc.setQueryData(queryKey, prevData);
      }
      void tasksQuery.refetch();
    }
  };

  const loading = tasksQuery.isLoading && !tasksQuery.data;

  return (
    <View style={styles.card}>
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => router.push('/(dashboard)/tools/tasks' as any)}
        accessibilityRole="button"
        accessibilityLabel="Today's Focus"
        style={styles.headerRow}
      >
        <Text style={styles.headerLabel}>TODAY&apos;S FOCUS</Text>
        <Text style={styles.counterText}>
          {completedCount} / {totalCount}
        </Text>
      </TouchableOpacity>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color={darkTheme.colors.brand.primary} />
        </View>
      ) : visibleTasks.length === 0 ? (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => router.push('/(dashboard)/tools/tasks/new' as any)}
          style={styles.emptyRow}
        >
          <Text style={styles.emptyText}>Clear slate for today</Text>
          <Text style={styles.emptyLink}>Add task →</Text>
        </TouchableOpacity>
      ) : (
        <View>
          {visibleTasks.map((task) => {
            const taskId = String(task._id || task.id);
            const isDone = task.status === 'completed';
            const isOverdue = overdueIds.has(taskId);
            const dueTime = typeof task.dueTime === 'string' && task.dueTime ? task.dueTime : '';
            const durationMin = Number(task?.metadata?.estimatedDuration || 0);
            const timeLabel =
              dueTime && durationMin > 0
                ? `${dueTime} · ${durationMin}m`
                : dueTime
                  ? dueTime
                  : durationMin > 0
                    ? `${durationMin}m`
                    : '';

            return (
              <View key={taskId} style={styles.taskRow}>
                <TouchableOpacity
                  onPress={() => void toggleComplete(task)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isDone }}
                  accessibilityLabel={`Toggle ${task.title}`}
                  style={[
                    styles.checkCircle,
                    isDone
                      ? styles.checkCircleDone
                      : isOverdue
                        ? styles.checkCircleOverdue
                        : styles.checkCircleIdle,
                  ]}
                >
                  {isDone ? <Check size={12} strokeWidth={3} color="#111113" /> : null}
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => router.push('/(dashboard)/tools/tasks' as any)}
                  style={styles.titleWrap}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.taskTitle, isDone && styles.taskTitleDone]}
                  >
                    {task.title || 'Untitled task'}
                  </Text>
                </TouchableOpacity>

                {timeLabel ? (
                  <View style={styles.timePill}>
                    <Text style={styles.timePillText}>{timeLabel}</Text>
                  </View>
                ) : (
                  <Text style={styles.anytimeText}>Anytime</Text>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  counterText: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  loadingWrap: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  emptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  emptyText: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
  },
  emptyLink: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    gap: 11,
  },
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleDone: {
    backgroundColor: darkTheme.colors.status.success,
  },
  checkCircleIdle: {
    borderWidth: 1.5,
    borderColor: '#4A4B54',
  },
  checkCircleOverdue: {
    borderWidth: 1.5,
    borderColor: darkTheme.colors.brand.primary,
  },
  titleWrap: {
    flex: 1,
  },
  taskTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '500',
  },
  taskTitleDone: {
    color: darkTheme.colors.text.muted,
    textDecorationLine: 'line-through',
  },
  timePill: {
    backgroundColor: 'rgba(217, 139, 43, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.3)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  timePillText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  anytimeText: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
