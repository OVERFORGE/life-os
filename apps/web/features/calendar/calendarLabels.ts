export type TimelineViewMode = "day" | "week" | "month";

export type CanonicalOccurrenceKind =
  | "WORK_SESSION"
  | "HARD_EVENT"
  | "ROUTINE_BLOCK"
  | "TRANSITION_BUFFER"
  | "EPHEMERAL_PING";

export type CreateItemKind = "TASK" | CanonicalOccurrenceKind;

export interface TimelineBlock {
  blockId: string;
  occurrenceId?: string;
  chronicleId?: string;
  title: string;
  kind: string;
  dateOnly: string;
  status?: string;
  linkedEntity?: {
    entityType: "task" | "goal" | "workout" | "none";
    entityId?: string;
    taskTitle?: string;
  };
  priority?: string;
  isRecurring?: boolean;
  isNonProductiveBuffer?: boolean;
  planned?: {
    startMinute: number;
    endMinute: number;
    durationMinutes: number;
    startIsoUtc: string;
    endIsoUtc: string;
  };
  actual?: {
    startedAtMs: number;
    endedAtMs: number;
    durationMinutes: number;
    interruptionsCount: number;
    completedWorkUnits?: string[];
  };
  variance?: {
    status: string;
    durationDeltaMinutes: number;
    explanation: string;
  };
}

export interface UnscheduledTask {
  id: string;
  title: string;
  priority: string;
  status: string;
  dueDate: string;
  dueTime?: string | null;
  estimatedMinutes?: number;
  isRecurring?: boolean;
}

export function getLinkedTaskId(block: TimelineBlock): string | null {
  if (block.linkedEntity?.entityType === "task" && block.linkedEntity?.entityId) {
    return block.linkedEntity.entityId;
  }
  const occId = block.occurrenceId || block.blockId.replace(/^block_/, "");
  if (occId.startsWith("task_")) {
    return occId.slice(5);
  }
  return null;
}

export function isTaskBlock(block: TimelineBlock): boolean {
  return getLinkedTaskId(block) !== null;
}

export interface DayTimelineProjection {
  userId: string;
  dateOnly: string;
  timezone: string;
  blocks: TimelineBlock[];
  summary: {
    totalPlannedMinutes: number;
    totalActualMinutes: number;
    completedOccurrencesCount: number;
    missedOccurrencesCount: number;
    adHocSessionsCount: number;
  };
}

export interface ConflictPair {
  blockA: TimelineBlock;
  blockB: TimelineBlock;
  overlapStart: number;
}

export interface DraftCreateSelection {
  dateOnly: string;
  startMinute: number;
  durationMinutes: number;
  anchorRect: { x: number; y: number };
}

export interface DragTaskPreview {
  dateOnly: string;
  startMinute: number;
  durationMinutes: number;
}

export interface KindDisplayMeta {
  label: string;
  category: "task" | "event" | "focus" | "routine" | "buffer" | "reminder" | "meeting" | "rest";
  accent: string;
  bg: string;
  border: string;
  hoverBorder: string;
  pillBg: string;
  dot: string;
}

export const KIND_DISPLAY_MAP: Record<string, KindDisplayMeta> = {
  TASK: {
    label: "Task",
    category: "task",
    accent: "#34D399",
    bg: "bg-[#191B1F]/95",
    border: "border-[#2D313A]",
    hoverBorder: "hover:border-[#D98B2B]/50",
    pillBg: "bg-emerald-500/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  HARD_EVENT: {
    label: "Event",
    category: "event",
    accent: "#E29D52",
    bg: "bg-[#201D19]/95",
    border: "border-[#363029]",
    hoverBorder: "hover:border-[#4D443A]",
    pillBg: "bg-white/[0.06] text-stone-300",
    dot: "bg-[#D98B2B]",
  },
  WORK_SESSION: {
    label: "Focus",
    category: "focus",
    accent: "#D98B2B",
    bg: "bg-[#1B1B20]/95",
    border: "border-[#2B2B34]",
    hoverBorder: "hover:border-[#40404D]",
    pillBg: "bg-white/[0.06] text-stone-300",
    dot: "bg-amber-300/90",
  },
  ROUTINE_BLOCK: {
    label: "Routine",
    category: "routine",
    accent: "#6B8E7B",
    bg: "bg-[#171D1A]/95",
    border: "border-[#25312B]",
    hoverBorder: "hover:border-[#374A41]",
    pillBg: "bg-white/[0.06] text-stone-300",
    dot: "bg-[#6B8E7B]",
  },
  TRANSITION_BUFFER: {
    label: "Transit",
    category: "buffer",
    accent: "#7AA2B8",
    bg: "bg-[#15171B]/80",
    border: "border-[#232830]",
    hoverBorder: "hover:border-[#343C48]",
    pillBg: "bg-white/[0.04] text-stone-400",
    dot: "bg-stone-500",
  },
  EPHEMERAL_PING: {
    label: "Reminder",
    category: "reminder",
    accent: "#A79BB8",
    bg: "bg-[#1B1920]/95",
    border: "border-[#2D2A36]",
    hoverBorder: "hover:border-[#433E52]",
    pillBg: "bg-white/[0.06] text-stone-300",
    dot: "bg-[#A79BB8]",
  },
};

export function getKindDisplay(kind: string): KindDisplayMeta {
  const upper = (kind || "").toUpperCase();
  if (KIND_DISPLAY_MAP[upper]) {
    return KIND_DISPLAY_MAP[upper];
  }
  if (upper.includes("SYNC") || upper.includes("MEET") || upper.includes("CALL")) {
    return {
      label: "Meeting",
      category: "meeting",
      accent: "#38BDF8",
      bg: "bg-[#171B20]/95",
      border: "border-[#252E36]",
      hoverBorder: "hover:border-[#384654]",
      pillBg: "bg-white/[0.06] text-stone-300",
      dot: "bg-sky-400",
    };
  }
  if (upper.includes("REST") || upper.includes("RECOVERY") || upper.includes("BREAK")) {
    return {
      label: "Rest",
      category: "rest",
      accent: "#6B8E7B",
      bg: "bg-[#171D1A]/95",
      border: "border-[#25312B]",
      hoverBorder: "hover:border-[#374A41]",
      pillBg: "bg-white/[0.06] text-stone-300",
      dot: "bg-[#6B8E7B]",
    };
  }
  if (upper.includes("HARD") || upper.includes("EVENT")) {
    return KIND_DISPLAY_MAP.HARD_EVENT;
  }
  if (upper.includes("ROUTINE")) {
    return KIND_DISPLAY_MAP.ROUTINE_BLOCK;
  }
  if (upper.includes("BUFFER") || upper.includes("TRANSITION")) {
    return KIND_DISPLAY_MAP.TRANSITION_BUFFER;
  }
  return KIND_DISPLAY_MAP.WORK_SESSION;
}

export const CREATE_KIND_OPTIONS: Array<{
  label: string;
  value: CreateItemKind;
  dot: string;
}> = [
  { label: "Task", value: "TASK", dot: "bg-emerald-400" },
  { label: "Focus", value: "WORK_SESSION", dot: "bg-amber-400" },
  { label: "Event", value: "HARD_EVENT", dot: "bg-[#D98B2B]" },
  { label: "Routine", value: "ROUTINE_BLOCK", dot: "bg-[#6B8E7B]" },
  { label: "Transit", value: "TRANSITION_BUFFER", dot: "bg-stone-500" },
];

// ─── Geometry & Time Helpers ───

export const SNAP_MINUTES = 15;
export const MIN_DURATION_MINUTES = 15;
export const DAY_HOUR_HEIGHT = 60; // 1px = 1min
export const WEEK_HOUR_HEIGHT = 52;
export const HOURS_24 = Array.from({ length: 24 }, (_, i) => i);

export function snapMinutes(rawMin: number, step: number = SNAP_MINUTES): number {
  return Math.round(rawMin / step) * step;
}

export function clampMinutes(min: number, lo: number = 0, hi: number = 1440): number {
  return Math.max(lo, Math.min(hi, min));
}

export function formatHourAxisLabel(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

export function formatCompactTime(min: number): string {
  const norm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function formatTimeRange(startMin: number, endMin: number): string {
  const sNorm = ((startMin % 1440) + 1440) % 1440;
  const eNorm = ((endMin % 1440) + 1440) % 1440;
  const sH = Math.floor(sNorm / 60);
  const sM = sNorm % 60;
  const eH = Math.floor(eNorm / 60);
  const eM = eNorm % 60;
  const sAmPm = sH >= 12 ? "PM" : "AM";
  const eAmPm = eH >= 12 ? "PM" : "AM";
  const sH12 = sH % 12 || 12;
  const eH12 = eH % 12 || 12;

  const sStr = sM === 0 ? `${sH12}` : `${sH12}:${String(sM).padStart(2, "0")}`;
  const eStr = eM === 0 ? `${eH12}` : `${eH12}:${String(eM).padStart(2, "0")}`;

  if (sAmPm === eAmPm) {
    return `${sStr} – ${eStr} ${eAmPm}`;
  }
  return `${sStr} ${sAmPm} – ${eStr} ${eAmPm}`;
}

export function formatDurationCompact(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function minutesToTimeInput(min: number): string {
  const norm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function timeInputToMinutes(timeStr: string): number {
  if (!timeStr) return 540;
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function getTodayDateString(): string {
  const now = new Date();
  const yr = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const da = String(now.getDate()).padStart(2, "0");
  return `${yr}-${mo}-${da}`;
}

export function getWeekDays(referenceDate: string): string[] {
  const [y, m, d] = referenceDate.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = date.getDay();
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(date);
  monday.setDate(date.getDate() + diffToMonday);

  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday);
    cur.setDate(monday.getDate() + i);
    const yr = cur.getFullYear();
    const mo = String(cur.getMonth() + 1).padStart(2, "0");
    const da = String(cur.getDate()).padStart(2, "0");
    days.push(`${yr}-${mo}-${da}`);
  }
  return days;
}

export function getMonthGridDays(
  referenceDate: string
): { dateStr: string; dayNumber: number; isCurrentMonth: boolean }[] {
  const [y, m] = referenceDate.split("-").map(Number);
  const firstOfMonth = new Date(y, m - 1, 1);
  const lastOfMonth = new Date(y, m, 0);
  const dayOfWeek = firstOfMonth.getDay();
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const startGrid = new Date(firstOfMonth);
  startGrid.setDate(firstOfMonth.getDate() + diffToMonday);

  const grid: { dateStr: string; dayNumber: number; isCurrentMonth: boolean }[] = [];
  const cur = new Date(startGrid);

  for (let i = 0; i < 42; i++) {
    const yr = cur.getFullYear();
    const mo = String(cur.getMonth() + 1).padStart(2, "0");
    const da = String(cur.getDate()).padStart(2, "0");
    const dateStr = `${yr}-${mo}-${da}`;
    grid.push({
      dateStr,
      dayNumber: cur.getDate(),
      isCurrentMonth: cur.getMonth() === m - 1,
    });
    if (i >= 27 && cur >= lastOfMonth && cur.getDay() === 0) {
      break;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return grid;
}

export function computeOverlappingLayout(
  blocks: TimelineBlock[]
): Map<string, { col: number; totalCols: number }> {
  const layout = new Map<string, { col: number; totalCols: number }>();
  if (blocks.length === 0) return layout;

  const sorted = [...blocks].sort(
    (a, b) => (a.planned?.startMinute ?? 0) - (b.planned?.startMinute ?? 0)
  );
  const clusters: TimelineBlock[][] = [];
  let currentCluster: TimelineBlock[] = [];
  let clusterEnd = -1;

  for (const block of sorted) {
    const start = block.planned?.startMinute ?? 0;
    const end = block.planned?.endMinute ?? start + (block.planned?.durationMinutes ?? 60);

    if (currentCluster.length === 0 || start < clusterEnd) {
      currentCluster.push(block);
      clusterEnd = Math.max(clusterEnd, end);
    } else {
      clusters.push(currentCluster);
      currentCluster = [block];
      clusterEnd = end;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assigned = new Map<string, number>();

    for (const b of cluster) {
      const s = b.planned?.startMinute ?? 0;
      const e = b.planned?.endMinute ?? s + (b.planned?.durationMinutes ?? 60);
      let placed = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= s) {
          placed = c;
          colEnds[c] = e;
          break;
        }
      }
      if (placed === -1) {
        placed = colEnds.length;
        colEnds.push(e);
      }
      assigned.set(b.blockId, placed);
    }

    const totalCols = Math.max(1, colEnds.length);
    for (const b of cluster) {
      layout.set(b.blockId, { col: assigned.get(b.blockId) ?? 0, totalCols });
    }
  }

  return layout;
}
