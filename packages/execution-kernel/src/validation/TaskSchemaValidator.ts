import { getActiveDate } from "../automation/timeUtils";

export type TaskPriority = "low" | "medium" | "high";
export type TaskStatus = "pending" | "completed" | "skipped" | "in_progress" | "waiting" | "blocked";
export type TaskRecurringRule = {
  type: "daily" | "weekly" | "custom";
  interval?: number;
  unit?: "day" | "week";
  daysOfWeek?: number[];
  timesPerDay?: number;
  timesOfDay?: string[];
};

export interface TaskSubtaskInput {
  title: string;
  done: boolean;
}

export interface ValidatedTaskCreateInput {
  title: string;
  description: string;
  dueDate: string;
  dueTime: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  recurring: TaskRecurringRule | null;
  goalId: string | null;
  goalTitle?: string | null;
  parentTaskId: string | null;
  dependencies?: string[];
  reminders: string[];
  metadata: {
    energyCost: number; // 1..5
    estimatedDuration: number; // minutes (1..480)
    energyCostSource?: "USER_EXPLICIT" | "LEARNED_PERSONAL" | "RESEARCH_HEURISTIC" | "LLM_PREDICTED";
    actualEnergyCost?: number | null;
    archetypeKey?: string | null;
  };
  subtasks: TaskSubtaskInput[];
}

export interface ValidatedTaskUpdateInput {
  title?: string;
  description?: string;
  dueDate?: string;
  dueTime?: string | null;
  priority?: TaskPriority;
  status?: TaskStatus;
  recurring?: TaskRecurringRule | null;
  goalId?: string | null;
  dependencies?: string[];
  reminders?: string[];
  metadata?: {
    energyCost?: number;
    estimatedDuration?: number;
    energyCostSource?: "USER_EXPLICIT" | "LEARNED_PERSONAL" | "RESEARCH_HEURISTIC" | "LLM_PREDICTED";
    actualEnergyCost?: number | null;
    archetypeKey?: string | null;
  };
  subtasks?: TaskSubtaskInput[];
}

export interface TaskComplexityTriage {
  effortTier: "TRIVIAL" | "STANDARD" | "DEEP";
  isTrivial: boolean;
  requiresReviewCard: boolean;
  reason: string;
}

const VALID_PRIORITIES = new Set<TaskPriority>(["low", "medium", "high"]);
const VALID_STATUSES = new Set<TaskStatus>(["pending", "completed", "skipped", "in_progress", "waiting", "blocked"]);
const VALID_RECURRING_TYPES = new Set(["daily", "weekly", "custom"]);
const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_ISO_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export function normalizeTaskDate(raw: unknown, timezone?: string, referenceTimeMs?: number): string {
  const refDate = referenceTimeMs ? new Date(referenceTimeMs) : new Date();
  const today = getActiveDate(timezone || "UTC", 4, refDate);
  if (typeof raw !== "string" || !raw.trim()) return today;

  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "today") return today;

  if (lower === "tomorrow") {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  if (lower === "yesterday") {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  if (DATE_ISO_REGEX.test(trimmed)) return trimmed;
  return today;
}

export function normalizeTaskTime(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const formatted = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  return TIME_24H_REGEX.test(formatted) ? formatted : null;
}

export function normalizeEnergyCost(raw: unknown, fallback = 3): number {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  if (num > 5 && num <= 10) {
    // Gracefully map legacy 1-10 callers into 1-5
    return Math.min(5, Math.max(1, Math.ceil(num / 2)));
  }
  return Math.min(5, Math.max(1, Math.round(num)));
}

export function normalizeEstimatedDuration(raw: unknown, fallback = 30): number {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(480, Math.max(1, Math.round(num)));
}

export function normalizeSubtasks(raw: unknown): TaskSubtaskInput[] {
  if (!Array.isArray(raw)) return [];
  const result: TaskSubtaskInput[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      result.push({ title: item.trim().slice(0, 200), done: false });
    } else if (item && typeof item === "object" && typeof (item as any).title === "string" && (item as any).title.trim()) {
      result.push({
        title: (item as any).title.trim().slice(0, 200),
        done: Boolean((item as any).done),
      });
    }
  }
  return result.slice(0, 30);
}

export function normalizeRecurringRule(raw: unknown): TaskRecurringRule | null {
  if (!raw || typeof raw !== "object") return null;
  const type = String((raw as any).type || "").toLowerCase().trim();
  if (!VALID_RECURRING_TYPES.has(type)) return null;
  const rule: TaskRecurringRule = {
    type: type as TaskRecurringRule["type"],
  };
  if ((raw as any).interval !== undefined) {
    const interval = Math.min(365, Math.max(1, Math.round(Number((raw as any).interval) || 1)));
    rule.interval = interval;
  } else if (rule.type === "custom" || rule.type === "weekly") {
    rule.interval = 1;
  }
  const rawUnit = String((raw as any).unit || "").toLowerCase().trim();
  if (rawUnit === "day" || rawUnit === "week") {
    rule.unit = rawUnit;
  } else if (rule.type === "weekly") {
    rule.unit = "week";
  } else {
    rule.unit = "day";
  }
  if ((raw as any).timesPerDay !== undefined) {
    const tpd = Math.min(12, Math.max(1, Math.round(Number((raw as any).timesPerDay) || 1)));
    rule.timesPerDay = tpd;
  }
  if (Array.isArray((raw as any).timesOfDay)) {
    const cleaned = (raw as any).timesOfDay
      .map((t: any) => normalizeTaskTime(t))
      .filter((t: string | null): t is string => Boolean(t));
    if (cleaned.length > 0) {
      rule.timesOfDay = cleaned.slice(0, 12);
    }
  }
  if (Array.isArray((raw as any).daysOfWeek)) {
    rule.daysOfWeek = (raw as any).daysOfWeek
      .map((d: any) => Number(d))
      .filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6);
  }
  return rule;
}

function getLocalMinutesSinceMidnight(timezone: string, referenceTimeMs: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(referenceTimeMs));
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    if (Number.isFinite(h) && Number.isFinite(m)) {
      return h * 60 + m;
    }
  } catch {
    // Fallback
  }
  return null;
}

export function validateAndNormalizeTaskCreate(
  raw: any,
  options?: {
    timezone?: string;
    referenceTimeMs?: number;
    explicitPriorityProvided?: boolean;
  }
): { valid: true; data: ValidatedTaskCreateInput } | { valid: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { valid: false, errors: ["Task payload must be an object."] };
  }

  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) {
    errors.push("Task title is required.");
  } else if (title.length > 200) {
    errors.push("Task title must be 200 characters or fewer.");
  }

  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 2000) : "";
  const timezone = options?.timezone || raw.timezone || "UTC";
  const referenceTimeMs = options?.referenceTimeMs || Date.now();
  const dueDate = normalizeTaskDate(raw.dueDate, timezone, referenceTimeMs);

  let dueTime: string | null = null;
  if (raw.dueTime !== undefined && raw.dueTime !== null && raw.dueTime !== "") {
    dueTime = normalizeTaskTime(raw.dueTime);
    if (!dueTime) {
      errors.push("Target time must be in 24-hour HH:MM format.");
    }
  }

  const rawPriority = typeof raw.priority === "string" ? raw.priority.toLowerCase().trim() : "medium";
  let priority: TaskPriority = VALID_PRIORITIES.has(rawPriority as TaskPriority)
    ? (rawPriority as TaskPriority)
    : "medium";

  const rawStatus = typeof raw.status === "string" ? raw.status.toLowerCase().trim() : "pending";
  const status: TaskStatus = VALID_STATUSES.has(rawStatus as TaskStatus)
    ? (rawStatus as TaskStatus)
    : "pending";

  const rawEnergy = raw.metadata?.energyCost ?? raw.energyCost;
  if (rawEnergy !== undefined && rawEnergy !== null && rawEnergy !== "") {
    const n = Number(rawEnergy);
    if (!Number.isFinite(n) || n < 1 || n > 10) {
      errors.push("Energy cost must be between 1 and 5.");
    }
  }
  const energyCost = normalizeEnergyCost(rawEnergy, 3);

  const rawDuration = raw.metadata?.estimatedDuration ?? raw.estimatedDuration;
  if (rawDuration !== undefined && rawDuration !== null && rawDuration !== "") {
    const d = Number(rawDuration);
    if (!Number.isFinite(d) || d < 1 || d > 480) {
      errors.push("Estimated duration must be between 1 and 480 minutes.");
    }
  }
  const estimatedDuration = normalizeEstimatedDuration(rawDuration, 30);

  // Deadline proximity guardrail: if due within 2 hours today & not trivial/explicitly low, elevate floor priority
  const today = getActiveDate(timezone, 4, new Date(referenceTimeMs));
  if (
    dueDate === today &&
    dueTime &&
    !options?.explicitPriorityProvided &&
    priority === "low" &&
    (energyCost > 2 || estimatedDuration > 30)
  ) {
    const [hh, mm] = dueTime.split(":").map(Number);
    const dueMin = hh * 60 + mm;
    const nowMin = getLocalMinutesSinceMidnight(timezone, referenceTimeMs);
    if (nowMin !== null && dueMin - nowMin >= 0 && dueMin - nowMin <= 120) {
      priority = "medium";
    }
  }

  let goalId: string | null = null;
  if (typeof raw.goalId === "string" && raw.goalId.trim()) {
    if (OBJECT_ID_REGEX.test(raw.goalId.trim())) {
      goalId = raw.goalId.trim();
    } else {
      errors.push("goalId must be a valid identifier.");
    }
  }

  let parentTaskId: string | null = null;
  if (typeof raw.parentTaskId === "string" && raw.parentTaskId.trim()) {
    if (OBJECT_ID_REGEX.test(raw.parentTaskId.trim())) {
      parentTaskId = raw.parentTaskId.trim();
    } else {
      errors.push("parentTaskId must be a valid identifier.");
    }
  }

  const recurring = normalizeRecurringRule(raw.recurring);
  const subtasks = normalizeSubtasks(raw.subtasks);
  const reminders = Array.isArray(raw.reminders)
    ? raw.reminders.filter((r: any) => typeof r === "string" && !isNaN(new Date(r).getTime()))
    : [];

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      title,
      description,
      dueDate,
      dueTime,
      priority,
      status,
      recurring,
      goalId,
      goalTitle: typeof raw.goalTitle === "string" ? raw.goalTitle.trim() : undefined,
      parentTaskId,
      reminders,
      metadata: {
        energyCost,
        estimatedDuration,
      },
      subtasks,
    },
  };
}

export function validateAndNormalizeTaskUpdate(
  raw: any,
  options?: { timezone?: string; referenceTimeMs?: number }
): { valid: true; data: ValidatedTaskUpdateInput } | { valid: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { valid: false, errors: ["Task update payload must be an object."] };
  }

  const data: ValidatedTaskUpdateInput = {};
  const timezone = options?.timezone || raw.timezone || "UTC";
  const referenceTimeMs = options?.referenceTimeMs || Date.now();

  const incomingTitle = raw.newTitle ?? raw.new_title ?? raw.title;
  if (incomingTitle !== undefined) {
    if (typeof incomingTitle !== "string" || !incomingTitle.trim()) {
      errors.push("Task title cannot be empty.");
    } else if (incomingTitle.trim().length > 200) {
      errors.push("Task title must be 200 characters or fewer.");
    } else {
      data.title = incomingTitle.trim();
    }
  }

  if (raw.description !== undefined) {
    data.description = typeof raw.description === "string" ? raw.description.trim().slice(0, 2000) : "";
  }

  if (raw.dueDate !== undefined) {
    data.dueDate = normalizeTaskDate(raw.dueDate, timezone, referenceTimeMs);
  }

  if (raw.dueTime !== undefined) {
    if (raw.dueTime === null || raw.dueTime === "") {
      data.dueTime = null;
    } else {
      const normalizedTime = normalizeTaskTime(raw.dueTime);
      if (!normalizedTime) {
        errors.push("Target time must be in 24-hour HH:MM format.");
      } else {
        data.dueTime = normalizedTime;
      }
    }
  }

  if (raw.priority !== undefined) {
    const p = String(raw.priority).toLowerCase().trim();
    if (!VALID_PRIORITIES.has(p as TaskPriority)) {
      errors.push("Priority must be low, medium, or high.");
    } else {
      data.priority = p as TaskPriority;
    }
  }

  if (raw.status !== undefined) {
    const s = String(raw.status).toLowerCase().trim();
    if (!VALID_STATUSES.has(s as TaskStatus)) {
      errors.push("Invalid task status.");
    } else {
      data.status = s as TaskStatus;
    }
  }

  if (raw.recurring !== undefined) {
    data.recurring = normalizeRecurringRule(raw.recurring);
  }

  if (raw.goalId !== undefined) {
    if (raw.goalId === null || raw.goalId === "") {
      data.goalId = null;
    } else if (typeof raw.goalId === "string" && OBJECT_ID_REGEX.test(raw.goalId.trim())) {
      data.goalId = raw.goalId.trim();
    } else {
      errors.push("goalId must be a valid identifier.");
    }
  }

  if (raw.subtasks !== undefined) {
    data.subtasks = normalizeSubtasks(raw.subtasks);
  }

  const rawEnergy = raw.metadata?.energyCost ?? raw.energyCost;
  const rawDuration = raw.metadata?.estimatedDuration ?? raw.estimatedDuration;
  if (rawEnergy !== undefined || rawDuration !== undefined) {
    data.metadata = {};
    if (rawEnergy !== undefined && rawEnergy !== null && rawEnergy !== "") {
      data.metadata.energyCost = normalizeEnergyCost(rawEnergy, 3);
    }
    if (rawDuration !== undefined && rawDuration !== null && rawDuration !== "") {
      data.metadata.estimatedDuration = normalizeEstimatedDuration(rawDuration, 30);
    }
  }

  if (Array.isArray(raw.reminders)) {
    data.reminders = raw.reminders.filter((r: any) => typeof r === "string" && !isNaN(new Date(r).getTime()));
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, data };
}

/**
 * Evaluates whether a validated task draft is trivial (auto-create immediately)
 * or substantial (requires interactive user review card unless already fully specified).
 *
 * Energy Cost is strictly 1-5:
 * - Trivial: energyCost <= 2 AND estimatedDuration <= 30 AND priority === "low"
 * - Substantial: energyCost > 2 OR estimatedDuration > 30 OR priority !== "low"
 */
export function evaluateTaskTriage(
  data: ValidatedTaskCreateInput,
  options?: { userExplicitlyConfirmedSchema?: boolean }
): TaskComplexityTriage {
  const isTrivial =
    data.metadata.energyCost <= 2 &&
    data.metadata.estimatedDuration <= 30 &&
    data.priority === "low";

  const effortTier: TaskComplexityTriage["effortTier"] =
    data.metadata.energyCost <= 2 ? "TRIVIAL" : data.metadata.energyCost <= 3 ? "STANDARD" : "DEEP";

  if (options?.userExplicitlyConfirmedSchema) {
    return {
      effortTier,
      isTrivial,
      requiresReviewCard: false,
      reason: "User explicitly confirmed task details.",
    };
  }

  if (isTrivial) {
    return {
      effortTier,
      isTrivial: true,
      requiresReviewCard: false,
      reason: "Low-effort routine task (energy <= 2/5, duration <= 30m, low priority) — auto-creating.",
    };
  }

  return {
    effortTier,
    isTrivial: false,
    requiresReviewCard: true,
    reason: "Substantial task (energy > 2/5, duration > 30m, or medium/high priority) — presenting review card.",
  };
}
