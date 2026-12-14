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
import { darkTheme, palette } from '@life-os/design-system';
import {
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Dumbbell,
  Inbox,
  Plus,
  X,
  Zap,
} from 'lucide-react-native';
import {
  FloatingState,
  TimelineBlock,
  TimelineProjection,
  UnscheduledTask,
  WeekDayItem,
  formatMinutes,
  isBlockCompleted,
  shiftLocalDate,
} from './types';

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
  todayTasks?: any[];
  weekSummary?: { planned: number; actual: number; completed: number };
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
  onToggleTask?: (task: any) => void;
  onOpenScheduleModal: (params: { date: string; hour?: number; task?: UnscheduledTask }) => void;
  onPlanFocusBlock?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onToday?: () => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function formatHHMM(min: number): string {
  const norm = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function classifyBlock(block: TimelineBlock): 'focus' | 'routine' | 'commute' | 'task' {
  const kind = String(block.kind || '').toUpperCase();
  const title = String(block.title || '').toLowerCase();
  if (
    kind.includes('BUFFER') ||
    kind.includes('TRANSITION') ||
    kind.includes('COMMUTE') ||
    /\b(commute|transit|drive|travel)\b/.test(title)
  ) {
    return 'commute';
  }
  if (kind.includes('ROUTINE') || kind.includes('HABIT') || kind.includes('WORKOUT')) {
    return 'routine';
  }
  if (kind.includes('FOCUS') || kind.includes('WORK_SESSION') || kind.includes('DEEP')) {
    return 'focus';
  }
  return 'task';
}

export function FlowView({
  viewMode,
  onChangeViewMode,
  selectedDate,
  weekDays,
  weekProjections,
  projection,
  tasksToSchedule,
  todayTasks = [],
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
  onToggleTask,
  onOpenScheduleModal,
}: FlowViewProps) {
  const [anytimeOpen, setAnytimeOpen] = useState(true);

  const sortedBlocks = useMemo(() => {
    const raw = Array.isArray(projection?.blocks) ? projection!.blocks : [];
    return [...raw]
      .filter((b) => b && b.status !== 'CANCELLED')
      .sort((a, b) => (a.planned?.startMinute ?? 0) - (b.planned?.startMinute ?? 0));
  }, [projection]);

  const anytimeTasks = useMemo(() => {
    const pendingToday = (todayTasks || []).filter(
      (t) => t && t.status !== 'completed' && !t.dueTime
    );
    if (pendingToday.length > 0) return pendingToday;
    return tasksToSchedule.map((u) => ({
      _id: u.id,
      id: u.id,
      title: u.title,
      status: 'pending',
      estimatedDurationMinutes: u.estimatedDurationMinutes,
      goalTitle: u.goalTitle,
      _isUnscheduledHint: true,
    }));
  }, [todayTasks, tasksToSchedule]);

  // Build ordered timeline rows (blocks + leading/trailing hour markers + live golden now needle)
  const { leadingHours, renderedItems } = useMemo(() => {
    const firstStart = sortedBlocks[0]?.planned?.startMinute ?? 9 * 60;
    const leadHour = Math.max(0, Math.floor(firstStart / 60) - 1);
    const leads = sortedBlocks.length > 0 ? [`${String(leadHour).padStart(2, '0')}:00`] : [];

    let nowInserted = false;
    const rows: Array<
      | { type: 'block'; block: TimelineBlock; showNowInside: boolean }
      | { type: 'nowLine' }
    > = [];

    for (const block of sortedBlocks) {
      const s = block.planned?.startMinute ?? 0;
      const e = block.planned?.endMinute ?? s + (block.planned?.durationMinutes ?? 60);
      if (isToday && !nowInserted && currentMinute < s) {
        rows.push({ type: 'nowLine' });
        nowInserted = true;
      }
      const inside = isToday && !nowInserted && currentMinute >= s && currentMinute < e;
      if (inside) nowInserted = true;
      rows.push({ type: 'block', block, showNowInside: inside });
    }

    if (isToday && !nowInserted && sortedBlocks.length > 0) {
      rows.push({ type: 'nowLine' });
    }

    return { leadingHours: leads, renderedItems: rows };
  }, [sortedBlocks, isToday, currentMinute]);

  return (
    <View style={styles.root}>
      {/* Quiet Day | Week Toggle Row */}
      <View style={styles.subControlRow}>
        <View style={styles.subModeTrack}>
          {(['day', 'week'] as const).map((mode) => {
            const active = viewMode === mode || (mode === 'day' && viewMode === 'agenda');
            return (
              <TouchableOpacity
                key={mode}
                onPress={() => onChangeViewMode(mode)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.subModeBtn, active && styles.subModeBtnActive]}
              >
                <Text style={[styles.subModeText, active && styles.subModeTextActive]}>
                  {mode === 'day' ? 'Day' : 'Week'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          onPress={() => onOpenScheduleModal({ date: selectedDate })}
          style={styles.quickAddBlock}
          activeOpacity={0.8}
        >
          <Plus size={12} color={darkTheme.colors.brand.primary} />
          <Text style={styles.quickAddText}>Block</Text>
        </TouchableOpacity>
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
            <Text style={styles.floatingHudHint}>
              {floatingState.targetDate} · {formatMinutes(floatingState.targetHour * 60 + floatingState.targetMinute)}
            </Text>
            <TouchableOpacity
              style={styles.floatingDropBtn}
              onPress={onCommitFloatingMove}
              disabled={isMutating}
            >
              <Check size={14} color={palette.neutral[950]} />
              <Text style={styles.floatingDropBtnText}>
                {isMutating ? 'Moving...' : 'Drop Here'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {loading && Object.keys(weekProjections).length === 0 ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} size="small" />
        </View>
      ) : viewMode === 'week' ? (
        <ScrollView
          style={styles.mainScrollView}
          contentContainerStyle={{ paddingBottom: 110 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.weekContainer}>
            {weekDays.map((d) => {
              const dayProj = weekProjections[d.dateStr];
              const blocks = dayProj?.blocks || [];
              const isSelectedDay = d.dateStr === selectedDate;

              return (
                <View key={d.dateStr} style={styles.weekDaySection}>
                  <View style={styles.weekDaySectionHeader}>
                    <View style={styles.weekDaySectionHeaderLeft}>
                      <Text
                        style={[
                          styles.weekDayLabel,
                          d.isToday && styles.weekDayLabelToday,
                          isSelectedDay && !d.isToday && styles.weekDayLabelSelected,
                        ]}
                      >
                        {d.name.toUpperCase()} {d.dayNum}
                      </Text>
                      {d.isToday ? <Text style={styles.weekTodayTag}>Today</Text> : null}
                      {blocks.length > 0 ? (
                        <Text style={styles.weekCountText}>{blocks.length}</Text>
                      ) : null}
                    </View>
                    <TouchableOpacity
                      style={styles.weekDayAddBtn}
                      onPress={() => onOpenScheduleModal({ date: d.dateStr })}
                    >
                      <Plus size={14} color={darkTheme.colors.text.muted} />
                    </TouchableOpacity>
                  </View>

                  {blocks.length === 0 ? (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={() => onOpenScheduleModal({ date: d.dateStr })}
                      style={styles.weekDayEmptyRow}
                    >
                      <Text style={styles.weekDayEmptySlotText}>Open day — tap to plan</Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.weekDayBlocksList}>
                      {blocks.map((block, bIdx) => {
                        const cls = classifyBlock(block);
                        const isDone = isBlockCompleted(block);
                        const isHardSelected = hardSelectBlockId === block.blockId;
                        const dotColor =
                          cls === 'routine'
                            ? darkTheme.colors.status.success
                            : cls === 'focus'
                              ? darkTheme.colors.brand.primary
                              : '#5A5B64';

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
                              styles.weekRowItem,
                              bIdx < blocks.length - 1 && styles.weekRowBorder,
                              isHardSelected && styles.hardSelectedBlockCard,
                            ]}
                          >
                            <Text style={styles.weekRowTime}>
                              {block.planned ? formatHHMM(block.planned.startMinute) : '—'}
                            </Text>
                            <View style={[styles.weekRowDot, { backgroundColor: dotColor }]} />
                            <Text style={styles.weekBlockTitle} numberOfLines={1}>
                              {block.title}
                            </Text>
                            {block.planned ? (
                              <Text style={styles.weekRowDur}>
                                {block.planned.durationMinutes}m
                              </Text>
                            ) : null}
                            {isDone ? (
                              <CheckCircle2 size={13} color={darkTheme.colors.status.success} />
                            ) : null}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.mainScrollView}
          contentContainerStyle={styles.dayScrollContent}
          showsVerticalScrollIndicator={false}
        >
          {sortedBlocks.length === 0 ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => onOpenScheduleModal({ date: selectedDate, hour: 9 })}
              style={styles.emptyDayCard}
            >
              <Text style={styles.emptyDayTitle}>No blocks scheduled</Text>
              <Text style={styles.emptyDayLink}>+ Plan a block</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.timelineWrap}>
              {leadingHours.map((label) => (
                <View key={label} style={styles.gutterAnchorRow}>
                  <Text style={styles.gutterTime}>{label}</Text>
                  <View style={styles.gutterHairline} />
                </View>
              ))}

              {renderedItems.map((entry, idx) => {
                if (entry.type === 'nowLine') {
                  return (
                    <View key={`now-${idx}`} style={styles.nowRow}>
                      <Text style={styles.gutterTimeEmpty} />
                      <View style={styles.nowTrack}>
                        <View style={styles.nowDiamond} />
                        <View style={styles.nowBeam} />
                        <View style={styles.nowBadge}>
                          <Text style={styles.nowBadgeText}>{formatHHMM(currentMinute)}</Text>
                        </View>
                      </View>
                    </View>
                  );
                }

                const { block, showNowInside } = entry;
                const sMin = block.planned?.startMinute ?? 9 * 60;
                const dur = block.planned?.durationMinutes ?? 60;
                const eMin = block.planned?.endMinute ?? sMin + dur;
                const cls = classifyBlock(block);
                const isDone = isBlockCompleted(block);
                const isHardSelected = hardSelectBlockId === block.blockId;

                const startLabel = formatHHMM(sMin);
                const rangeLabel = `${startLabel}–${formatHHMM(eMin)}`;

                return (
                  <View key={block.blockId} style={styles.timelineItemRow}>
                    {/* Left Time Gutter */}
                    <View style={styles.gutterCol}>
                      <Text style={styles.gutterTime}>{startLabel}</Text>
                    </View>

                    {/* Right Card */}
                    <View style={styles.cardCol}>
                      {cls === 'commute' ? (
                        <TouchableOpacity
                          activeOpacity={0.82}
                          onLongPress={() => onHardSelect(block, selectedDate)}
                          onPress={() => {
                            if (!floatingState) onSelectBlock(block);
                          }}
                          style={[styles.commuteCard, isHardSelected && styles.hardSelectedBlockCard]}
                        >
                          <View style={styles.commuteLeft}>
                            <Car size={13} color="#85827A" />
                            <Text style={styles.commuteTitle} numberOfLines={1}>
                              {block.title} · {dur}m
                            </Text>
                          </View>
                          <Text style={styles.commuteTime}>{rangeLabel}</Text>
                        </TouchableOpacity>
                      ) : cls === 'routine' ? (
                        <TouchableOpacity
                          activeOpacity={0.82}
                          onLongPress={() => onHardSelect(block, selectedDate)}
                          onPress={() => {
                            if (!floatingState) onSelectBlock(block);
                          }}
                          style={[styles.routineCard, isHardSelected && styles.hardSelectedBlockCard]}
                        >
                          <View style={styles.routineBody}>
                            <View style={styles.focusEyebrowRow}>
                              <View style={styles.sageDot} />
                              <Text style={styles.routineEyebrow}>ROUTINE · {rangeLabel}</Text>
                            </View>
                            <Text style={styles.blockTitle} numberOfLines={1}>
                              {block.title}
                            </Text>
                          </View>
                          <Dumbbell size={14} color={darkTheme.colors.status.success} />
                        </TouchableOpacity>
                      ) : cls === 'focus' ? (
                        <TouchableOpacity
                          activeOpacity={0.82}
                          onLongPress={() => onHardSelect(block, selectedDate)}
                          onPress={() => {
                            if (!floatingState) onSelectBlock(block);
                          }}
                          style={[styles.focusBlockCard, isHardSelected && styles.hardSelectedBlockCard]}
                        >
                          <View style={styles.focusHeaderRow}>
                            <View style={styles.focusEyebrowRow}>
                              <View style={styles.amberDot} />
                              <Text style={styles.focusEyebrow}>FOCUS · {rangeLabel}</Text>
                            </View>
                            <Zap size={13} color={darkTheme.colors.brand.primary} />
                          </View>
                          <Text style={styles.blockTitle} numberOfLines={1}>
                            {block.title}
                          </Text>
                          {block.variance?.explanation ? (
                            <Text style={styles.blockSub} numberOfLines={1}>
                              {block.variance.explanation}
                            </Text>
                          ) : null}
                          {showNowInside ? (
                            <View style={styles.nowInsideOverlay} pointerEvents="none">
                              <View style={styles.nowDiamond} />
                              <View style={styles.nowBeam} />
                              <View style={styles.nowBadge}>
                                <Text style={styles.nowBadgeText}>{formatHHMM(currentMinute)}</Text>
                              </View>
                            </View>
                          ) : null}
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          activeOpacity={0.82}
                          onLongPress={() => onHardSelect(block, selectedDate)}
                          onPress={() => {
                            if (!floatingState) onSelectBlock(block);
                          }}
                          style={[styles.taskBlockCard, isHardSelected && styles.hardSelectedBlockCard]}
                        >
                          <View style={[styles.checkSquare, isDone && styles.checkSquareDone]}>
                            {isDone ? <Check size={11} color="#111113" /> : null}
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[styles.taskBlockTitle, isDone && styles.taskBlockTitleDone]}
                              numberOfLines={1}
                            >
                              {block.title}
                            </Text>
                            <Text style={styles.taskBlockMeta}>
                              {rangeLabel} · {dur}m
                            </Text>
                          </View>
                          <Code2 size={14} color="#66635B" />
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Bottom Collapsible "Anytime today · N tasks" Card (Image 1) */}
          {anytimeTasks.length > 0 && (
            <View style={styles.anytimeCard}>
              <TouchableOpacity
                onPress={() => setAnytimeOpen((v) => !v)}
                activeOpacity={0.8}
                style={styles.anytimeHeader}
              >
                <View style={styles.anytimeLeft}>
                  <Inbox size={14} color={darkTheme.colors.brand.primary} />
                  <Text style={styles.anytimeTitle}>
                    Anytime today · {anytimeTasks.length} {anytimeTasks.length === 1 ? 'task' : 'tasks'}
                  </Text>
                </View>
                {anytimeOpen ? (
                  <ChevronUp size={16} color="#85827A" />
                ) : (
                  <ChevronDown size={16} color="#85827A" />
                )}
              </TouchableOpacity>

              {anytimeOpen ? (
                <View style={styles.anytimeList}>
                  {anytimeTasks.map((t: any, idx: number) => {
                    const id = String(t._id || t.id || idx);
                    const done = t.status === 'completed';
                    return (
                      <TouchableOpacity
                        key={id}
                        activeOpacity={0.8}
                        onPress={() => {
                          if (t._isUnscheduledHint) {
                            onOpenScheduleModal({ date: selectedDate, task: t });
                          } else if (onToggleTask) {
                            onToggleTask(t);
                          }
                        }}
                        style={[
                          styles.anytimeRow,
                          idx < anytimeTasks.length - 1 && styles.anytimeRowDivider,
                        ]}
                      >
                        <View style={[styles.checkSquare, done && styles.checkSquareDone]}>
                          {done ? <Check size={11} color="#111113" /> : null}
                        </View>
                        <Text
                          style={[styles.anytimeTaskText, done && styles.taskBlockTitleDone]}
                          numberOfLines={1}
                        >
                          {t.title}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : null}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  subControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  subModeTrack: {
    flexDirection: 'row',
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    padding: 2,
  },
  subModeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  subModeBtnActive: {
    backgroundColor: '#23242A',
  },
  subModeText: {
    color: '#85827A',
    fontSize: 11.5,
    fontWeight: '600',
  },
  subModeTextActive: {
    color: '#F7F5F0',
  },
  quickAddBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(217,139,43,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.28)',
  },
  quickAddText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '600',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 48,
  },
  mainScrollView: { flex: 1 },
  dayScrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 110,
  },
  emptyDayCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  emptyDayTitle: {
    color: '#85827A',
    fontSize: 13.5,
  },
  emptyDayLink: {
    color: darkTheme.colors.brand.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  timelineWrap: {
    gap: 10,
  },
  gutterAnchorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  gutterTime: {
    width: 42,
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  gutterTimeEmpty: {
    width: 42,
  },
  gutterHairline: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(35,36,42,0.55)',
  },
  timelineItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  gutterCol: {
    width: 42,
    paddingTop: 4,
  },
  cardCol: {
    flex: 1,
  },
  nowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2,
  },
  nowTrack: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  nowInsideOverlay: {
    position: 'absolute',
    left: -6,
    right: 8,
    top: '56%',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  nowDiamond: {
    width: 7,
    height: 7,
    backgroundColor: darkTheme.colors.brand.primary,
    transform: [{ rotate: '45deg' }],
    marginRight: -1,
  },
  nowBeam: {
    flex: 1,
    height: 1.5,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  nowBadge: {
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.7)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    marginLeft: 4,
  },
  nowBadgeText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 9.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  focusBlockCard: {
    backgroundColor: '#161619',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.22)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    position: 'relative',
  },
  focusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  focusEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  amberDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  focusEyebrow: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  blockTitle: {
    color: '#F7F5F0',
    fontSize: 15,
    fontWeight: '600',
  },
  blockSub: {
    color: '#85827A',
    fontSize: 12,
    marginTop: 3,
  },
  taskBlockCard: {
    backgroundColor: '#161619',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
  taskBlockTitle: {
    color: '#F7F5F0',
    fontSize: 14,
    fontWeight: '600',
  },
  taskBlockTitleDone: {
    color: '#85827A',
    textDecorationLine: 'line-through',
  },
  taskBlockMeta: {
    color: '#85827A',
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    marginTop: 3,
  },
  commuteCard: {
    backgroundColor: '#131316',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#2A2B33',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  commuteLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  commuteTitle: {
    color: '#C5C2BA',
    fontSize: 12.5,
    fontWeight: '500',
    flex: 1,
  },
  commuteTime: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  routineCard: {
    backgroundColor: '#161619',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sageDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: darkTheme.colors.status.success,
  },
  routineBody: {
    flex: 1,
  },
  routineEyebrow: {
    color: darkTheme.colors.status.success,
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    marginBottom: 3,
  },
  anytimeCard: {
    marginTop: 18,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    overflow: 'hidden',
  },
  anytimeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  anytimeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  anytimeTitle: {
    color: '#F7F5F0',
    fontSize: 13,
    fontWeight: '600',
  },
  anytimeList: {
    borderTopWidth: 1,
    borderTopColor: '#23242A',
  },
  anytimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  anytimeRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(35,36,42,0.75)',
  },
  anytimeTaskText: {
    flex: 1,
    color: '#E6E3DC',
    fontSize: 13.5,
  },
  hardSelectedBlockCard: {
    borderColor: darkTheme.colors.brand.primary,
    borderWidth: 1.5,
  },
  floatingHudContainer: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: '#1E1F24',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.5)',
    padding: 12,
  },
  floatingHudHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  floatingHudLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  floatingHudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(217,139,43,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
  },
  floatingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: darkTheme.colors.brand.primary },
  floatingHudStatus: {
    color: darkTheme.colors.brand.primary,
    fontSize: 9.5,
    fontFamily: MONO_FONT,
    fontWeight: '800',
  },
  floatingHudTitle: { color: '#F7F5F0', fontSize: 13, fontWeight: '600', flex: 1 },
  floatingHudCloseBtn: { padding: 4 },
  floatingHudNudgeRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  nudgeBtn: {
    flex: 1,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 8,
    paddingVertical: 6,
    alignItems: 'center',
  },
  nudgeBtnText: { color: '#C5C2BA', fontSize: 11, fontFamily: MONO_FONT },
  floatingHudActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  floatingHudHint: { color: '#85827A', fontSize: 11, fontFamily: MONO_FONT },
  floatingDropBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  floatingDropBtnText: { color: '#111113', fontSize: 12, fontWeight: '700' },
  weekContainer: { paddingHorizontal: 16 },
  weekDaySection: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  weekDaySectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  weekDaySectionHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  weekDayLabel: {
    color: '#B5B1A8',
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  weekDayLabelToday: { color: darkTheme.colors.brand.primary },
  weekDayLabelSelected: { color: '#F7F5F0' },
  weekTodayTag: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  weekCountText: {
    color: '#66635B',
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  weekDayAddBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekDayEmptyRow: {
    paddingVertical: 6,
  },
  weekDayEmptySlotText: { color: '#66635B', fontSize: 12 },
  weekDayBlocksList: {
    backgroundColor: '#161619',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    overflow: 'hidden',
  },
  weekRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  weekRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  weekRowTime: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
    width: 38,
  },
  weekRowDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  weekBlockTitle: { color: '#F7F5F0', fontSize: 13, fontWeight: '500', flex: 1 },
  weekRowDur: { color: '#85827A', fontSize: 10.5, fontFamily: MONO_FONT },
});
