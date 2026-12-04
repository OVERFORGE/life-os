export interface RecurringRule {
  type: "daily" | "weekly" | "custom";
  interval?: number;
  unit?: "day" | "week";
  daysOfWeek?: number[];
  timesPerDay?: number;
  timesOfDay?: string[];
}

export interface RecurringAwareTask {
  id: string;
  title: string;
  description?: string;
  priority: "high" | "medium" | "low";
  status: "pending" | "in_progress" | "waiting" | "blocked" | "completed";
  dueDate?: string;
  dueTime?: string;
  completedAt?: string;
  estimatedDuration?: number;
  energyCost?: number;
  recurring?: RecurringRule | null;
  recurringParentId?: string | null;
}

export interface RecurringSeriesSummary<T extends RecurringAwareTask> {
  seriesKey: string;
  representative: T;
  allIds: string[];
  completedCount: number;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatRecurringLabel(rule?: RecurringRule | null): string {
  if (!rule) return "";
  const interval = Math.max(1, Number(rule.interval) || 1);
  const tpd = Math.max(1, Number(rule.timesPerDay) || 1);
  const days =
    Array.isArray(rule.daysOfWeek) && rule.daysOfWeek.length > 0
      ? [...rule.daysOfWeek]
          .filter((d) => d >= 0 && d <= 6)
          .sort((a, b) => a - b)
          .map((d) => WEEKDAY_SHORT[d])
          .join(", ")
      : "";

  let base = "";
  if (rule.type === "daily") {
    if (tpd > 1 && interval === 1) {
      return `${tpd}× daily`;
    }
    base = interval === 1 ? "Daily" : `Every ${interval} days`;
  } else if (rule.type === "weekly") {
    const prefix =
      interval === 1
        ? "Weekly"
        : interval === 2
          ? "Biweekly"
          : interval === 3
            ? "Triweekly"
            : `Every ${interval} weeks`;
    base = days ? `${prefix} · ${days}` : prefix;
  } else {
    const unitLabel = rule.unit === "week" ? (interval === 1 ? "week" : "weeks") : interval === 1 ? "day" : "days";
    base = `Every ${interval} ${unitLabel}`;
  }

  if (tpd > 1) {
    return `${base} · ${tpd}×/day`;
  }
  return base;
}

export function getRecurringSeriesKey(task: RecurringAwareTask): string {
  if (task.recurringParentId) {
    return `parent:${task.recurringParentId}`;
  }
  if (task.recurring) {
    return `title:${task.title.trim().toLowerCase()}`;
  }
  return `single:${task.id}`;
}

/**
 * Deduplicates active (non-completed) recurring task instances so a recurring series
 * shows at most one active occurrence in My Tasks / Backlog.
 */
export function deduplicateActiveRecurringTasks<T extends RecurringAwareTask>(
  tasks: T[]
): T[] {
  const bestActiveBySeries = new Map<string, T>();
  const nonRecurringOrCompleted: T[] = [];

  for (const task of tasks) {
    if (task.status === "completed" || (!task.recurring && !task.recurringParentId)) {
      nonRecurringOrCompleted.push(task);
      continue;
    }

    const key = getRecurringSeriesKey(task);
    const existing = bestActiveBySeries.get(key);
    if (!existing) {
      bestActiveBySeries.set(key, task);
      continue;
    }

    // Prefer in_progress over pending, then earliest dueDate
    const existingRank = existing.status === "in_progress" ? 0 : 1;
    const candidateRank = task.status === "in_progress" ? 0 : 1;
    if (candidateRank < existingRank) {
      bestActiveBySeries.set(key, task);
    } else if (candidateRank === existingRank) {
      const dA = existing.dueDate || "9999-12-31";
      const dB = task.dueDate || "9999-12-31";
      if (dB < dA) {
        bestActiveBySeries.set(key, task);
      }
    }
  }

  return [...nonRecurringOrCompleted, ...Array.from(bestActiveBySeries.values())];
}

/**
 * Builds unique recurring series summaries for the Recurring tab CRUD view.
 */
export function buildRecurringSeriesList<T extends RecurringAwareTask>(
  tasks: T[]
): RecurringSeriesSummary<T>[] {
  const groups = new Map<string, T[]>();

  for (const task of tasks) {
    if (!task.recurring && !task.recurringParentId) continue;
    const key = getRecurringSeriesKey(task);
    const list = groups.get(key) || [];
    list.push(task);
    groups.set(key, list);
  }

  const summaries: RecurringSeriesSummary<T>[] = [];
  for (const [seriesKey, items] of groups.entries()) {
    const active = items
      .filter((t) => t.status !== "completed")
      .sort((a, b) => (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31"));
    const completed = items.filter((t) => t.status === "completed");
    const representative = active[0] || completed[0] || items[0];
    if (!representative) continue;

    summaries.push({
      seriesKey,
      representative,
      allIds: items.map((i) => i.id),
      completedCount: completed.length,
    });
  }

  return summaries.sort((a, b) =>
    (a.representative.dueDate || "9999-12-31").localeCompare(
      b.representative.dueDate || "9999-12-31"
    )
  );
}
