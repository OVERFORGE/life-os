import { parseLocalDateOnly, formatLocalDateOnly } from '../../utils/timezone';

export interface TimelineBlock {
  blockId: string;
  occurrenceId?: string;
  chronicleId?: string;
  title: string;
  kind: string;
  status?: string;
  planned?: {
    startMinute: number;
    endMinute: number;
    durationMinutes: number;
  };
  actual?: {
    durationMinutes: number;
  };
  variance?: {
    status?: string;
    explanation?: string;
  } | null;
}

export interface UnscheduledTask {
  id: string;
  title: string;
  priority?: string;
  estimatedMinutes?: number;
  estimatedDurationMinutes?: number;
  goalTitle?: string;
}

export interface TimelineProjection {
  dateOnly: string;
  timezone: string;
  blocks: TimelineBlock[];
  summary: {
    totalPlannedMinutes: number;
    totalActualMinutes: number;
    completedOccurrencesCount: number;
  };
  unscheduledTasks?: UnscheduledTask[];
  tasksToSchedule?: UnscheduledTask[];
}

export interface FloatingState {
  block: TimelineBlock;
  sourceDate: string;
  targetDate: string;
  targetHour: number;
  targetMinute: number;
  durationMinutes: number;
}

export interface WeekDayItem {
  name: string;
  dayNum: number;
  dateStr: string;
  isToday: boolean;
  isSelected: boolean;
}

export const HOUR_HEIGHT = 60;

export function formatMinutes(min: number): string {
  const norm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatHourLabel(h: number): string {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

export function computeWeekDays(selectedDate: string): {
  weekStartKey: string;
  days: WeekDayItem[];
} {
  const cur = parseLocalDateOnly(selectedDate);
  const dayOfWeek = (cur.getDay() + 6) % 7; // Monday = 0
  const monday = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() - dayOfWeek, 12, 0, 0, 0);
  const weekStartKey = formatLocalDateOnly(monday);
  const todayStr = formatLocalDateOnly();
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const days: WeekDayItem[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i, 12, 0, 0, 0);
    const dateStr = formatLocalDateOnly(d);
    days.push({
      name: dayNames[i],
      dayNum: d.getDate(),
      dateStr,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    });
  }

  return { weekStartKey, days };
}

export function shiftLocalDate(dateStr: string, offsetDays: number): string {
  const base = parseLocalDateOnly(dateStr);
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, 12, 0, 0, 0);
  return formatLocalDateOnly(next);
}

export function isBlockCompleted(block: TimelineBlock): boolean {
  return Boolean(block.actual) || block.variance?.status === 'ON_TRACK';
}
