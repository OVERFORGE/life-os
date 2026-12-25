import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Image, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { Activity, ChevronLeft, ChevronRight, Flame, Plus, Target } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { formatLocalDateOnly, getDeviceTimezone, parseLocalDateOnly } from '../../utils/timezone';
import { computeUserInitials } from '../../components/navigation/GlobalHeader';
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
import { CreateTaskSheet } from '../../components/day/CreateTaskSheet';
import {
  FloatingState,
  TimelineBlock,
  TimelineProjection,
  computeWeekDays,
  shiftLocalDate,
} from '../../components/day/types';

type UnifiedDaySection = 'flow' | 'tasks' | 'goals';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export default function CalendarScreen({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();

  const [section, setSection] = useState<UnifiedDaySection>('flow');
  const [viewMode, setViewMode] = useState<FlowSubViewMode>('day');
  const [selectedDate, setSelectedDate] = useState(() => formatLocalDateOnly());
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  const [floatingState, setFloatingState] = useState<FloatingState | null>(null);
  const [hardSelectBlockId, setHardSelectBlockId] = useState<string | null>(null);

  const [selectedBlock, setSelectedBlock] = useState<TimelineBlock | null>(null);
  const [logTargetBlock, setLogTargetBlock] = useState<TimelineBlock | null>(null);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [logTimeModalOpen, setLogTimeModalOpen] = useState(false);

  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduleTaskId, setScheduleTaskId] = useState<string | null>(null);
  const [scheduleDate, setScheduleDate] = useState(() => selectedDate);
  const [scheduleHour, setScheduleHour] = useState(9);
  const [scheduleMinute, setScheduleMinute] = useState(0);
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
    queryKey: QUERY_KEYS.timelineWeek(weekStartKey),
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
    queryFn: async () => {
      const res = await apiClient.get<{ data?: { activeExecution?: any }; activeExecution?: any }>('/surface/state');
      return res?.data ?? res;
    },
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

  const userQuery = useFocusQuery<{ name?: string; email?: string; avatar?: string | null }>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<{ name?: string; email?: string; avatar?: string | null }>('/user'),
    staleTime: STALE_TIMES.userProfile,
  });

  const notificationsQuery = useFocusQuery<{ notifications?: Array<{ read?: boolean }> }>({
    queryKey: QUERY_KEYS.activity(),
    queryFn: () => apiClient.get<{ notifications?: Array<{ read?: boolean }> }>('/notifications'),
    staleTime: STALE_TIMES.surfaceState,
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
        startMinute: scheduleHour * 60 + scheduleMinute,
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
      QUERY_KEYS.timelineWeek(weekStartKey)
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
      qc.setQueryData(QUERY_KEYS.timelineWeek(weekStartKey), next);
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
        qc.setQueryData(QUERY_KEYS.timelineWeek(weekStartKey), prevWeek);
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

  const todayStr = formatLocalDateOnly();
  const isSelectedToday = selectedDate === todayStr;
  const formattedDayTitle = useMemo(() => {
    const d = parseLocalDateOnly(selectedDate);
    return d.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  }, [selectedDate]);

  const userInitials = computeUserInitials(userQuery.data?.name, userQuery.data?.email);
  const avatarUrl = userQuery.data?.avatar;
  const showAvatar =
    !avatarFailed &&
    typeof avatarUrl === 'string' &&
    (avatarUrl.startsWith('https://') || avatarUrl.startsWith('http://'));
  const hasUnreadActivity = Boolean(
    notificationsQuery.data?.notifications?.some((n) => !n.read)
  );

  const handlePrimaryAdd = () => {
    if (section === 'tasks') {
      setCreateTaskOpen(true);
      return;
    }
    if (section === 'goals') {
      setGoalPickerOpen(true);
      return;
    }
    setScheduleTaskId(null);
    setScheduleTitle('');
    setScheduleDate(selectedDate);
    setScheduleModalOpen(true);
  };

  return (
    <View style={styles.container}>
      {/* Image 1 Editorial Day Header */}
      <View style={[styles.header, !embedded && { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <View style={styles.headerLeft}>
          <View style={styles.dateStepperRow}>
            <TouchableOpacity
              onPress={() => setSelectedDate((d) => shiftLocalDate(d, -1))}
              accessibilityRole="button"
              accessibilityLabel="Previous day"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <ChevronLeft size={12} color="#85827A" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setSelectedDate(todayStr)}
              accessibilityRole="button"
              accessibilityLabel="Jump to today"
            >
              <Text style={[styles.stepperTodayText, isSelectedToday && { color: darkTheme.colors.brand.primary }]}>
                {isSelectedToday ? 'TODAY' : selectedDate}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setSelectedDate((d) => shiftLocalDate(d, 1))}
              accessibilityRole="button"
              accessibilityLabel="Next day"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <ChevronRight size={12} color="#85827A" />
            </TouchableOpacity>
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {formattedDayTitle}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={handlePrimaryAdd}
            accessibilityRole="button"
            accessibilityLabel="Add item"
            style={styles.amberPlusBtn}
          >
            <Plus size={17} color={darkTheme.colors.brand.primary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push('/(stack)/activity' as any)}
            accessibilityRole="button"
            accessibilityLabel="Activity inbox"
            style={styles.circleBtn}
          >
            <Activity size={16} color={darkTheme.colors.text.secondary} />
            {hasUnreadActivity ? <View style={styles.amberDot} /> : null}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push('/(stack)/settings' as any)}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            style={styles.circleBtn}
          >
            {showAvatar ? (
              <Image
                source={{ uri: avatarUrl! }}
                style={styles.avatarImg}
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <Text style={styles.avatarText}>{userInitials}</Text>
            )}
            <View style={styles.sageDot} />
          </TouchableOpacity>
        </View>
      </View>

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
          goals={Array.isArray(goalsListQuery.data) ? goalsListQuery.data : []}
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
          todayTasks={tasksQuery.data?.today ?? []}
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
          onToggleTask={handleToggleTask}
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
          onOpenCreateTask={() => setCreateTaskOpen(true)}
          onExecutionAction={handleExecutionAction}
        />
      )}

      {section === 'goals' && (
        <GoalsStrip
          goals={Array.isArray(goalsListQuery.data) ? goalsListQuery.data : []}
          goalLoad={goalLoadQuery.data}
          onCreatePress={() => setGoalPickerOpen(true)}
        />
      )}

      {/* Clean 2-Option Goal vs Habit Picker Sheet */}
      <Modal
        visible={goalPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setGoalPickerOpen(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setGoalPickerOpen(false)}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.68)',
            justifyContent: 'flex-end',
          }}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={{
              backgroundColor: '#17171A',
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              borderWidth: 1,
              borderColor: '#23242A',
              padding: 20,
              paddingBottom: Math.max(insets.bottom, 20) + 8,
              gap: 12,
            }}
          >
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: 2,
                backgroundColor: '#32333D',
                alignSelf: 'center',
                marginBottom: 4,
              }}
            />
            <Text style={{ color: '#F5E6C8', fontSize: 17, fontWeight: '700', marginBottom: 4 }}>
              Add to Goals
            </Text>

            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => {
                setGoalPickerOpen(false);
                router.push('/(dashboard)/tools/goals/new?mode=goal' as any);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: '#1E1F25',
                borderWidth: 1,
                borderColor: '#2A2B33',
                borderRadius: 16,
                padding: 16,
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  backgroundColor: 'rgba(217,139,43,0.14)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Target size={19} color="#D98B2B" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#F5E6C8', fontSize: 15, fontWeight: '700' }}>New Goal</Text>
                <Text style={{ color: '#8E8E98', fontSize: 12.5, marginTop: 2 }}>
                  A target with a deadline and milestones
                </Text>
              </View>
              <ChevronRight size={16} color="#71717A" />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => {
                setGoalPickerOpen(false);
                router.push('/(dashboard)/tools/goals/new?mode=habit' as any);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: '#1E1F25',
                borderWidth: 1,
                borderColor: '#2A2B33',
                borderRadius: 16,
                padding: 16,
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  backgroundColor: 'rgba(107,142,123,0.16)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Flame size={19} color="#6B8E7B" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#F5E6C8', fontSize: 15, fontWeight: '700' }}>New Habit</Text>
                <Text style={{ color: '#8E8E98', fontSize: 12.5, marginTop: 2 }}>
                  An ongoing routine tracked by daily signals
                </Text>
              </View>
              <ChevronRight size={16} color="#71717A" />
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <CalendarModals
        scheduleModalOpen={scheduleModalOpen}
        onCloseSchedule={() => setScheduleModalOpen(false)}
        scheduleTitle={scheduleTitle}
        onChangeScheduleTitle={setScheduleTitle}
        scheduleDate={scheduleDate}
        onChangeScheduleDate={setScheduleDate}
        scheduleHour={scheduleHour}
        scheduleMinute={scheduleMinute}
        onChangeScheduleHour={setScheduleHour}
        onChangeScheduleTime={(h, m) => {
          setScheduleHour(h);
          setScheduleMinute(m);
        }}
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
      <CreateTaskSheet
        visible={createTaskOpen}
        defaultDate={selectedDate}
        goals={Array.isArray(goalsListQuery.data) ? goalsListQuery.data : []}
        onClose={() => setCreateTaskOpen(false)}
        onCreated={invalidateTimelineAndTasks}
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
    paddingTop: 10,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  headerLeft: { flex: 1, marginRight: 10 },
  dateStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  stepperTodayText: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  title: {
    color: '#F7F5F0',
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amberPlusBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(217,139,43,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  amberDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  sageDot: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: darkTheme.colors.status.success,
    borderWidth: 1.5,
    borderColor: darkTheme.colors.background.base,
  },
  avatarImg: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  avatarText: {
    color: '#F5E6C8',
    fontSize: 12,
    fontWeight: '700',
  },
  sectionTabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    padding: 3,
    gap: 4,
  },
  sectionTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 999,
    alignItems: 'center',
  },
  sectionTabActive: {
    backgroundColor: '#23242A',
  },
  sectionTabText: { color: darkTheme.colors.text.muted, fontSize: 13, fontWeight: '700' },
  sectionTabTextActive: { color: darkTheme.colors.brand.primary },
});
