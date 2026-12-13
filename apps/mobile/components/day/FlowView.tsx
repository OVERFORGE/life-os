import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { darkTheme, palette } from '@life-os/design-system';
import {
  ArrowRight,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  ListTodo,
  Plus,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react-native';
import {
  FloatingState,
  HOUR_HEIGHT,
  TimelineBlock,
  TimelineProjection,
  UnscheduledTask,
  WeekDayItem,
  formatHourLabel,
  formatMinutes,
  isBlockCompleted,
  shiftLocalDate,
} from './types';
import { parseLocalDateOnly } from '../../utils/timezone';

export type FlowSubViewMode = 'day' | 'week' | 'agenda';

interface FlowViewProps {
  viewMode: FlowSubViewMode;
  onChangeViewMode: (mode: FlowSubViewMode) => void;
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  weekDays: WeekDayItem[];
  weekProjections: Record<string, TimelineProjection>;
  projection: TimelineProjection | null;
  tasksToSchedule: UnscheduledTask[];
  weekSummary: { planned: number; actual: number; completed: number };
  currentMinute: number;
  isToday: boolean;
  loading: boolean;
  isMutating: boolean;
  floatingState: FloatingState | null;
  hardSelectBlockId: string | null;
  onSetFloatingState: React.Dispatch<React.SetStateAction<FloatingState | null>>;
  onClearFloating: () => void;
  onHardSelect: (block: TimelineBlock, dateStr: string) => void;
  onCommitFloatingMove: () => void;
  onSelectBlock: (block: TimelineBlock) => void;
  onOpenScheduleModal: (params: { date: string; hour?: number; task?: UnscheduledTask }) => void;
  onPlanFocusBlock: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
}

export function FlowView({
  viewMode,
  onChangeViewMode,
  selectedDate,
  onSelectDate,
  weekDays,
  weekProjections,
  projection,
  tasksToSchedule,
  weekSummary,
  currentMinute,
  isToday,
  loading,
  isMutating,
  floatingState,
  hardSelectBlockId,
  onSetFloatingState,
  onClearFloating,
  onHardSelect,
  onCommitFloatingMove,
  onSelectBlock,
  onOpenScheduleModal,
  onPlanFocusBlock,
  onPrev,
  onNext,
  onToday,
}: FlowViewProps) {
  const dayScrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (viewMode === 'day' && dayScrollRef.current) {
      const nowH = new Date().getHours();
      const targetHour = Math.max(0, nowH - 1);
      const timer = setTimeout(() => {
        dayScrollRef.current?.scrollTo({ y: targetHour * HOUR_HEIGHT, animated: true });
      }, 100);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [viewMode, selectedDate]);

  const dateLabel =
    viewMode === 'week'
      ? `${weekDays[0]?.name}, ${weekDays[0]?.dayNum} – ${weekDays[6]?.name}, ${weekDays[6]?.dayNum}`
      : parseLocalDateOnly(selectedDate).toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });

  const renderBottomTray = () => (
    <>
      {tasksToSchedule.length > 0 && (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionHeaderTitleRow}>
              <ListTodo size={15} color={darkTheme.colors.brand.primary} />
              <Text style={styles.sectionTitle}>Tasks to schedule</Text>
            </View>
            <Text style={styles.sectionBadge}>{tasksToSchedule.length}</Text>
          </View>

          {tasksToSchedule.map((task) => (
            <View key={task.id} style={styles.unscheduledTaskRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.unscheduledTaskTitle}>{task.title}</Text>
                <Text style={styles.unscheduledTaskMeta}>
                  {task.priority || 'Medium'} · {task.estimatedDurationMinutes || 45}m
                  {task.goalTitle ? ` · ${task.goalTitle}` : ''}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.taskScheduleBtn}
                onPress={() => onOpenScheduleModal({ date: selectedDate, task })}
              >
                <Plus size={13} color={darkTheme.colors.brand.primary} />
                <Text style={styles.taskScheduleBtnText}>Schedule</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      <View style={styles.avenSuggestionCard}>
        <View style={styles.avenHeaderRow}>
          <Sparkles size={15} color={darkTheme.colors.brand.primary} />
          <Text style={styles.avenTitle}>Aven Focus Window</Text>
        </View>
        <Text style={styles.avenDesc}>
          Protect uninterrupted deep work during your clearest morning window.
        </Text>
        <TouchableOpacity style={styles.avenActionBtn} onPress={onPlanFocusBlock}>
          <Flame size={14} color={palette.neutral[950]} />
          <Text style={styles.avenActionBtnText}>Plan 90m Focus Block</Text>
          <ArrowRight size={14} color={palette.neutral[950]} />
        </TouchableOpacity>
      </View>
    </>
  );

  return (
    <View style={styles.root}>
      {/* Sub-mode tabs (Day | Week | Agenda) */}
      <View style={styles.viewTabsContainer}>
        {(['day', 'week', 'agenda'] as const).map((mode) => {
          const active = viewMode === mode;
          return (
            <TouchableOpacity
              key={mode}
              style={[styles.viewTab, active && styles.viewTabActive]}
              onPress={() => onChangeViewMode(mode)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.viewTabText, active && styles.viewTabTextActive]}>
                {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Date Nav Row */}
      <View style={styles.dateNavRow}>
        <View style={styles.navArrows}>
          <TouchableOpacity
            onPress={onPrev}
            style={styles.arrowBtn}
            accessibilityRole="button"
            accessibilityLabel="Previous period"
          >
            <ChevronLeft size={16} color={darkTheme.colors.text.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={onToday} style={styles.todayBtn}>
            <Text style={styles.todayBtnText}>Today</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onNext}
            style={styles.arrowBtn}
            accessibilityRole="button"
            accessibilityLabel="Next period"
          >
            <ChevronRight size={16} color={darkTheme.colors.text.primary} />
          </TouchableOpacity>
        </View>
        <Text style={styles.dateTitleText}>{dateLabel}</Text>
      </View>

      {/* 7-Day Week Strip */}
      <View style={styles.weekStrip}>
        {weekDays.map((d) => {
          const dayProj = weekProjections[d.dateStr];
          const hasEvents = Boolean(dayProj && dayProj.blocks.length > 0);
          const isFloatingTarget = floatingState?.targetDate === d.dateStr;

          return (
            <TouchableOpacity
              key={d.dateStr}
              style={[
                styles.weekDayPill,
                d.isSelected && styles.weekDayPillSelected,
                d.isToday && !d.isSelected && styles.weekDayPillToday,
                isFloatingTarget && styles.weekDayPillTarget,
              ]}
              onPress={() => {
                if (floatingState) {
                  onSetFloatingState((prev) => (prev ? { ...prev, targetDate: d.dateStr } : null));
                } else {
                  onSelectDate(d.dateStr);
                }
              }}
            >
              <Text
                style={[
                  styles.weekDayName,
                  d.isSelected && styles.weekDayTextActive,
                  d.isToday && !d.isSelected && styles.weekDayTextToday,
                  isFloatingTarget && { color: darkTheme.colors.brand.primary, fontWeight: '800' },
                ]}
              >
                {d.name}
              </Text>
              <Text
                style={[
                  styles.weekDayNum,
                  d.isSelected && styles.weekDayTextActive,
                  d.isToday && !d.isSelected && styles.weekDayTextToday,
                ]}
              >
                {d.dayNum}
              </Text>
              {hasEvents && (
                <View
                  style={[
                    styles.eventDot,
                    d.isSelected
                      ? { backgroundColor: palette.neutral[950] }
                      : { backgroundColor: darkTheme.colors.brand.primary },
                  ]}
                />
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Floating Card Move HUD */}
      {floatingState && (
        <View style={styles.floatingHudContainer}>
          <View style={styles.floatingHudHeader}>
            <View style={styles.floatingHudLeft}>
              <View style={styles.floatingHudPill}>
                <View style={styles.floatingDot} />
                <Text style={styles.floatingHudStatus}>MOVING</Text>
              </View>
              <Text style={styles.floatingHudTitle} numberOfLines={1}>
                {floatingState.block.title}
              </Text>
            </View>
            <TouchableOpacity onPress={onClearFloating} style={styles.floatingHudCloseBtn}>
              <X size={16} color={darkTheme.colors.text.secondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.floatingHudTargetRow}>
            <Clock size={13} color={darkTheme.colors.brand.primary} />
            <Text style={styles.floatingHudTargetText}>
              Target: {floatingState.targetDate} at{' '}
              {formatMinutes(floatingState.targetHour * 60 + floatingState.targetMinute)}
            </Text>
            <Text style={styles.floatingHudDurationText}>({floatingState.durationMinutes}m)</Text>
          </View>

          <View style={styles.floatingHudNudgeRow}>
            <TouchableOpacity
              style={styles.nudgeBtn}
              onPress={() =>
                onSetFloatingState((prev) =>
                  prev ? { ...prev, targetHour: Math.max(0, prev.targetHour - 1) } : null
                )
              }
            >
              <Text style={styles.nudgeBtnText}>-1 hr</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.nudgeBtn}
              onPress={() =>
                onSetFloatingState((prev) =>
                  prev ? { ...prev, targetHour: Math.min(23, prev.targetHour + 1) } : null
                )
              }
            >
              <Text style={styles.nudgeBtnText}>+1 hr</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.nudgeBtn}
              onPress={() =>
                onSetFloatingState((prev) =>
                  prev ? { ...prev, targetDate: shiftLocalDate(prev.targetDate, -1) } : null
                )
              }
            >
              <Text style={styles.nudgeBtnText}>-1 day</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.nudgeBtn}
              onPress={() =>
                onSetFloatingState((prev) =>
                  prev ? { ...prev, targetDate: shiftLocalDate(prev.targetDate, 1) } : null
                )
              }
            >
              <Text style={styles.nudgeBtnText}>+1 day</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.floatingHudActionRow}>
            <Text style={styles.floatingHudHint}>Tap slot below or drop:</Text>
            <TouchableOpacity
              style={styles.floatingDropBtn}
              onPress={onCommitFloatingMove}
              disabled={isMutating}
            >
              <Check size={14} color={palette.neutral[950]} />
              <Text style={styles.floatingDropBtnText}>
                {isMutating ? 'Dropping...' : 'Drop Here'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Metrics Summary Strip */}
      <View style={styles.metricsBar}>
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>
            {viewMode === 'week' ? 'Week planned' : 'Planned focus'}
          </Text>
          <Text style={styles.metricValue}>
            {viewMode === 'week'
              ? `${Math.floor(weekSummary.planned / 60)}h ${weekSummary.planned % 60}m`
              : `${Math.floor((projection?.summary?.totalPlannedMinutes || 0) / 60)}h ${(projection?.summary?.totalPlannedMinutes || 0) % 60}m`}
          </Text>
        </View>
        <View style={styles.metricDivider} />
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>
            {viewMode === 'week' ? 'Week spent' : 'Time spent'}
          </Text>
          <Text style={[styles.metricValue, { color: darkTheme.colors.brand.primary }]}>
            {viewMode === 'week'
              ? `${Math.floor(weekSummary.actual / 60)}h ${weekSummary.actual % 60}m`
              : `${Math.floor((projection?.summary?.totalActualMinutes || 0) / 60)}h ${(projection?.summary?.totalActualMinutes || 0) % 60}m`}
          </Text>
        </View>
        <View style={styles.metricDivider} />
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>Completed</Text>
          <Text style={[styles.metricValue, { color: darkTheme.colors.status.success }]}>
            {viewMode === 'week'
              ? weekSummary.completed
              : projection?.summary?.completedOccurrencesCount || 0}
          </Text>
        </View>
      </View>

      {/* Main Content Area — single top-level ScrollView per view (no nested vertical ScrollViews) */}
      {loading && Object.keys(weekProjections).length === 0 ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} size="large" />
          <Text style={styles.loadingText}>Loading timeline...</Text>
        </View>
      ) : viewMode === 'day' ? (
        <ScrollView
          ref={dayScrollRef}
          style={styles.mainScrollView}
          contentContainerStyle={{ paddingBottom: 110 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.timelineCanvas}>
            {Array.from({ length: 24 }).map((_, h) => (
              <TouchableOpacity
                key={`day-hour-${h}`}
                style={[
                  styles.hourRow,
                  { top: h * HOUR_HEIGHT, height: HOUR_HEIGHT },
                  floatingState?.targetHour === h && styles.hourRowHighlight,
                ]}
                activeOpacity={0.65}
                onPress={() => {
                  if (floatingState) {
                    onSetFloatingState((prev) =>
                      prev ? { ...prev, targetHour: h, targetMinute: 0 } : null
                    );
                  } else {
                    onOpenScheduleModal({ date: selectedDate, hour: h });
                  }
                }}
              >
                <View style={styles.timeLabelContainer}>
                  <Text style={styles.timeLabelText}>{formatHourLabel(h)}</Text>
                </View>
                <View style={styles.hourDividerLine} />
              </TouchableOpacity>
            ))}

            {floatingState && floatingState.targetDate === selectedDate && (
              <View
                style={[
                  styles.ghostDropCard,
                  {
                    top: (floatingState.targetHour + floatingState.targetMinute / 60) * HOUR_HEIGHT,
                    height: Math.max(34, (floatingState.durationMinutes / 60) * HOUR_HEIGHT - 3),
                  },
                ]}
              >
                <Text style={styles.ghostDropTitle} numberOfLines={1}>
                  Drop: {floatingState.block.title}
                </Text>
                <Text style={styles.ghostDropTime}>
                  {formatMinutes(floatingState.targetHour * 60 + floatingState.targetMinute)}
                </Text>
              </View>
            )}

            {isToday && (
              <View
                style={[styles.nowIndicatorLine, { top: (currentMinute / 60) * HOUR_HEIGHT }]}
              >
                <View style={styles.nowIndicatorDot} />
                <View style={styles.nowIndicatorBar} />
              </View>
            )}

            {(projection?.blocks || []).map((block) => {
              const startMin = block.planned?.startMinute ?? 9 * 60;
              const durMin = block.planned?.durationMinutes ?? 60;
              const topPos = (startMin / 60) * HOUR_HEIGHT;
              const blockHeight = Math.max(34, (durMin / 60) * HOUR_HEIGHT - 3);
              const isHard = block.kind === 'HARD_EVENT';
              const isRoutine = block.kind === 'ROUTINE_BLOCK';
              const isDone = isBlockCompleted(block);
              const isHardSelected = hardSelectBlockId === block.blockId;

              let accentColor: string = darkTheme.colors.brand.primary;
              if (isHard) accentColor = darkTheme.colors.status.error;
              else if (isRoutine) accentColor = darkTheme.colors.brand.lighter;
              else if (isDone) accentColor = darkTheme.colors.status.success;

              return (
                <TouchableOpacity
                  key={block.blockId}
                  activeOpacity={0.8}
                  onLongPress={() => onHardSelect(block, selectedDate)}
                  delayLongPress={220}
                  onPress={() => {
                    if (!floatingState) onSelectBlock(block);
                  }}
                  style={[
                    styles.dayBlockCard,
                    { top: topPos, height: blockHeight, borderLeftColor: accentColor },
                    isHardSelected && styles.hardSelectedBlockCard,
                  ]}
                >
                  <View style={styles.dayBlockHeader}>
                    <Text style={styles.dayBlockTitle} numberOfLines={1}>
                      {block.title}
                    </Text>
                    {isDone ? (
                      <CheckCircle2 size={13} color={darkTheme.colors.status.success} />
                    ) : null}
                  </View>
                  {block.planned && blockHeight >= 42 && (
                    <Text style={styles.dayBlockTimeText} numberOfLines={1}>
                      {formatMinutes(block.planned.startMinute)} –{' '}
                      {formatMinutes(block.planned.endMinute)} ({block.planned.durationMinutes}m)
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.bottomSectionWrap}>{renderBottomTray()}</View>
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.mainScrollView}
          contentContainerStyle={{ paddingBottom: 110 }}
          showsVerticalScrollIndicator={false}
        >
          {viewMode === 'week' && (
            <View style={styles.weekContainer}>
              {weekDays.map((d) => {
                const dayProj = weekProjections[d.dateStr];
                const blocks = dayProj?.blocks || [];
                const isSelectedDay = d.dateStr === selectedDate;

                return (
                  <View
                    key={d.dateStr}
                    style={[
                      styles.weekDaySectionCard,
                      isSelectedDay && styles.weekDaySectionCardActive,
                      d.isToday && styles.weekDaySectionCardToday,
                    ]}
                  >
                    <View style={styles.weekDaySectionHeader}>
                      <View style={styles.weekDaySectionHeaderLeft}>
                        <View
                          style={[
                            styles.weekDayBadge,
                            d.isToday ? styles.weekDayBadgeToday : styles.weekDayBadgeRegular,
                          ]}
                        >
                          <Text
                            style={[
                              styles.weekDayBadgeText,
                              d.isToday && { color: palette.neutral[950] },
                            ]}
                          >
                            {d.name} {d.dayNum}
                          </Text>
                        </View>
                        <Text style={styles.weekDayFullLabel}>
                          {d.isToday ? 'Today' : d.name}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.weekDayAddBtn}
                        onPress={() => onOpenScheduleModal({ date: d.dateStr })}
                      >
                        <Plus size={14} color={darkTheme.colors.brand.primary} />
                      </TouchableOpacity>
                    </View>

                    {blocks.length === 0 ? (
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() => onOpenScheduleModal({ date: d.dateStr })}
                        style={styles.weekDayEmptySlot}
                      >
                        <Text style={styles.weekDayEmptySlotText}>
                          Open day · Tap to schedule
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <View style={styles.weekDayBlocksList}>
                        {blocks.map((block) => {
                          const isHard = block.kind === 'HARD_EVENT';
                          const isRoutine = block.kind === 'ROUTINE_BLOCK';
                          const isDone = isBlockCompleted(block);
                          const isHardSelected = hardSelectBlockId === block.blockId;

                          let accentColor: string = darkTheme.colors.brand.primary;
                          if (isHard) accentColor = darkTheme.colors.status.error;
                          else if (isRoutine) accentColor = darkTheme.colors.brand.lighter;
                          else if (isDone) accentColor = darkTheme.colors.status.success;

                          return (
                            <TouchableOpacity
                              key={block.blockId}
                              activeOpacity={0.8}
                              onLongPress={() => onHardSelect(block, d.dateStr)}
                              delayLongPress={220}
                              onPress={() => {
                                if (!floatingState) onSelectBlock(block);
                              }}
                              style={[
                                styles.weekBlockCard,
                                { borderLeftColor: accentColor },
                                isHardSelected && styles.hardSelectedBlockCard,
                              ]}
                            >
                              <View style={styles.weekBlockCardTop}>
                                <Text style={styles.weekBlockTitle} numberOfLines={1}>
                                  {block.title}
                                </Text>
                                {isDone ? (
                                  <CheckCircle2 size={14} color={darkTheme.colors.status.success} />
                                ) : null}
                              </View>
                              {block.planned && (
                                <Text style={styles.weekBlockTime}>
                                  {formatMinutes(block.planned.startMinute)} –{' '}
                                  {formatMinutes(block.planned.endMinute)} (
                                  {block.planned.durationMinutes}m)
                                </Text>
                              )}
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}

                    {floatingState && (
                      <TouchableOpacity
                        style={styles.weekDropSlot}
                        onPress={() =>
                          onSetFloatingState((prev) =>
                            prev ? { ...prev, targetDate: d.dateStr } : null
                          )
                        }
                      >
                        <Text style={styles.weekDropSlotText}>
                          {floatingState.targetDate === d.dateStr
                            ? `Drop here at ${formatMinutes(floatingState.targetHour * 60 + floatingState.targetMinute)}`
                            : `Move to ${d.name}`}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          {viewMode === 'agenda' && (
            <View style={styles.agendaContainer}>
              {!projection || projection.blocks.length === 0 ? (
                <View style={styles.emptyAgendaCard}>
                  <CalendarIcon size={30} color={darkTheme.colors.text.muted} />
                  <Text style={styles.emptyTitle}>Nothing scheduled on {selectedDate}</Text>
                  <Text style={styles.emptySubtitle}>
                    Tap Schedule above to add a block cleanly.
                  </Text>
                </View>
              ) : (
                projection.blocks.map((block) => {
                  const isHard = block.kind === 'HARD_EVENT';
                  const isRoutine = block.kind === 'ROUTINE_BLOCK';
                  const isDone = isBlockCompleted(block);
                  const isHardSelected = hardSelectBlockId === block.blockId;

                  return (
                    <TouchableOpacity
                      key={block.blockId}
                      activeOpacity={0.8}
                      onLongPress={() => onHardSelect(block, selectedDate)}
                      delayLongPress={220}
                      onPress={() => {
                        if (!floatingState) onSelectBlock(block);
                      }}
                      style={[
                        styles.agendaCard,
                        isHardSelected && styles.hardSelectedBlockCard,
                      ]}
                    >
                      <View style={styles.agendaCardLeft}>
                        <View
                          style={[
                            styles.agendaIndicator,
                            {
                              backgroundColor: isHard
                                ? darkTheme.colors.status.error
                                : isRoutine
                                  ? darkTheme.colors.brand.lighter
                                  : darkTheme.colors.brand.primary,
                            },
                          ]}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.agendaTitle}>{block.title}</Text>
                          {block.planned && (
                            <Text style={styles.agendaTime}>
                              {formatMinutes(block.planned.startMinute)} –{' '}
                              {formatMinutes(block.planned.endMinute)} (
                              {block.planned.durationMinutes}m)
                            </Text>
                          )}
                          {block.actual && (
                            <Text style={styles.agendaActual}>
                              Logged: {block.actual.durationMinutes}m
                            </Text>
                          )}
                        </View>
                      </View>
                      {isDone ? (
                        <CheckCircle2 size={16} color={darkTheme.colors.status.success} />
                      ) : (
                        <RotateCw size={14} color={darkTheme.colors.text.muted} />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
          )}

          <View style={styles.bottomSectionWrap}>{renderBottomTray()}</View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  viewTabsContainer: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: palette.neutral[800],
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  viewTab: { flex: 1, paddingVertical: 7, alignItems: 'center', borderRadius: 9 },
  viewTabActive: { backgroundColor: darkTheme.colors.background.card },
  viewTabText: { color: darkTheme.colors.text.muted, fontSize: 12, fontWeight: '600' },
  viewTabTextActive: { color: darkTheme.colors.brand.primary, fontWeight: '700' },
  dateNavRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  navArrows: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  arrowBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayBtn: {
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 10,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    justifyContent: 'center',
  },
  todayBtnText: { color: darkTheme.colors.text.primary, fontSize: 12, fontWeight: '600' },
  dateTitleText: { color: darkTheme.colors.text.primary, fontSize: 13, fontWeight: '700' },
  weekStrip: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    marginBottom: 10,
    gap: 6,
  },
  weekDayPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  weekDayPillSelected: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderColor: darkTheme.colors.brand.primary,
  },
  weekDayPillToday: { borderColor: darkTheme.colors.brand.primary },
  weekDayPillTarget: { borderColor: darkTheme.colors.brand.primary, borderWidth: 1.5 },
  weekDayName: { fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '600' },
  weekDayNum: { fontSize: 14, color: darkTheme.colors.text.primary, fontWeight: '800', marginTop: 2 },
  weekDayTextActive: { color: palette.neutral[950] },
  weekDayTextToday: { color: darkTheme.colors.brand.primary },
  eventDot: { width: 4, height: 4, borderRadius: 2, marginTop: 3 },
  floatingHudContainer: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 14,
    padding: 12,
  },
  floatingHudHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  floatingHudLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  floatingHudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(217,139,43,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  floatingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: darkTheme.colors.brand.primary },
  floatingHudStatus: { color: darkTheme.colors.brand.primary, fontSize: 10, fontWeight: '800' },
  floatingHudTitle: { color: darkTheme.colors.text.primary, fontSize: 13, fontWeight: '700', flex: 1 },
  floatingHudCloseBtn: { padding: 4 },
  floatingHudTargetRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  floatingHudTargetText: { color: darkTheme.colors.text.secondary, fontSize: 12 },
  floatingHudDurationText: { color: darkTheme.colors.text.muted, fontSize: 12 },
  floatingHudNudgeRow: { flexDirection: 'row', gap: 6, marginTop: 10 },
  nudgeBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
  },
  nudgeBtnText: { color: darkTheme.colors.text.primary, fontSize: 11, fontWeight: '600' },
  floatingHudActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  floatingHudHint: { color: darkTheme.colors.text.muted, fontSize: 11 },
  floatingDropBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  floatingDropBtnText: { color: palette.neutral[950], fontSize: 12, fontWeight: '800' },
  metricsBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  metricItem: { flex: 1, alignItems: 'center' },
  metricLabel: { color: darkTheme.colors.text.muted, fontSize: 10, textTransform: 'uppercase' },
  metricValue: { color: darkTheme.colors.text.primary, fontSize: 14, fontWeight: '800', marginTop: 2 },
  metricDivider: { width: 1, backgroundColor: palette.neutral[700], marginVertical: 2 },
  mainScrollView: { flex: 1 },
  centerContainer: { paddingVertical: 48, alignItems: 'center' },
  loadingText: { color: darkTheme.colors.text.muted, marginTop: 10, fontSize: 13 },
  timelineCanvas: { height: 24 * HOUR_HEIGHT, position: 'relative', marginHorizontal: 16 },
  hourRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'flex-start' },
  hourRowHighlight: { backgroundColor: 'rgba(217,139,43,0.08)' },
  timeLabelContainer: { width: 52, paddingTop: 4 },
  timeLabelText: { color: darkTheme.colors.text.muted, fontSize: 10, fontWeight: '600' },
  hourDividerLine: { flex: 1, height: 1, backgroundColor: palette.neutral[800], marginTop: 10 },
  ghostDropCard: {
    position: 'absolute',
    left: 56,
    right: 4,
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderWidth: 1.5,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 10,
    padding: 8,
    zIndex: 15,
  },
  ghostDropTitle: { color: darkTheme.colors.brand.primary, fontSize: 12, fontWeight: '700' },
  ghostDropTime: { color: darkTheme.colors.text.secondary, fontSize: 11 },
  nowIndicatorLine: {
    position: 'absolute',
    left: 46,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 20,
  },
  nowIndicatorDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: darkTheme.colors.brand.primary },
  nowIndicatorBar: { flex: 1, height: 1.5, backgroundColor: darkTheme.colors.brand.primary },
  dayBlockCard: {
    position: 'absolute',
    left: 56,
    right: 4,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderLeftWidth: 3.5,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    zIndex: 10,
  },
  hardSelectedBlockCard: { borderColor: darkTheme.colors.brand.primary, borderWidth: 1.5 },
  dayBlockHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dayBlockTitle: { color: darkTheme.colors.text.primary, fontSize: 13, fontWeight: '700', flex: 1 },
  dayBlockTimeText: { color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 2 },
  weekContainer: { paddingHorizontal: 16, gap: 10 },
  weekDaySectionCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 12,
  },
  weekDaySectionCardActive: { borderColor: darkTheme.colors.brand.primary },
  weekDaySectionCardToday: { borderColor: palette.neutral[500] },
  weekDaySectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  weekDaySectionHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  weekDayBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  weekDayBadgeToday: { backgroundColor: darkTheme.colors.brand.primary },
  weekDayBadgeRegular: { backgroundColor: palette.neutral[800] },
  weekDayBadgeText: { color: darkTheme.colors.text.primary, fontSize: 12, fontWeight: '700' },
  weekDayFullLabel: { color: darkTheme.colors.text.secondary, fontSize: 13, fontWeight: '600' },
  weekDayAddBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: palette.neutral[800],
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekDayEmptySlot: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: palette.neutral[700],
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  weekDayEmptySlotText: { color: darkTheme.colors.text.muted, fontSize: 12 },
  weekDayBlocksList: { gap: 6 },
  weekBlockCard: {
    backgroundColor: palette.neutral[800],
    borderRadius: 10,
    borderLeftWidth: 3,
    padding: 10,
  },
  weekBlockCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  weekBlockTitle: { color: darkTheme.colors.text.primary, fontSize: 13, fontWeight: '700', flex: 1 },
  weekBlockTime: { color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 3 },
  weekDropSlot: {
    marginTop: 8,
    backgroundColor: 'rgba(217,139,43,0.14)',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  weekDropSlotText: { color: darkTheme.colors.brand.primary, fontSize: 12, fontWeight: '700' },
  agendaContainer: { paddingHorizontal: 16, gap: 8 },
  emptyAgendaCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: { color: darkTheme.colors.text.primary, fontSize: 15, fontWeight: '700', marginTop: 10 },
  emptySubtitle: { color: darkTheme.colors.text.muted, fontSize: 12, marginTop: 4 },
  agendaCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  agendaCardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 10 },
  agendaIndicator: { width: 4, height: 32, borderRadius: 2 },
  agendaTitle: { color: darkTheme.colors.text.primary, fontSize: 14, fontWeight: '700' },
  agendaTime: { color: darkTheme.colors.text.muted, fontSize: 12, marginTop: 2 },
  agendaActual: { color: darkTheme.colors.status.success, fontSize: 11, marginTop: 2 },
  bottomSectionWrap: { paddingHorizontal: 16, marginTop: 14 },
  sectionCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sectionHeaderTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { color: darkTheme.colors.text.primary, fontSize: 14, fontWeight: '700' },
  sectionBadge: { color: darkTheme.colors.brand.primary, fontSize: 12, fontWeight: '800' },
  unscheduledTaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: palette.neutral[800],
  },
  unscheduledTaskTitle: { color: darkTheme.colors.text.primary, fontSize: 13, fontWeight: '600' },
  unscheduledTaskMeta: { color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 2 },
  taskScheduleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(217,139,43,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  taskScheduleBtnText: { color: darkTheme.colors.brand.primary, fontSize: 11, fontWeight: '700' },
  avenSuggestionCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
  },
  avenHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  avenTitle: { color: darkTheme.colors.text.primary, fontSize: 14, fontWeight: '700' },
  avenDesc: { color: darkTheme.colors.text.muted, fontSize: 12, lineHeight: 18, marginBottom: 12 },
  avenActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 10,
  },
  avenActionBtnText: { color: palette.neutral[950], fontSize: 13, fontWeight: '800' },
});
