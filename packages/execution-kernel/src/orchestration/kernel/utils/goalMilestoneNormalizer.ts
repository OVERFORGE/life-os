import crypto from "node:crypto";

export interface NormalizedGoalTaskDraft {
  title: string;
  description?: string;
  dueDate?: string;
  dueTime?: string;
  estimatedMinutes?: number;
  priority?: "low" | "medium" | "high";
}

export interface NormalizedGoalMilestone {
  milestoneId: string;
  title: string;
  description?: string;
  targetDate?: string;
  targetTime?: string;
  completed: boolean;
  linkedTaskId?: string;
  linkedTaskIds: string[];
  order: number;
  tasks: NormalizedGoalTaskDraft[];
}

const PLACEHOLDER_TITLE_RE = /^(milestone|step|phase)\s*\d+$/i;

function deriveTitleFromDescription(description: string): string {
  const cleaned = description
    .replace(/\s+/g, " ")
    .replace(/^[-•*]\s*/, "")
    .trim();
  if (!cleaned) return "";
  // Split at first sentence or parenthetical/colon boundary for a crisp title
  const firstClause = cleaned.split(/[.;!?]\s|\s*\(/)[0]?.trim() || cleaned;
  if (firstClause.length <= 72) return firstClause;
  const truncated = firstClause.slice(0, 69);
  const lastSpace = truncated.lastIndexOf(" ");
  return `${(lastSpace > 24 ? truncated.slice(0, lastSpace) : truncated).trim()}…`;
}

function normalizeDateString(raw: unknown): string | undefined {
  if (!raw) return undefined;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return undefined;
}

/**
 * Normalizes LLM-emitted milestone structures (including `{ date, description }`
 * variants) into canonical LifeOS milestone objects with meaningful titles,
 * targetDates, and optional nested task drafts.
 */
export function normalizeGoalMilestones(rawMilestones: unknown): NormalizedGoalMilestone[] {
  if (!Array.isArray(rawMilestones)) return [];

  const result: NormalizedGoalMilestone[] = [];
  for (let idx = 0; idx < rawMilestones.length; idx++) {
    const m = rawMilestones[idx];
    if (!m || typeof m !== "object") continue;

    const rawDesc = typeof (m as any).description === "string" ? (m as any).description.trim() : "";
    const rawTitle =
      typeof (m as any).title === "string"
        ? (m as any).title.trim()
        : typeof (m as any).name === "string"
          ? (m as any).name.trim()
          : "";

    let finalTitle = rawTitle;
    if ((!finalTitle || PLACEHOLDER_TITLE_RE.test(finalTitle)) && rawDesc) {
      finalTitle = deriveTitleFromDescription(rawDesc);
    }
    if (!finalTitle) {
      finalTitle = `Milestone ${idx + 1}`;
    }

    const targetDate = normalizeDateString(
      (m as any).targetDate ?? (m as any).date ?? (m as any).dueDate ?? (m as any).deadline
    );
    const targetTime =
      typeof (m as any).targetTime === "string" && (m as any).targetTime.trim()
        ? (m as any).targetTime.trim()
        : undefined;

    const rawTasks = Array.isArray((m as any).tasks)
      ? (m as any).tasks
      : Array.isArray((m as any).subtasks)
        ? (m as any).subtasks
        : [];
    const tasks: NormalizedGoalTaskDraft[] = rawTasks
      .filter((t: any) => t && (typeof t === "string" ? t.trim() : typeof t.title === "string" && t.title.trim()))
      .map((t: any) => {
        if (typeof t === "string") {
          return { title: t.trim() };
        }
        return {
          title: String(t.title).trim(),
          description: typeof t.description === "string" && t.description.trim() ? t.description.trim() : undefined,
          dueDate: normalizeDateString(t.dueDate ?? t.date),
          dueTime: typeof t.dueTime === "string" && t.dueTime.trim() ? t.dueTime.trim() : undefined,
          estimatedMinutes:
            Number.isFinite(Number(t.estimatedMinutes ?? t.estimatedDuration))
              ? Number(t.estimatedMinutes ?? t.estimatedDuration)
              : undefined,
          priority: ["low", "medium", "high"].includes(t.priority) ? t.priority : undefined,
        };
      });

    result.push({
      milestoneId:
        typeof (m as any).milestoneId === "string" && (m as any).milestoneId.trim()
          ? (m as any).milestoneId.trim()
          : `ms_${crypto.randomUUID().slice(0, 8)}`,
      title: finalTitle,
      description: rawDesc && rawDesc !== finalTitle ? rawDesc : undefined,
      targetDate,
      targetTime,
      completed: Boolean((m as any).completed),
      linkedTaskId: typeof (m as any).linkedTaskId === "string" ? (m as any).linkedTaskId : undefined,
      linkedTaskIds: Array.isArray((m as any).linkedTaskIds) ? (m as any).linkedTaskIds : [],
      order: typeof (m as any).order === "number" ? (m as any).order : idx,
      tasks,
    });
  }
  return result;
}
