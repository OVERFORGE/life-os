import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { CheckCircle2, Circle, AlertCircle, ArrowRight } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { scheduleAllTaskReminders } from '../../utils/notifications';

type TaskListResponse = {
  today?: any[];
  overdue?: any[];
  upcoming?: any[];
};

export function DashboardTaskCard() {
  const router = useRouter();
  const qc = useQueryClient();

  const tasksQuery = useFocusQuery<TaskListResponse>({
    queryKey: QUERY_KEYS.tasks('list'),
    queryFn: () => apiClient.get<TaskListResponse>('/tasks/list'),
    staleTime: STALE_TIMES.tasks,
  });

  const tasksData = tasksQuery.data ?? null;
  const loading = tasksQuery.isLoading && !tasksData;

  const toggleComplete = async (task: any) => {
    const action = task.status === 'completed' ? 'uncomplete' : 'complete';
    const newStatus = action === 'complete' ? 'completed' : 'pending';
    const prevData = qc.getQueryData<TaskListResponse>(QUERY_KEYS.tasks('list'));

    if (prevData) {
      const upd = (list?: any[]) =>
        list?.map((t) => (t._id === task._id ? { ...t, status: newStatus } : t)) ?? [];
      qc.setQueryData<TaskListResponse>(QUERY_KEYS.tasks('list'), {
        ...prevData,
        today: upd(prevData.today),
        overdue: upd(prevData.overdue),
        upcoming: upd(prevData.upcoming),
      });
    }

    try {
      await apiClient.post('/tasks/complete', { taskId: task._id, action });
      scheduleAllTaskReminders().catch(() => {});
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch {
      if (prevData) {
        qc.setQueryData(QUERY_KEYS.tasks('list'), prevData);
      }
      void tasksQuery.refetch();
    }
  };

  const today = tasksData?.today || [];
  const overdue = tasksData?.overdue || [];
  const allTasksToday = [...overdue, ...today];
  const allVisible = allTasksToday.slice(0, 5);
  const totalToday = allTasksToday.length;
  const doneToday = allTasksToday.filter((t: any) => t.status === 'completed').length;
  const pct = totalToday > 0 ? Math.round((doneToday / totalToday) * 100) : 0;

  return (
    <View
      style={{
        backgroundColor: darkTheme.colors.background.card,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: palette.neutral[700],
        marginBottom: 16,
        overflow: 'hidden',
      }}
    >
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => router.push('/(dashboard)/tools/tasks' as any)}
        accessibilityRole="button"
        accessibilityLabel="Open Focus Tasks"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 18,
          paddingTop: 16,
          paddingBottom: 12,
        }}
      >
        <View>
          <Text
            style={{
              fontSize: 10,
              color: darkTheme.colors.text.muted,
              fontWeight: '700',
              letterSpacing: 1.6,
              textTransform: 'uppercase',
            }}
          >
            Focus Tasks
          </Text>
          {totalToday > 0 && (
            <Text style={{ fontSize: 13, color: darkTheme.colors.text.secondary, marginTop: 2 }}>
              {doneToday}/{totalToday} completed
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 11, color: darkTheme.colors.brand.primary, fontWeight: '700' }}>
            {pct}%
          </Text>
          <ArrowRight size={14} color={darkTheme.colors.text.muted} />
        </View>
      </TouchableOpacity>

      {totalToday > 0 && (
        <View
          style={{
            marginHorizontal: 18,
            height: 3,
            backgroundColor: palette.neutral[700],
            borderRadius: 2,
            marginBottom: 12,
          }}
        >
          <View
            style={{
              height: 3,
              width: `${pct}%`,
              backgroundColor:
                pct === 100 ? darkTheme.colors.status.success : darkTheme.colors.brand.primary,
              borderRadius: 2,
            }}
          />
        </View>
      )}

      {loading ? (
        <View style={{ paddingVertical: 24, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={darkTheme.colors.brand.primary} />
        </View>
      ) : allVisible.length === 0 ? (
        <View style={{ paddingHorizontal: 18, paddingBottom: 18, alignItems: 'center', paddingTop: 6 }}>
          <CheckCircle2 size={24} color={darkTheme.colors.status.success} />
          <Text style={{ color: darkTheme.colors.text.muted, fontSize: 13, marginTop: 8 }}>
            Clear slate for today
          </Text>
        </View>
      ) : (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          {allVisible.map((task: any, idx: number) => {
            const isDone = task.status === 'completed';
            const isOverdue = overdue.some((o: any) => o._id === task._id);

            return (
              <TouchableOpacity
                key={task._id}
                activeOpacity={0.75}
                onPress={() => router.push('/(dashboard)/tools/tasks' as any)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 10,
                  borderBottomWidth: idx < allVisible.length - 1 ? 1 : 0,
                  borderBottomColor: palette.neutral[800],
                }}
              >
                <TouchableOpacity
                  onPress={() => toggleComplete(task)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isDone }}
                  accessibilityLabel={`Toggle ${task.title}`}
                  style={{ marginRight: 12 }}
                >
                  {isDone ? (
                    <CheckCircle2 size={20} color={darkTheme.colors.status.success} />
                  ) : (
                    <Circle
                      size={20}
                      color={
                        isOverdue ? darkTheme.colors.brand.primary : darkTheme.colors.text.muted
                      }
                    />
                  )}
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: isDone
                        ? darkTheme.colors.text.muted
                        : darkTheme.colors.text.primary,
                      fontSize: 14,
                      fontWeight: '500',
                      textDecorationLine: isDone ? 'line-through' : 'none',
                    }}
                  >
                    {task.title}
                  </Text>
                  {task.dueTime && (
                    <Text style={{ color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 2 }}>
                      {task.dueTime}
                    </Text>
                  )}
                </View>
                {isOverdue && !isDone && (
                  <AlertCircle
                    size={14}
                    color={darkTheme.colors.brand.primary}
                    style={{ marginLeft: 6 }}
                  />
                )}
              </TouchableOpacity>
            );
          })}
          {totalToday > 5 && (
            <TouchableOpacity
              onPress={() => router.push('/(dashboard)/tools/tasks' as any)}
              style={{ paddingVertical: 10, alignItems: 'center' }}
            >
              <Text style={{ color: darkTheme.colors.brand.primary, fontSize: 12, fontWeight: '600' }}>
                +{totalToday - 5} more
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}
