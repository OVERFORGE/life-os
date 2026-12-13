import React, { useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { Clock, Mic, Plus } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { formatLocalDateOnly, getDeviceTimezone } from '../../utils/timezone';
import {
  buildCompleteBlockMutation,
  buildFocusBlockMutation,
  buildLogTimeMutation,
  buildRescheduleOccurrenceMutation,
  buildScheduleOccurrenceMutation,
} from '../../utils/calendarMutations';
import { FlowView, FlowSubViewMode } from '../../components/day/FlowView';
import { TasksFocusView } from '../../components/day/TasksFocusView';
import { GoalsStrip } from '../../components/day/GoalsStrip';
import { CalendarModals } from '../../components/day/CalendarModals';
import {
  FloatingState,
  TimelineBlock,
  TimelineProjection,
  computeWeekDays,
  shiftLocalDate,
} from '../../components/day/types';

type UnifiedDaySection = 'flow' | 'tasks' | 'goals';

export default function CalendarScreen({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();

  const [section, setSection] = useState<UnifiedDaySection>('flow');
  const [viewMode, setViewMode] = useState<FlowSubViewMode>('week');
  const [selectedDate, setSelectedDate] = useState(() => formatLocalDateOnly());
  const [isMutating, setIsMutating] = useState(false);

  const [floatingState, setFloatingState] = useState<FloatingState | null>(null);
  const [hardSelectBlockId, setHardSelectBlockId] = useState<string | null>(null);

  const [selectedBlock, setSelectedBlock] = useState<TimelineBlock | null>(null);
  const [logTargetBlock, setLogTargetBlock] = useState<TimelineBlock | null>(null);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [logTimeModalOpen, setLogTimeModalOpen] = useState(false);

  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduleTaskId, setScheduleTaskId] = useState<string | null>(null);
  const [scheduleDate, setScheduleDate] = useState(() => selectedDate);
  const [scheduleHour, setScheduleHour] = useState(9);
  const [scheduleDuration, setScheduleDuration] = useState(60);

  const [logTaskTitle, setLogTaskTitle] = useState('');
  const [logMinutes, setLogMinutes] = useState('45');

  const { weekStartKey, days: weekDays } = useMemo(
    () => computeWeekDays(selectedDate),
    [selectedDate]
  );

  const [currentMinute, setCurrentMinute] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });

  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      setCurrentMinute(now.getHours() * 60 + now.getMinutes());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // Cached per-week query (tapping other days in the same Mon-Sun week hits zero extra network calls)
  const weekTimelineQuery = useFocusQuery<Record<string, TimelineProjection>>({
    queryKey: QUERY_KEYS.timeline(weekStartKey),
    queryFn: async () => {
      const tz = getDeviceTimezone();
      const { days } = computeWeekDays(weekStartKey);
      const results = await Promise.all(
        days.map(async (d) => {
          try {
            const json = await apiClient.get<{ ok?: boolean; success?: boolean; data?: TimelineProjection }>(
              `/calendar/timeline?date=${d.dateStr}&timezone=${encodeURIComponent(tz)}`
            );
            if ((json.ok || json.success) && json.data) {
              return { dateStr: d.dateStr, projection: json.data };
            }
          } catch {
            // graceful per-day skip
          }
          return { dateStr: d.dateStr, projection: null };
        })
      );
      const map: Record<string, TimelineProjection> = {};
      for (const r of results) {
        if (r.projection) map[r.dateStr] = r.projection;
      }
      return map;
    },
    staleTime: STALE_TIMES.timeline,
  });

  const tasksQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.tasks('list'),
    queryFn: () => apiClient.get('/tasks/list'),
    staleTime: STALE_TIMES.tasks,
  });

  const surfaceQuery = useFocusQuery<{ activeExecution?: any }>({
    queryKey: QUERY_KEYS.surfaceState(),
    queryFn: () => apiClient.get('/surface/state'),
    staleTime: STALE_TIMES.surfaceState,
  });

  const goalsListQuery = useFocusQuery<any[]>({
    queryKey: QUERY_KEYS.goals(),
    queryFn: async () => {
      const list = await apiClient.get<any>('/goals/list');
      return Array.isArray(list) ? list : list?.goals || [];
    },
    staleTime: STALE_TIMES.goals,
  });

  const goalLoadQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.insights('goal-load'),
    queryFn: async () => {
      const res = await apiClient.get<{ goalLoad?: any }>('/dashboard/goal-load');
      return res?.goalLoad ?? res;
    },
    staleTime: STALE_TIMES.goals,
  });

  const weekProjections = useMemo(
    () => weekTimelineQuery.data ?? {},
    [weekTimelineQuery.data]
  );
  const projection = weekProjections[selectedDate] || null;

  const tasksToSchedule = useMemo(() => {
    const primaryList = projection?.unscheduledTasks ?? projection?.tasksToSchedule;
    if (primaryList && primaryList.length > 0) return primaryList;
    for (const p of Object.values(weekProjections)) {
      const list = p.unscheduledTasks ?? p.tasksToSchedule;
      if (list && list.length > 0) return list;
    }
    return [];
  }, [projection, weekProjections]);

  const weekSummary = useMemo(() => {
    let planned = 0;
    let actual = 0;
    let completed = 0;
    Object.values(weekProjections).forEach((p) => {
      planned += p.summary?.totalPlannedMinutes || 0;
      actual += p.summary?.totalActualMinutes || 0;
      completed += p.summary?.completedOccurrencesCount || 0;
    });
    return { planned, actual, completed };
  }, [weekProjections]);

  const invalidateTimelineAndTasks = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['timeline'] }),
      qc.invalidateQueries({ queryKey: ['tasks'] }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.surfaceState() }),
    ]);
  };

  const handleConfirmSchedule = async () => {
    if (!scheduleTitle.trim() && !scheduleTaskId) {
      Alert.alert('Required', 'Please enter a block title');
      return;
    }
    setIsMutating(true);
    try {
      const envelope = buildScheduleOccurrenceMutation({
        title: scheduleTitle.trim() || 'Scheduled Focus Block',
        dateOnly: scheduleDate || selectedDate,
        startMinute: scheduleHour * 60,
        durationMinutes: scheduleDuration,
        taskId: scheduleTaskId,
      });
      await apiClient.post('/calendar/mutate', envelope);
      setScheduleModalOpen(false);
      setScheduleTitle('');
      setScheduleTaskId(null);
      await invalidateTimelineAndTasks();
    } catch {
      Alert.alert('Scheduling Error', 'Could not schedule block');
    } finally {
      setIsMutating(false);
    }
  };

  const handleHardSelect = (block: TimelineBlock, dateStr: string) => {
    const startMin = block.planned?.startMinute ?? 9 * 60;
    const durMin = block.planned?.durationMinutes ?? 60;
    setHardSelectBlockId(block.blockId);
    setFloatingState({
      block,
      sourceDate: dateStr,
      targetDate: dateStr,
      targetHour: Math.floor(startMin / 60),
      targetMinute: startMin % 60,
      durationMinutes: durMin,
    });
  };

  const handleCommitFloatingMove = async () => {
    if (!floatingState) return;
    const { block, sourceDate, targetDate, targetHour, targetMinute, durationMinutes } = floatingState;
    const occId = (block.occurrenceId || block.blockId || '').replace(/^occ_/, '');
    const newStartMinute = targetHour * 60 + targetMinute;

    const prevWeek = qc.getQueryData<Record<string, TimelineProjection>>(
      QUERY_KEYS.timeline(weekStartKey)
    );
    if (prevWeek) {
      const next = { ...prevWeek };
      if (next[sourceDate]) {
        next[sourceDate] = {
          ...next[sourceDate],
          blocks: next[sourceDate].blocks.filter((b) => b.blockId !== block.blockId),
        };
      }
      if (next[targetDate]) {
        const updatedBlock: TimelineBlock = {
          ...block,
          planned: {
            startMinute: newStartMinute,
            endMinute: newStartMinute + durationMinutes,
            durationMinutes,
          },
        };
        next[targetDate] = {
          ...next[targetDate],
          blocks: [
            ...next[targetDate].blocks.filter((b) => b.blockId !== block.blockId),
            updatedBlock,
          ],
        };
      }
      qc.setQueryData(QUERY_KEYS.timeline(weekStartKey), next);
    }

    setFloatingState(null);
    setHardSelectBlockId(null);
    setIsMutating(true);
    try {
      const envelope = buildRescheduleOccurrenceMutation({
        occurrenceId: occId,
        dateOnly: targetDate,
        startMinute: newStartMinute,
        durationMinutes,
      });
      await apiClient.post('/calendar/mutate', envelope);
      await invalidateTimelineAndTasks();
    } catch {
      if (prevWeek) {
        qc.setQueryData(QUERY_KEYS.timeline(weekStartKey), prevWeek);
      }
      void weekTimelineQuery.refetch();
    } finally {
      setIsMutating(false);
    }
  };

  const handleRescheduleBlock = async (offsetHours: number) => {
    if (!selectedBlock?.occurrenceId && !selectedBlock?.planned) return;
    setIsMutating(true);
    try {
      const currentStart = selectedBlock.planned?.startMinute ?? 9 * 60;
      const dur = selectedBlock.planned?.durationMinutes ?? 60;
      const newStartMin = Math.max(0, Math.min(1440 - dur, currentStart + offsetHours * 60));
      const envelope = buildRescheduleOccurrenceMutation({
        occurrenceId: selectedBlock.occurrenceId || selectedBlock.blockId || '',
        dateOnly: selectedDate,
        startMinute: newStartMin,
        durationMinutes: dur,
      });
      await apiClient.post('/calendar/mutate', envelope);
      setSelectedBlock(null);
      await invalidateTimelineAndTasks();
    } catch {
      Alert.alert('Reschedule Error', 'Could not move block');
    } finally {
      setIsMutating(false);
    }
  };

  const handleCompleteBlock = async () => {
    if (!selectedBlock) return;
    setIsMutating(true);
    try {
      const envelope = buildCompleteBlockMutation({
        occurrenceId: selectedBlock.occurrenceId,
        blockId: selectedBlock.blockId,
        title: selectedBlock.title || 'Completed Block',
        dateOnly: selectedDate,
        durationMinutes: selectedBlock.planned?.durationMinutes ?? 30,
      });
      await apiClient.post('/calendar/mutate', envelope);
      setSelectedBlock(null);
      await invalidateTimelineAndTasks();
    } catch {
      Alert.alert('Completion Error', 'Could not complete occurrence');
    } finally {
      setIsMutating(false);
    }
  };

  // Preserves exact block/occurrence target even after closing BlockActionsModal
  const handleOpenLogTimeFromBlock = (block: TimelineBlock) => {
    setLogTargetBlock(block);
    setLogTaskTitle(block.title || '');
    setLogMinutes(String(block.planned?.durationMinutes || 45));
    setSelectedBlock(null);
    setLogTimeModalOpen(true);
  };

  const handleConfirmLogTime = async () => {
    const mins = parseInt(logMinutes, 10);
    if (!mins || mins <= 0) {
      Alert.alert('Invalid Duration', 'Please enter valid minutes');
      return;
    }
    setIsMutating(true);
    try {
      const envelope = buildLogTimeMutation({
        occurrenceId: logTargetBlock?.occurrenceId || logTargetBlock?.blockId,
        title: logTaskTitle || logTargetBlock?.title || 'Focused Execution',
        minutesSpent: mins,
        dateOnly: selectedDate,
      });
      await apiClient.post('/calendar/mutate', envelope);
      setLogTimeModalOpen(false);
      setLogTargetBlock(null);
      setLogTaskTitle('');
      await invalidateTimelineAndTasks();
    } catch {
      Alert.alert('Log Time Error', 'Failed to record execution time');
    } finally {
      setIsMutating(false);
    }
  };

  const handlePlanFocusBlock = async () => {
    setIsMutating(true);
    try {
      const envelope = buildFocusBlockMutation({
        dateOnly: selectedDate,
        startMinute: 600,
        durationMinutes: 90,
      });
      await apiClient.post('/calendar/mutate', envelope);
      await invalidateTimelineAndTasks();
      Alert.alert('Focus Block Scheduled', 'Added a 90-minute focus session at 10:00 AM.');
    } catch {
      Alert.alert('Scheduling Error', 'Could not schedule focus block.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleToggleTask = async (task: any) => {
    const action = task.status === 'completed' ? 'uncomplete' : 'complete';
    await apiClient.post('/tasks/complete', { taskId: task._id || task.id, action });
    await invalidateTimelineAndTasks();
  };

  const handleExecutionAction = async (
    actionType: 'pause_execution' | 'resume_execution' | 'complete_task' | 'defer_execution'
  ) => {
    const active = surfaceQuery.data?.activeExecution;
    const entityId = active?.occurrenceId || active?.taskId || 'active_entity';
    setIsMutating(true);
    try {
      await apiClient.post('/kernel/dispatch', {
        sourceSurface: 'MOBILE_DAY',
        actionType,
        entityId,
        idempotencyKey: `day_${actionType}_${entityId}_${Date.now()}`,
        payload:
          actionType === 'defer_execution'
            ? { deferMinutes: 15, occurrenceId: entityId, taskId: active?.taskId }
            : { occurrenceId: entityId, taskId: active?.taskId },
      });
      await invalidateTimelineAndTasks();
    } catch {
      Alert.alert('Execution Error', 'Could not update active session');
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <View style={styles.container}>
      {!embedded && (
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Day</Text>
            <Text style={styles.subTitle}>Schedule, tasks & goals unified.</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.logTimeHeaderBtn}
              onPress={() => {
                setLogTargetBlock(null);
                setLogTaskTitle('');
                setLogMinutes('45');
                setLogTimeModalOpen(true);
              }}
            >
              <Clock size={14} color={darkTheme.colors.brand.primary} />
              <Text style={styles.logTimeHeaderText}>Log</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.scheduleHeaderBtn}
              onPress={() => {
                setScheduleTaskId(null);
                setScheduleTitle('');
                setScheduleDate(selectedDate);
                setScheduleModalOpen(true);
              }}
            >
              <Plus size={15} color={palette.neutral[950]} />
              <Text style={styles.scheduleHeaderText}>Plan</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/(modals)/voice' as any)}
              style={styles.voiceBtn}
            >
              <Mic size={16} color={darkTheme.colors.text.primary} />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Primary Unified Day Switcher (Flow | Tasks | Goals) */}
      <View style={styles.sectionTabs}>
        {([
          { id: 'flow', label: 'Flow' },
          { id: 'tasks', label: 'Tasks' },
          { id: 'goals', label: 'Goals' },
        ] as const).map((tab) => {
          const active = section === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              onPress={() => setSection(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.sectionTab, active && styles.sectionTabActive]}
            >
              <Text style={[styles.sectionTabText, active && styles.sectionTabTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {section !== 'goals' && (
        <GoalsStrip
          goals={goalsListQuery.data || []}
          goalLoad={goalLoadQuery.data}
          compact
          onOpenFullGoals={() => setSection('goals')}
        />
      )}

      {section === 'flow' && (
        <FlowView
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          weekDays={weekDays}
          weekProjections={weekProjections}
          projection={projection}
          tasksToSchedule={tasksToSchedule}
          weekSummary={weekSummary}
          currentMinute={currentMinute}
          isToday={selectedDate === formatLocalDateOnly()}
          loading={weekTimelineQuery.isLoading}
          isMutating={isMutating}
          floatingState={floatingState}
          hardSelectBlockId={hardSelectBlockId}
          onSetFloatingState={setFloatingState}
          onClearFloating={() => {
            setFloatingState(null);
            setHardSelectBlockId(null);
          }}
          onHardSelect={handleHardSelect}
          onCommitFloatingMove={handleCommitFloatingMove}
          onSelectBlock={setSelectedBlock}
          onOpenScheduleModal={({ date, hour, task }) => {
            setScheduleDate(date);
            if (typeof hour === 'number') setScheduleHour(hour);
            setScheduleTaskId(task?.id ?? null);
            setScheduleTitle(task?.title ?? '');
            setScheduleDuration(task?.estimatedDurationMinutes || 60);
            setScheduleModalOpen(true);
          }}
          onPlanFocusBlock={handlePlanFocusBlock}
          onPrev={() => setSelectedDate((d) => shiftLocalDate(d, viewMode === 'week' ? -7 : -1))}
          onNext={() => setSelectedDate((d) => shiftLocalDate(d, viewMode === 'week' ? 7 : 1))}
          onToday={() => setSelectedDate(formatLocalDateOnly())}
        />
      )}

      {section === 'tasks' && (
        <TasksFocusView
          tasksData={tasksQuery.data ?? null}
          activeExecution={surfaceQuery.data?.activeExecution ?? null}
          loading={tasksQuery.isLoading && !tasksQuery.data}
          isMutating={isMutating}
          onToggleTask={handleToggleTask}
          onExecutionAction={handleExecutionAction}
        />
      )}

      {section === 'goals' && (
        <GoalsStrip goals={goalsListQuery.data || []} goalLoad={goalLoadQuery.data} />
      )}

      <CalendarModals
        scheduleModalOpen={scheduleModalOpen}
        onCloseSchedule={() => setScheduleModalOpen(false)}
        scheduleTitle={scheduleTitle}
        onChangeScheduleTitle={setScheduleTitle}
        scheduleDate={scheduleDate}
        onChangeScheduleDate={setScheduleDate}
        scheduleHour={scheduleHour}
        onChangeScheduleHour={setScheduleHour}
        scheduleDuration={scheduleDuration}
        onChangeScheduleDuration={setScheduleDuration}
        weekDays={weekDays}
        onConfirmSchedule={handleConfirmSchedule}
        selectedBlock={selectedBlock}
        onCloseSelectedBlock={() => setSelectedBlock(null)}
        onRescheduleBlock={handleRescheduleBlock}
        onCompleteBlock={handleCompleteBlock}
        onOpenLogTimeFromBlock={handleOpenLogTimeFromBlock}
        logTimeModalOpen={logTimeModalOpen}
        onCloseLogTime={() => {
          setLogTimeModalOpen(false);
          setLogTargetBlock(null);
        }}
        logTaskTitle={logTaskTitle}
        onChangeLogTaskTitle={setLogTaskTitle}
        logMinutes={logMinutes}
        onChangeLogMinutes={setLogMinutes}
        onConfirmLogTime={handleConfirmLogTime}
        isMutating={isMutating}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: darkTheme.colors.background.base },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 54,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  title: { color: darkTheme.colors.text.primary, fontSize: 22, fontWeight: '800' },
  subTitle: { color: darkTheme.colors.text.muted, fontSize: 12, marginTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logTimeHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  logTimeHeaderText: { color: darkTheme.colors.brand.primary, fontSize: 12, fontWeight: '700' },
  scheduleHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  scheduleHeaderText: { color: palette.neutral[950], fontSize: 12, fontWeight: '800' },
  voiceBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 10,
    gap: 8,
  },
  sectionTab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
  },
  sectionTabActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  sectionTabText: { color: darkTheme.colors.text.muted, fontSize: 13, fontWeight: '700' },
  sectionTabTextActive: { color: darkTheme.colors.brand.primary },
});
