/**
 * GoalRoadmapBuilder.ts
 *
 * Single authoritative builder for finite_deliverable GoalProposal drafts.
 * Guarantees Option A roadmap quality:
 *   - 3-4 progressive milestones spaced accurately across the true calendar horizon
 *     (never collapsing 1 week into 1 day).
 *   - 3-4 concrete dated & timed tasks per milestone (~12-16 total tasks),
 *     placed into real collision-free CapacitySlotFinder slots.
 *   - Grounded in upstream web research snippets when provided.
 */

import { cleanLLMResponse } from "../shared/groq";
import { invokeLifeOSChat } from "../shared/langchain/LifeOSChatModel";
import { resolveGroqModel } from "../shared/modelRegistry";
import {
  normalizeGoalMilestones,
  type NormalizedGoalMilestone,
  type NormalizedGoalTaskDraft,
} from "../orchestration/kernel/utils/goalMilestoneNormalizer";
import {
  CapacitySlotFinder,
  assignSlotToDate,
  type CapacitySlotReport,
} from "./CapacitySlotFinder";

export interface BuildFiniteGoalRoadmapInput {
  userId: string;
  title: string;
  description?: string;
  horizon?: string;
  targetCompletionDate?: string | null;
  definitionOfDone?: string | null;
  rawMilestones?: any[];
  researchEvidence?: any;
  capacityReport?: CapacitySlotReport | null;
  startDate?: string;
  model?: string;
  llmComplete?: (prompt: string) => Promise<string>;
}

export interface BuiltFiniteGoalRoadmap {
  title: string;
  description: string;
  horizon: string;
  targetCompletionDate: string;
  definitionOfDone: string | null;
  milestones: NormalizedGoalMilestone[];
  capacitySummary: string | null;
  researchHighlights: string[];
}

function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDaysISO(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}

function diffDaysISO(startStr: string, endStr: string): number {
  const s = new Date(`${startStr}T12:00:00Z`).getTime();
  const e = new Date(`${endStr}T12:00:00Z`).getTime();
  return Math.round((e - s) / 86_400_000);
}

function normalizeHorizonLabel(raw?: string | null, days?: number): string {
  const text = String(raw || "").trim().toLowerCase();
  if (text.includes("1 year") || text.includes("12 month")) return "1 Year";
  if (text.includes("6 month")) return "6 Months";
  if (text.includes("1 month") || text.includes("4 week") || text.includes("30 day")) return "1 Month";
  if (text.includes("3 month") || text.includes("12 week") || text.includes("90 day")) return "3 Months";
  if (typeof days === "number") {
    if (days <= 45) return "1 Month";
    if (days <= 120) return "3 Months";
    if (days <= 240) return "6 Months";
    return "1 Year";
  }
  return "3 Months";
}

function horizonToDays(raw?: string | null): number {
  const text = String(raw || "").trim().toLowerCase();
  if (text.includes("1 year") || text.includes("12 month")) return 365;
  if (text.includes("6 month")) return 180;
  if (text.includes("1 month") || text.includes("4 week") || text.includes("30 day")) return 30;
  if (text.includes("3 month") || text.includes("12 week") || text.includes("90 day")) return 90;
  const monthMatch = text.match(/(\d+)\s*month/);
  if (monthMatch) return Math.min(365, Math.max(14, Number(monthMatch[1]) * 30));
  const weekMatch = text.match(/(\d+)\s*week/);
  if (weekMatch) return Math.min(365, Math.max(14, Number(weekMatch[1]) * 7));
  return 90;
}

function extractResearchSnippets(raw: any): { summaryText: string; highlights: string[] } {
  if (!raw) return { summaryText: "", highlights: [] };
  const items: any[] = [];
  const collect = (node: any) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const el of node) collect(el);
    } else if (typeof node === "object") {
      if (Array.isArray(node.results)) items.push(...node.results);
      else if (Array.isArray(node.items)) items.push(...node.items);
      else if (node.title || node.snippet || node.content) items.push(node);
    }
  };
  collect(raw);

  const highlights: string[] = [];
  const lines: string[] = [];
  for (const it of items.slice(0, 6)) {
    const title = String(it?.title || "").trim();
    const snippet = String(it?.snippet || it?.content || it?.summary || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 260);
    if (title || snippet) {
      lines.push(`- ${title}${snippet ? `: ${snippet}` : ""}`);
      if (title && highlights.length < 3) {
        highlights.push(title.length > 72 ? `${title.slice(0, 69).trim()}…` : title);
      }
    }
  }
  return { summaryText: lines.join("\n"), highlights };
}

function hasValidChronologicalMilestones(
  milestones: NormalizedGoalMilestone[],
  horizonDays: number
): boolean {
  if (milestones.length < 2) return false;
  const totalTasks = milestones.reduce((sum, m) => sum + m.tasks.length, 0);
  if (totalTasks < milestones.length * 2) return false;

  const minGap = horizonDays >= 30 ? 5 : 2;
  let prev = "";
  for (const m of milestones) {
    if (!m.targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(m.targetDate)) return false;
    if (prev && diffDaysISO(prev, m.targetDate) < minGap) return false;
    prev = m.targetDate;
  }
  return true;
}

function buildDeterministicTasksForMilestone(
  ms: NormalizedGoalMilestone,
  windowStart: string,
  windowEnd: string
): NormalizedGoalTaskDraft[] {
  const shortTitle = ms.title.length > 42 ? `${ms.title.slice(0, 39).trim()}…` : ms.title;
  const descClause = ms.description
    ? ms.description.split(/[.;!?]\s/)[0]?.trim()
    : "";

  const templates = [
    `Explore core concepts: ${shortTitle}`,
    descClause && descClause.length <= 68
      ? `Practice: ${descClause}`
      : `Hands-on exercise for ${shortTitle}`,
    `Build mini deliverable & review ${shortTitle}`,
  ];

  const span = Math.max(2, diffDaysISO(windowStart, windowEnd));
  return templates.map((tTitle, idx) => {
    const fraction = templates.length === 1 ? 0.5 : (idx + 0.5) / templates.length;
    const offset = Math.min(span, Math.max(0, Math.round(span * fraction)));
    return {
      title: tTitle,
      dueDate: addDaysISO(windowStart, offset),
      priority: idx === templates.length - 1 ? "high" : "medium",
    };
  });
}

function redistributeMilestoneAndTaskDates(
  milestones: NormalizedGoalMilestone[],
  startDate: string,
  targetCompletionDate: string,
  capacityReport: CapacitySlotReport | null
): NormalizedGoalMilestone[] {
  if (milestones.length === 0) return [];
  const totalDays = Math.max(14, diffDaysISO(startDate, targetCompletionDate));
  const usedDateTimes = new Set<string>();
  const minGap = totalDays >= 30 ? 5 : 2;

  // Step 1: Ensure strictly monotonically increasing milestone targetDates across [startDate .. targetCompletionDate]
  let needsRedistribute = false;
  let prevCheck = startDate;
  for (const m of milestones) {
    if (!m.targetDate || diffDaysISO(prevCheck, m.targetDate) < minGap || diffDaysISO(m.targetDate, targetCompletionDate) < 0) {
      needsRedistribute = true;
      break;
    }
    prevCheck = m.targetDate;
  }

  const fixedMilestones: NormalizedGoalMilestone[] = milestones.map((m, idx) => {
    const ratio = (idx + 1) / milestones.length;
    const distributedDate =
      idx === milestones.length - 1
        ? targetCompletionDate
        : addDaysISO(startDate, Math.max(minGap * (idx + 1), Math.round(totalDays * ratio)));
    return {
      ...m,
      order: idx,
      targetDate: needsRedistribute || !m.targetDate ? distributedDate : m.targetDate,
    };
  });

  // Step 2: Populate & date/time every milestone's tasks inside [windowStart .. ms.targetDate]
  let windowStart = startDate;
  return fixedMilestones.map((ms) => {
    const windowEnd = ms.targetDate || targetCompletionDate;
    const span = Math.max(1, diffDaysISO(windowStart, windowEnd));

    const sourceTasks =
      ms.tasks && ms.tasks.length >= 2
        ? ms.tasks.slice(0, 5)
        : ms.tasks && ms.tasks.length === 1
          ? [
              ...ms.tasks,
              ...buildDeterministicTasksForMilestone(ms, windowStart, windowEnd).slice(1),
            ]
          : buildDeterministicTasksForMilestone(ms, windowStart, windowEnd);

    const hydratedTasks: NormalizedGoalTaskDraft[] = sourceTasks.map((t, tIdx) => {
      let dueDate = t.dueDate;
      const inWindow =
        dueDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(dueDate) &&
        diffDaysISO(windowStart, dueDate) >= 0 &&
        diffDaysISO(dueDate, windowEnd) >= 0;

      if (!inWindow) {
        const frac = (tIdx + 0.35) / sourceTasks.length;
        const offset = Math.min(span, Math.max(0, Math.round(span * frac)));
        dueDate = addDaysISO(windowStart, offset);
      }

      const assigned = assignSlotToDate(
        dueDate!,
        capacityReport,
        usedDateTimes,
        t.estimatedMinutes
      );

      // Prefer explicit valid dueTime only if it doesn't collide with another task in this draft
      let finalDueTime = assigned.dueTime;
      if (t.dueTime && /^\d{1,2}:\d{2}$/.test(t.dueTime)) {
        const [hh, mm] = t.dueTime.split(":");
        const normTime = `${hh.padStart(2, "0")}:${mm}`;
        const key = `${assigned.dueDate}|${normTime}`;
        if (!usedDateTimes.has(key)) {
          usedDateTimes.delete(`${assigned.dueDate}|${assigned.dueTime}`);
          usedDateTimes.add(key);
          finalDueTime = normTime;
        }
      }

      return {
        ...t,
        title: String(t.title || "").trim(),
        dueDate: assigned.dueDate,
        dueTime: finalDueTime,
        estimatedMinutes: assigned.estimatedMinutes,
        priority: t.priority || (tIdx === sourceTasks.length - 1 ? "high" : "medium"),
      };
    });

    // Keep tasks ordered chronologically inside the milestone
    hydratedTasks.sort((a, b) =>
      `${a.dueDate || ""}T${a.dueTime || "00:00"}`.localeCompare(
        `${b.dueDate || ""}T${b.dueTime || "00:00"}`
      )
    );

    const nextWindowStart = addDaysISO(windowEnd, 1);
    windowStart = diffDaysISO(nextWindowStart, targetCompletionDate) >= 0 ? nextWindowStart : windowEnd;

    return {
      ...ms,
      tasks: hydratedTasks,
    };
  });
}

export async function buildGroundedFiniteGoalRoadmap(
  input: BuildFiniteGoalRoadmapInput
): Promise<BuiltFiniteGoalRoadmap> {
  const startDate =
    input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)
      ? input.startDate
      : addDaysISO(toISODate(new Date()), 1);

  const rawTarget =
    input.targetCompletionDate && /^\d{4}-\d{2}-\d{2}$/.test(String(input.targetCompletionDate).slice(0, 10))
      ? String(input.targetCompletionDate).slice(0, 10)
      : null;

  let horizonDays = horizonToDays(input.horizon);
  if (rawTarget) {
    const rawDiff = diffDaysISO(startDate, rawTarget);
    if (rawDiff >= 14 && rawDiff <= 365) {
      horizonDays = rawDiff;
    }
  }

  const targetCompletionDate = addDaysISO(startDate, horizonDays);
  const horizon = normalizeHorizonLabel(input.horizon, horizonDays);

  let capacityReport = input.capacityReport || null;
  if (!capacityReport) {
    try {
      capacityReport = await CapacitySlotFinder.getInstance().findSlots(input.userId, {
        startDate,
        horizonDays: 14,
        sessionDurationMinutes: 60,
        slotsPerDay: 1,
      });
    } catch {
      capacityReport = null;
    }
  }

  const { summaryText: researchText, highlights: researchHighlights } = extractResearchSnippets(
    input.researchEvidence
  );

  const capacitySummary = capacityReport
    ? `${capacityReport.recommendedWeeklyTemplate.reason} (${capacityReport.slots.length} open slots found across the next 2 weeks).`
    : null;

  const existingNormalized = normalizeGoalMilestones(input.rawMilestones);
  let workingMilestones: NormalizedGoalMilestone[] = existingNormalized;

  const alreadyComplete = hasValidChronologicalMilestones(existingNormalized, horizonDays);

  if (!alreadyComplete) {
    const windowSummary = (capacityReport?.freeWindows || [])
      .slice(0, 10)
      .map((w) => `- ${w.dayLabel}: ${w.startTime}–${w.endTime} (${w.availableMinutes}m open, ${w.energyBand} energy)`)
      .join("\n");
    const preferredTime = capacityReport?.recommendedWeeklyTemplate?.preferredTime || "19:00";

    const llmPrompt = `You are designing a single, realistic, execution-ready LifeOS finite goal roadmap.

Goal Title: "${input.title}"
Goal Description: "${input.description || ""}"
Start Date: ${startDate}
Target Completion Date: ${targetCompletionDate} (${horizonDays} days / ${horizon})
Default Preferred Window: ${preferredTime}
${windowSummary ? `\nUser's Real Continuous Open Windows (next 2 weeks):\n${windowSummary}\n` : ""}
${researchText ? `\nGrounded Web Research Topics:\n${researchText}\n` : ""}
${existingNormalized.length > 0 ? `\nInitial Milestone Ideas:\n${existingNormalized.map((m, i) => `${i + 1}. ${m.title}${m.description ? ` — ${m.description}` : ""}`).join("\n")}\n` : ""}

SEMANTIC, ZERO-HARDCODING ROADMAP REQUIREMENTS:
1. Choose the NATURAL number of milestones (between 2 and 6) based on the actual topic complexity, prerequisite graph, and horizon — do NOT force equal gaps if some phases are heavier or lighter.
2. Each milestone targetDate MUST be strictly later than the previous milestone (never collapse 1 week into 1 day).
3. Inside each milestone, include concrete, actionable tasks ordered chronologically inside that milestone's date window.
4. Size EVERY task's estimatedMinutes semantically based on cognitive effort (e.g., 20-30m for reading/setup, 45-60m for focused practice, 90-120m for deep implementation, or 150-180m for heavy builds — split into Part 1 / Part 2 consecutive sessions if no single long free window fits). NEVER make every task a uniform 60 minutes.
5. Output ONLY strict JSON with no markdown fences:
{
  "description": "1-2 crisp sentences",
  "definitionOfDone": "Concrete final outcome",
  "milestones": [
    {
      "title": "Concise phase title",
      "description": "1 crisp sentence",
      "targetDate": "YYYY-MM-DD",
      "tasks": [
        { "title": "Specific action/deliverable", "dueDate": "YYYY-MM-DD", "dueTime": "HH:MM", "estimatedMinutes": 90, "priority": "medium" }
      ]
    }
  ]
}`;

    const canCallLLM =
      Boolean(input.llmComplete) ||
      Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== "mock_key_for_dev");

    if (canCallLLM) {
      try {
        const rawText = input.llmComplete
          ? await input.llmComplete(llmPrompt)
          : await invokeLifeOSChat({
              messages: [{ role: "user", content: llmPrompt }],
              model: input.model || resolveGroqModel(),
              temperature: 0.2,
              maxTokens: 2200,
            });
        const cleaned = cleanLLMResponse(rawText);
        const startIdx = cleaned.indexOf("{");
        const endIdx = cleaned.lastIndexOf("}");
        if (startIdx !== -1 && endIdx > startIdx) {
          const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1));
          const parsedMilestones = normalizeGoalMilestones(parsed?.milestones);
          if (parsedMilestones.length >= 2) {
            workingMilestones = parsedMilestones;
            if (!input.description && typeof parsed?.description === "string" && parsed.description.trim()) {
              input.description = parsed.description.trim();
            }
            if (!input.definitionOfDone && typeof parsed?.definitionOfDone === "string" && parsed.definitionOfDone.trim()) {
              input.definitionOfDone = parsed.definitionOfDone.trim();
            }
          }
        }
      } catch {
        // Fall through to deterministic guardrail hydration below
      }
    }

    if (workingMilestones.length === 0) {
      const fallbackCount = horizonDays <= 21 ? 2 : horizonDays <= 45 ? 3 : 4;
      workingMilestones = normalizeGoalMilestones([
        { title: "Foundations & Setup", description: `Learn core fundamentals for ${input.title}` },
        { title: "Core Skills & Practice", description: `Build hands-on proficiency through guided exercises` },
        { title: "Applied Project", description: `Create a working end-to-end project applying key concepts` },
        { title: "Polish & Evaluation", description: `Review, refine, and complete ${input.title}` },
      ].slice(0, fallbackCount));
    }
  }

  const finalMilestones = redistributeMilestoneAndTaskDates(
    workingMilestones,
    startDate,
    targetCompletionDate,
    capacityReport
  );

  return {
    title: input.title.trim(),
    description: String(input.description || "").trim(),
    horizon,
    targetCompletionDate,
    definitionOfDone: input.definitionOfDone ? String(input.definitionOfDone).trim() : null,
    milestones: finalMilestones,
    capacitySummary,
    researchHighlights,
  };
}
