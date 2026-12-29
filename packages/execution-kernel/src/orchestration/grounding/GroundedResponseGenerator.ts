import { KernelExecutionResult, DOMAIN_CAPABILITIES } from "../contracts/ActionProposalContracts";
import { SemanticTurn, EntityResolutionEvidence } from "../contracts/SemanticTurnContracts";
import { ObjectiveOutcomeStatus } from "../contracts/WorkflowExecutionContracts";
import {
  cleanLLMResponse,
  StreamInterruptedError,
  isAbortError,
  createAbortError,
} from "../../shared/groq";
import { invokeLifeOSChat, streamLifeOSChat } from "../../shared/langchain/LifeOSChatModel";
import { resolveGroqModel } from "../../shared/modelRegistry";
import { ExecutionEvidencePackage, buildExecutionEvidencePackage } from "./EvidencePackageBuilder";
import { isInternalTechnicalError, sanitizeAssistantOutputText, translateErrorForUser } from "./UserSafeErrorTranslator";

export { buildExecutionEvidencePackage };
export type { ExecutionEvidencePackage };

export interface GroundedResponseOptions {
  userMessage?: string;
  conversationalSummary?: string;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch (_) {
    return String(dateStr);
  }
}

function getHumanFileType(mimeType?: string, name?: string): string {
  const ext = (name || "").split(".").pop()?.toLowerCase();
  if (mimeType === "application/pdf" || ext === "pdf") return "PDF Document";
  if (mimeType?.includes("spreadsheet") || ext === "xlsx" || ext === "csv") return "Spreadsheet";
  if (mimeType?.includes("document") || ext === "docx" || ext === "doc") return "Document";
  if (mimeType?.includes("presentation") || ext === "pptx") return "Presentation";
  if (mimeType?.includes("folder")) return "Folder";
  if (mimeType?.startsWith("image/") || ["png", "jpg", "jpeg", "webp"].includes(ext || "")) return "Image";
  if (mimeType?.startsWith("video/") || ["mp4", "mov", "avi"].includes(ext || "")) return "Video";
  if (mimeType?.startsWith("audio/") || ["mp3", "wav"].includes(ext || "")) return "Audio";
  if (ext === "ipynb") return "Jupyter Notebook";
  if (ext) return `${ext.toUpperCase()} File`;
  return "File";
}

/**
 * GroundedResponseGenerator
 * 
 * Invariant S-7 / Phase 5: Strictly grounded first-person executive communication.
 * Zero internal technical jargon ("taskId", "validation failed", "adapter"),
 * zero third-person LLM prompt leakage ("User wants...").
 */
export class GroundedResponseGenerator {
  private static instance: GroundedResponseGenerator;

  static getInstance(): GroundedResponseGenerator {
    if (!GroundedResponseGenerator.instance) {
      GroundedResponseGenerator.instance = new GroundedResponseGenerator();
    }
    return GroundedResponseGenerator.instance;
  }

  /**
   * Canonical Stage 2 Synthesis Pathway (Single Source of Truth).
   * Receives strictly sanitized, allowlisted ExecutionEvidencePackage data and produces
   * a grounded user-facing answer without fabricating unavailable records.
   */
  async synthesizeFromEvidence(
    evidencePackage: ExecutionEvidencePackage,
    options?: {
      llmComplete?: (prompt: string) => Promise<string>;
      llmStream?: (prompt: string, onDelta: (delta: string) => void | Promise<void>) => Promise<string>;
      onDelta?: (delta: string) => void | Promise<void>;
      signal?: AbortSignal;
      runnableConfig?: any;
      interactionChannel?: "text" | "voice";
      voiceTurnContext?: {
        wasInterrupted?: boolean;
        spokenPrefix?: string;
        unspokenRemainder?: string;
        sessionState?: "active" | "interrupted" | "holding";
      };
    }
  ): Promise<string> {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const humanCoverageMap: Record<string, string> = {
      READ_EMPTY: "No matching records found",
      PARTIAL_RESULT: "Partial results available",
      CAPABILITY_EXECUTION_FAILED: "Temporarily unavailable",
      AUTHORIZATION_OR_VALIDATION_FAILED: "Could not access right now",
      FULL_RESULT: "Records retrieved",
      COMPLETE: "Records retrieved",
    };
    const sourceLabelMap: Record<string, string> = {
      "lifeos.research.web_search": "Web Research",
      "lifeos.research.fetch_url": "Webpage & Repository Analysis",
      "lifeos.planning.find_capacity_slots": "Available Time Slots",
      "lifeos.goals.query": "Active Goals",
      "lifeos.tasks.query": "Existing Tasks",
      "lifeos.schedule.query_occurrences": "Schedule",
      "lifeos.daily_logs.query_range": "Daily Logs",
      "lifeos.telemetry.query_state_history": "Energy & Mental State History",
      "lifeos.memory.search": "Remembered Context",
    };
    const promptItems = evidencePackage.items.map((item) => {
      const {
        coverageStatus,
        stepId: _stepId,
        provenance: _provenance,
        capabilityURN,
        operationKind: _operationKind,
        ...rest
      } = item as any;
      return {
        ...rest,
        source: sourceLabelMap[String(capabilityURN)] || String(capabilityURN || "LifeOS").replace(/^lifeos\./, "").replace(/[._]/g, " "),
        statusSummary: humanCoverageMap[String(coverageStatus)] || "Retrieved",
      };
    });

    const prompt = `You are Aven, the user's grounded personal execution assistant.
Answer the user's objective strictly using the sanitized information below.

User Objective: "${evidencePackage.objective}"
Current Local Clock (authoritative NOW): ${JSON.stringify(evidencePackage.temporalContext || {})}
${evidencePackage.tailoredContextSummary ? `World Context:\n${evidencePackage.tailoredContextSummary}\n` : ""}
Retrieved Information (note: "Available Time Slots" are SUGGESTED FUTURE windows — NEVER confuse them with the current local clock time; "Existing Tasks" are tasks ALREADY in the user's list):
${JSON.stringify(promptItems, null, 2)}
${evidencePackage.limitations.length > 0 ? `\nNotes:\n- ${evidencePackage.limitations.join("\n- ")}\n` : ""}

STRICT GROUNDING RULES:
1. Cite ONLY records, counts, dates, statuses, and fields explicitly present above.
2. If a source indicates "No matching records found", state clearly and warmly that nothing matched for that range — never invent tasks, mood scores, logs, memories, or events.
3. If a source indicates "Partial results available" or "Temporarily unavailable", disclose that calmly in plain English without technical terms.
4. NEVER output internal field names, enum codes, URNs, internal step IDs, bracketed step references, or meta-phrases like "coverageStatus", "READ_EMPTY", "PARTIAL_RESULT", "Execution Evidence Package", or "based on the evidence you provided". Speak naturally as Aven.
5. Treat "lifeos.memory.search" items as historical remembered context, NOT live state. If a remembered belief conflicts with live records from "lifeos.tasks.query", "lifeos.goals.query", "lifeos.schedule.query_occurrences", "lifeos.daily_logs.query_range", or "lifeos.telemetry.query_state_history", treat the live record as authoritative and note the difference calmly.
6. Present ONLY active, non-superseded remembered facts as current truth—never present superseded or expired memories as active. Surface disputed conflicts or stale/low-confidence caveats transparently.
7. EDITORIAL FORMATTING: ${options?.interactionChannel === "voice"
  ? "This is a live VOICE response. Speak in warm, crisp, natural spoken sentences (no markdown headers, no bullet points, no bold syntax, no tables). Lead immediately with the direct answer so the first clause can be spoken right away."
  : "Write in warm, calm, clear prose inspired by Claude. When summarizing broad or multi-topic information, open with a brief framing sentence, then organize into clean markdown sections (## or ###) with concise bullet points and **bold lead-ins** only where natural. Avoid stiff database-report labels or dumping unrelated telemetry unless asked. NEVER emit raw HTML tags like <br>, <b>, or <ul> inside Markdown tables — use concise semicolon-separated items or bullets below the table."}
8. SCHEDULE PRIORITIES: Treat "TRANSITION_BUFFER" or "TRANSIT" blocks (e.g., commute, driving between places) strictly as passive travel/buffer windows for timing context—NEVER frame them as productive work, actionable achievements, or top priorities.${options?.voiceTurnContext?.wasInterrupted ? `\n9. VOICE INTERRUPTION CONTEXT: The user interrupted your previous reply. Already spoken: "${options.voiceTurnContext.spokenPrefix || ""}". Unspoken remainder: "${options.voiceTurnContext.unspokenRemainder || ""}". Respond naturally to their interruption.` : ""}`;

    let emittedAny = false;
    try {
      let rawText = "";
      if (options?.llmStream) {
        rawText = await options.llmStream(prompt, async (delta) => {
          if (delta) {
            emittedAny = true;
            await options.onDelta?.(delta);
          }
        });
      } else if (options?.llmComplete) {
        rawText = await options.llmComplete(prompt);
        const cleanedProvided = cleanLLMResponse(rawText).trim();
        if (cleanedProvided.length >= 20) {
          if (options.onDelta) {
            emittedAny = true;
            await options.onDelta(cleanedProvided);
          }
          return cleanedProvided;
        }
      } else if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== "mock_key_for_dev") {
        if (options?.onDelta) {
          rawText = await streamLifeOSChat({
            messages: [{ role: "user", content: prompt }],
            model: resolveGroqModel(),
            temperature: 0.2,
            maxTokens: 3200,
            signal: options.signal,
            config: options.runnableConfig,
            onDelta: async (delta) => {
              if (delta) {
                emittedAny = true;
                await options.onDelta?.(delta);
              }
            },
          });
        } else {
          rawText = await invokeLifeOSChat({
            messages: [{ role: "user", content: prompt }],
            model: resolveGroqModel(),
            temperature: 0.2,
            maxTokens: 3200,
            signal: options?.signal,
            config: options?.runnableConfig,
          });
        }
      }
      const cleaned = sanitizeAssistantOutputText(cleanLLMResponse(rawText).trim());
      if (cleaned.length >= 20) {
        return cleaned;
      }
    } catch (err: any) {
      if (isAbortError(err) || options?.signal?.aborted) {
        throw createAbortError();
      }
      if (err instanceof StreamInterruptedError || emittedAny) {
        throw err instanceof StreamInterruptedError ? err : new StreamInterruptedError("", err);
      }
      // Deterministic grounded fallback below when zero tokens were emitted
    }

    let fallbackText = "";
    if (evidencePackage.items.length === 0) {
      fallbackText = "I checked your available LifeOS sources, but no capability results were returned for this request.";
      await options?.onDelta?.(fallbackText);
      return fallbackText;
    }

    const lines: string[] = [];
    for (const item of evidencePackage.items) {
      if (item.coverageStatus === "READ_EMPTY") {
        lines.push(`- **${item.capabilityURN}**: No matching records found${item.limitation ? ` (${item.limitation})` : ""}.`);
      } else if (item.coverageStatus === "CAPABILITY_EXECUTION_FAILED" || item.coverageStatus === "AUTHORIZATION_OR_VALIDATION_FAILED") {
        lines.push(`- **${item.capabilityURN}**: Could not retrieve data (${item.limitation || item.executionStatus}).`);
      } else {
        const previewItems = Array.isArray(item.allowlistedSummary?.items)
          ? item.allowlistedSummary.items
          : Array.isArray(item.allowlistedSummary?.messages)
            ? item.allowlistedSummary.messages
            : null;
        if (previewItems && previewItems.length > 0) {
          if (item.capabilityURN === "lifeos.memory.search") {
            const memNotes = previewItems
              .slice(0, 5)
              .map((m: any) => {
                const label = m.summary || m.content || "memory";
                const tags: string[] = [];
                if (m.isDisputed) tags.push("disputed");
                if (m.isStale) tags.push("stale");
                if (typeof m.confidence === "number" && m.confidence < 0.6) tags.push("low confidence");
                return tags.length > 0 ? `${label} (${tags.join(", ")})` : label;
              })
              .join("; ");
            lines.push(`- **Remembered Context**: ${memNotes}.`);
          } else {
            const labels = previewItems
              .slice(0, 5)
              .map((r: any) => r.title || r.name || r.subject || r.date || r.id || "entry")
              .join(", ");
            const extra = item.totalCount && item.totalCount > 5 ? ` (showing top 5 of ${item.totalCount})` : "";
            lines.push(`- **${item.capabilityURN}**: Found ${item.returnedCount ?? previewItems.length} record(s)${extra}: ${labels}.`);
          }
        } else {
          lines.push(`- **${item.capabilityURN}**: Retrieved ${item.returnedCount ?? 1} result(s).`);
        }
        if (item.coverageStatus === "PARTIAL_RESULT" && item.limitation) {
          lines.push(`  Note: ${item.limitation}`);
        }
      }
    }

    fallbackText = lines.join("\n");
    if (!emittedAny && fallbackText) {
      await options?.onDelta?.(fallbackText);
    }
    return fallbackText;
  }

  formatWorkflowOutcome(
    status: ObjectiveOutcomeStatus,
    details?: { path?: string; bytes?: number; emailCount?: number; reason?: string }
  ): string {
    switch (status) {
      case "GOAL_ACHIEVED_AND_VERIFIED": {
        const path = details?.path || "file";
        const bytes = details?.bytes !== undefined ? ` (verified ${details.bytes.toLocaleString()} bytes on disk)` : "";
        const count = details?.emailCount;
        return count !== undefined
          ? `Saved approved output to ${path}${bytes}, synthesized from ${count} retrieved record(s).`
          : `Completed and verified workflow output at ${path}${bytes}.`;
      }
      case "OBJECTIVE_UNMET_EMPTY_SOURCE":
        return details?.reason || `The required upstream source query returned no matching records to complete this action.`;
      case "OBJECTIVE_UNMET_INSUFFICIENT_SYNTHESIS":
        return `The synthesized summary was incomplete or insufficient to satisfy the objective.`;
      case "OBJECTIVE_UNREALIZABLE":
        return details?.reason || `The requested objective is unrealizable with available evidence or tools.`;
      case "OBJECTIVE_UNMET":
        return details?.reason || `The requested objective could not be verified or achieved.`;
      case "OBJECTIVE_PARTIALLY_ACHIEVED":
      case "PARTIAL_COMPLETION":
        return details?.reason || `The workflow partially completed some steps, but remaining actions could not be finished.`;
      case "REQUIRES_USER_ACTION":
        return details?.reason || `This objective requires your explicit input or approval before proceeding.`;
      case "AMBIGUOUS_EXTERNAL_STATE":
      case "AMBIGUOUS_EXTERNAL_MUTATION":
        return `The operation encountered a timeout or ambiguous network state during external dispatch. To prevent duplicate execution, this action was not automatically retried.`;
      case "BUDGET_EXHAUSTED":
        return `Reached maximum step budget without completing the objective.`;
      case "EXECUTION_ABORTED":
      default:
        return details?.reason || `The requested objective could not be verified.`;
    }
  }

  generateResponse(
    turn: SemanticTurn,
    results: KernelExecutionResult[],
    options?: GroundedResponseOptions,
    evidence?: EntityResolutionEvidence[]
  ): string {
    // 1. If turn requires clarification, return clarification question
    if (turn.clarification?.required && turn.clarification.questionToUser) {
      return turn.clarification.questionToUser;
    }

    // 2. If user cancelled or dismissed
    if (turn.primaryClassification === "CANCEL_OR_DISMISS") {
      return "Understood. I've cancelled that.";
    }

    // 3. If no operations were requested (casual dialogue or informational)
    if (results.length === 0) {
      // Strip any accidental third-person prefix or internal action identifiers from conversationalSummary
      const summary = turn.conversationalSummary || "";
      if (
        summary.startsWith("User wants") ||
        summary.startsWith("The user") ||
        summary.startsWith("User ") ||
        summary.includes("_") ||
        summary.includes("create_") ||
        summary.startsWith("Continuing ") ||
        summary.startsWith("Confirmed ")
      ) {
        return "I understand. How else can I assist you?";
      }
      return summary || "I understand. How else can I assist you?";
    }

    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r.success);

    const successSentences: string[] = [];
    const createdTasks = successes.filter((r) => r.actionType === "create_task");
    const otherSuccesses = successes.filter((r) => r.actionType !== "create_task");

    if (createdTasks.length >= 2) {
      const rows = createdTasks
        .map((r) => {
          const d = r.data || {};
          const title = String(r.targetEntity?.displayName || d.taskTitle || d.title || d.task?.title || "Task").replace(/\|/g, "-");
          const date = d.dueDate || d.task?.dueDate || "—";
          const time = d.dueTime || d.task?.dueTime || "—";
          const dur = d.metadata?.estimatedDuration || d.task?.metadata?.estimatedDuration;
          const durStr = dur ? `~${dur}m` : "—";
          const prio = d.priority || d.task?.priority || "medium";
          return `| **${title}** | ${date} | ${time} | ${durStr} | ${prio} |`;
        })
        .join("\n");
      successSentences.push(
        `### Added ${createdTasks.length} Tasks\n\n| Task | Date | Time | Duration | Priority |\n| :--- | :---: | :---: | :---: | :---: |\n${rows}`
      );
      for (const r of otherSuccesses) {
        successSentences.push(this.formatSuccess(r));
      }
    } else {
      for (const r of successes) {
        successSentences.push(this.formatSuccess(r));
      }
    }

    const failureSentences: string[] = [];
    for (const r of failures) {
      failureSentences.push(this.formatFailure(r));
    }

    // Case A: All succeeded
    if (failures.length === 0) {
      return successSentences.join(" ");
    }

    // Case B: All failed
    if (successes.length === 0) {
      return failureSentences.join(" ");
    }

    // Case C: Mixed outcome
    return `${successSentences.join(" ")} However, ${failureSentences.join(" ")}`;
  }

  private formatSuccess(result: KernelExecutionResult): string {
    const { actionType, data } = result;
    const cap = DOMAIN_CAPABILITIES[actionType];

    switch (actionType) {
      case "create_task": {
        const title = result.targetEntity?.displayName || data?.taskTitle || data?.title || data?.task?.title || "task";
        const dueDate = data?.dueDate || data?.task?.dueDate;
        const dueTime = data?.dueTime || data?.task?.dueTime;
        const prio = data?.priority || data?.task?.priority;
        const durationMode = data?.durationMode || data?.metadata?.durationMode || data?.task?.metadata?.durationMode;
        const isOpenEnded = durationMode === "OPEN_ENDED";
        const dur = isOpenEnded ? null : (data?.metadata?.estimatedDuration || data?.task?.metadata?.estimatedDuration);
        if (isOpenEnded) {
          const startNote = data?.startNow || data?.metadata?.startNow ? "Started" : "Added";
          return `${startNote} "${title}" — tracking live until you tell me you're done.`;
        }
        const due = dueDate ? ` for ${dueDate}` : "";
        const time = dueTime ? ` at ${dueTime}` : "";
        const extras: string[] = [];
        if (prio) extras.push(`${prio} priority`);
        if (dur) extras.push(`~${dur} min`);
        const extraStr = extras.length > 0 ? ` (${extras.join(", ")})` : "";
        return `Added "${title}"${due}${time}${extraStr}.`;
      }

      case "complete_task": {
        const title = result.targetEntity?.displayName || data?.task?.title || data?.taskTitle || data?.title || "Task";
        return `Marked "${title}" as complete.`;
      }

      case "adjust_task_priority": {
        const title = result.targetEntity?.displayName || data?.taskTitle || data?.title || data?.task?.title || "task";
        const prio = data?.priority || data?.task?.priority || "high";
        return `I've updated the priority of "${title}" to ${prio}.`;
      }

      case "update_task": {
        const title = data?.task?.title || data?.taskTitle || data?.title || result.targetEntity?.displayName || "task";
        return `Updated task "${title}".`;
      }

      case "reschedule_task": {
        const title = result.targetEntity?.displayName || data?.task?.title || data?.title || "task";
        const due = data?.dueDate || data?.task?.dueDate || "";
        return `Rescheduled "${title}" for ${due}.`;
      }

      case "delete_task": {
        const title = result.targetEntity?.displayName || data?.title || data?.task?.title;
        return title ? `Deleted task "${title}".` : "Deleted that task.";
      }

      case "delete_goal": {
        const title = result.targetEntity?.displayName || data?.title || data?.goal?.title;
        return title ? `Deleted the goal: "${title}".` : "Deleted that goal.";
      }

      case "update_goal": {
        const title = result.targetEntity?.displayName || data?.title || data?.goal?.title || "goal";
        return `Updated "${title}".`;
      }

      case "start_execution": {
        const title = result.targetEntity?.displayName || data?.title || "session";
        return `Started focus session for "${title}".`;
      }

      case "pause_execution": {
        return `Paused your current session.`;
      }

      case "defer_execution": {
        return `Deferred that block for later.`;
      }

      case "log_meal": {
        const desc = data?.description || data?.meal?.name || "your meal";
        const cals = data?.dailyTotals?.calories || data?.calories || data?.macros?.calories;
        const calStr = cals ? ` (${cals} kcal)` : "";
        return `Logged ${desc}${calStr}.`;
      }

      case "log_workout": {
        const name = data?.name || data?.workoutType || "workout";
        return `Logged your workout: "${name}".`;
      }

      case "modify_workout": {
        const name = data?.workout?.name || data?.name || "workout";
        return `Updated your workout: "${name}".`;
      }

      case "update_weight": {
        const weight = data?.weight || data?.data?.weight;
        return `Recorded your weight: ${weight} kg.`;
      }

      case "record_mental_estimate": {
        const parts: string[] = [];
        if (data?.energy !== undefined) parts.push(`Energy: ${data.energy}/10`);
        if (data?.stress !== undefined) parts.push(`Stress: ${data.stress}/10`);
        if (data?.mood !== undefined) parts.push(`Mood: ${data.mood}/10`);
        const metricsStr = parts.length > 0 ? ` (${parts.join(", ")})` : "";
        return `Recorded your mental state check-in${metricsStr}.`;
      }

      case "log_activity": {
        const act = data?.activityType || "activity";
        return `Logged activity: ${act}.`;
      }

      case "log_signal": {
        const sigKey = String(data?.signalKey || "signal").replace(/^custom\./, "").replace(/[._]/g, " ");
        return `Logged ${sigKey} for today — your habit consistency and load have been updated.`;
      }

      case "propose_goal":
      case "revise_goal_proposal": {
        // Safely unwrap both ReviseGoalProposalAdapter ({ proposal }) and handleConfirmGoal ({ data: { proposal } }) shapes
        const proposal =
          data?.proposal ||
          data?.data?.proposal ||
          (data && typeof data === "object" && (data.title || data.signals || data.milestones) ? data : null);
        const isRevision = result.actionType === "revise_goal_proposal";
        const rawTitle = typeof proposal?.title === "string" ? proposal.title.trim() : "";
        const isHabit =
          proposal?.nature === "habitual_cadence" ||
          (!Array.isArray(proposal?.milestones) || proposal.milestones.length === 0);

        // Never render broken "Untitled" / empty fake drafts
        if (!rawTitle) {
          return "I couldn't load that draft cleanly — tell me the habit or goal details you want and I'll draft it fresh.";
        }
        const title = rawTitle;

        const formatSignalName = (key: string) => {
          const map: Record<string, string> = {
            "mental.energy": "Mental Energy",
            "mental.focus": "Focus Quality",
            "mental.mood": "Mood Rating",
            "mental.stress": "Stress Level",
            "mental.anxiety": "Anxiety Resilience",
            "physical.gym": "Gym & Resistance",
            "physical.steps": "Daily Steps",
            "physical.calories": "Calories",
            "physical.bodyFeeling": "Physical Readiness",
            "work.deepWorkHours": "Deep Work Hours",
            "work.coded": "Coding Session",
            "work.studied": "Study Session",
            "intellect.reading": "Pages Read",
            "sleep.hours": "Sleep Duration",
            "sleep.quality": "Sleep Quality",
            "health.hydration": "Daily Hydration",
            "health.meditation": "Mindfulness Session",
            "habits.noFap": "Clean Streak",
            "habits.socialMediaOveruse": "Low Social Media",
            "habits.junkFood.had": "Avoided Junk Food",
          };
          return map[key] || key.replace(/^custom\./, "").replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        };

        if (!isHabit && Array.isArray(proposal?.milestones) && proposal.milestones.length > 0) {
          const header = isRevision ? `### Updated Goal Draft — ${title}` : `### Goal Draft — ${title}`;
          const metaParts: string[] = [];
          if (proposal?.targetCompletionDate) metaParts.push(`**Target:** ${proposal.targetCompletionDate}`);
          if (proposal?.horizon) metaParts.push(`**Horizon:** ${proposal.horizon}`);
          const tableRows = proposal.milestones.map((m: any, i: number) => {
            const tCount = Array.isArray(m.tasks) ? m.tasks.length : 0;
            return `| ${i + 1} | **${m.title}** | ${m.targetDate || "—"} | ${tCount > 0 ? `${tCount} scheduled` : "—"} |`;
          }).join("\n");
          const taskDetails = proposal.milestones
            .filter((m: any) => Array.isArray(m.tasks) && m.tasks.length > 0)
            .map((m: any, i: number) =>
              `**${i + 1}. ${m.title}**\n` +
              m.tasks.map((t: any) => {
                const slotParts: string[] = [];
                if (t.dueDate) slotParts.push(t.dueDate);
                if (t.dueTime) slotParts.push(t.dueTime);
                const dur = Number(t.estimatedMinutes) > 0 ? ` (${t.estimatedMinutes}m)` : "";
                const slotLabel = slotParts.length > 0 ? `**${slotParts.join(" · ")}${dur}** — ` : "";
                return `- ${slotLabel}${t.title}`;
              }).join("\n")
            )
            .join("\n\n");
          return `${header}${metaParts.length > 0 ? `\n${metaParts.join(" · ")}` : ""}${proposal?.description ? `\n${proposal.description}` : ""}\n\n| # | Milestone | Target Date | Tasks |\n| :---: | :--- | :---: | :---: |\n${tableRows}${taskDetails ? `\n\n${taskDetails}` : ""}\n\nSay **yes** to activate this goal and add these sessions to your Timeline, or tell me any dates, times, or milestones you'd like to adjust.`;
        }

        const header = isRevision ? `### Updated Habit Draft — ${title}` : `### Habit Draft — ${title}`;
        const signalsList: Array<{ label: string; weight: number; days: number }> = [
          ...(Array.isArray(proposal?.signals)
            ? proposal.signals.map((s: any) => {
                const key = typeof s === "string" ? s : s.key;
                const d = Number(typeof s === "object" ? s?.targetDaysPerWeek : NaN);
                const fallbackDays = key === "physical.gym" ? 4 : key === "physical.steps" ? 5 : 7;
                return {
                  label: formatSignalName(key),
                  weight: Number(s?.weight) || 0,
                  days: Number.isFinite(d) && d >= 1 && d <= 7 ? Math.round(d) : fallbackDays,
                };
              })
            : []),
          ...(Array.isArray(proposal?.newSignals)
            ? proposal.newSignals.map((s: any) => ({
                label: s?.label || formatSignalName(String(s?.key || "custom")),
                weight: Number(s?.weight) || 0,
                days: Number.isFinite(Number(s?.targetDaysPerWeek)) ? Math.round(Number(s.targetDaysPerWeek)) : 7,
              }))
            : []),
        ].filter((s) => s.label);
        const totalW = signalsList.reduce((sum, s) => sum + (s.weight > 0 ? s.weight : 1), 0);
        const sigTableRows = signalsList.length > 0
          ? signalsList.map((s) => {
              const pct = totalW > 0 ? Math.round(((s.weight > 0 ? s.weight : 1) / totalW) * 100) : 0;
              return `| **${s.label}** | ${s.days} days/wk | ${pct}% |`;
            }).join("\n")
          : `| *(None selected yet)* | — | — |`;
        return `${header}${proposal?.description ? `\n${proposal.description}` : ""}\n\n| Signal | Target | Priority |\n| :--- | :---: | :---: |\n${sigTableRows}\n\nSay **yes** to activate this habit, or tell me any targets or weights you want to change.`;
      }

      case "create_goal":
      case "confirm_goal": {
        const title = result.targetEntity?.displayName || data?.title || data?.goal?.title || "your goal";
        const taskCount = Number(data?.createdTaskCount || 0);
        const isHabit = (data?.nature || data?.goal?.nature) === "habitual_cadence";
        if (taskCount > 0) {
          return `Created goal **${title}** with ${taskCount} scheduled milestone ${taskCount === 1 ? "task" : "tasks"} — live in **Goals** and on your **Timeline**.\n\nWant me to break down your first milestone (or any specific task) into day-by-day sessions?`;
        }
        return `Activated ${isHabit ? "habit" : "goal"} **${title}**. It's now live in Goals.${isHabit ? "" : "\n\nWant me to break down your first milestone into day-by-day sessions?"}`;
      }

      case "propose_task_batch":
      case "revise_task_batch": {
        const batch = data?.batch || data;
        const batchTitle = String(batch?.title || "Action Plan").trim();
        const tasks: any[] = Array.isArray(batch?.tasks) ? batch.tasks : [];
        if (tasks.length === 0) {
          return "I couldn't draft any concrete steps for that plan yet — tell me what you'd like to break down.";
        }
        const isRev = result.actionType === "revise_task_batch";
        const heading = isRev ? `### Updated Action Plan — ${batchTitle}` : `### Action Plan — ${batchTitle}`;
        const rows = tasks.map((t: any, i: number) => {
          const when = `${t.dueDate || "—"}${t.dueTime ? ` · ${t.dueTime}` : ""}`;
          const dur = Number(t.estimatedMinutes) > 0 ? `${t.estimatedMinutes}m` : "—";
          return `| ${i + 1} | ${when} | ${dur} | **${t.title}** |`;
        }).join("\n");
        return `${heading}\n\n| # | Date & Time | Duration | Step |\n| :---: | :---: | :---: | :--- |\n${rows}\n\nSay **yes** (or confirm in your own words) to add all ${tasks.length} steps to your **Tasks** and **Timeline**, or tell me what to shift or adjust.`;
      }

      case "confirm_task_batch": {
        const count = Number(data?.createdCount || 0);
        const title = String(data?.title || "your plan").trim();
        if (data?.rejected) return `Discarded that draft action plan.`;
        return count > 0
          ? `Added all **${count} steps** from **${title}** to your **Tasks** and **Timeline**.`
          : `Confirmed **${title}**.`;
      }

      case "discard_task_batch": {
        return `Discarded that draft action plan.`;
      }

      case "discard_goal_proposal": {
        return `Discarded that draft plan.`;
      }

      case "apply_recovery_constraint": {
        return `Applied recovery constraint for today.`;
      }

      case "schedule_alarm": {
        const alarms = Array.isArray(data?.alarms) ? data.alarms : [];
        if (alarms.length === 0) return `Scheduled your alarm.`;
        const times = alarms.map((a: any) => a.localTime).filter(Boolean).join(", ");
        const linked = data?.linkedEventTitle ? ` before ${data.linkedEventTitle}` : "";
        return `Set ${alarms.length === 1 ? "an alarm" : `${alarms.length} alarms`} for ${times}${linked} — synced to your phone.`;
      }

      case "list_alarms": {
        const alarms = Array.isArray(data) ? data : Array.isArray(data?.alarms) ? data.alarms : [];
        if (alarms.length === 0) return `You have no upcoming alarms scheduled.`;
        const list = alarms
          .slice(0, 6)
          .map((a: any) => `${a.localTime}${a.label ? ` (${a.label})` : ""}`)
          .join(", ");
        return `Upcoming alarms: ${list}.`;
      }

      case "update_alarm": {
        const timeStr = data?.localTime ? ` to ${data.localTime}` : "";
        return `Updated your alarm${timeStr} and synced to your phone.`;
      }

      case "cancel_alarm": {
        const count = Number(data?.cancelledCount ?? 0);
        return count > 0
          ? `Cancelled ${count === 1 ? "your alarm" : `${count} alarms`} and updated your phone.`
          : `No matching upcoming alarms found to cancel.`;
      }

      case "record_sleep_transition": {
        if (data?.needsClarification && data?.clarificationQuestion) {
          return String(data.clarificationQuestion);
        }
        if (data?.classification === "NAP") {
          return `Got it — enjoy your nap. I'll keep today's session open and check in when you wake up.`;
        }
        const summary = data?.todayExecutionSummary;
        if (summary && summary.totalCount > 0) {
          const donePart =
            summary.completedTitles?.length > 0
              ? `Completed today: ${summary.completedTitles.slice(0, 4).join(", ")}.`
              : `No tasks marked completed today.`;
          const openPart =
            summary.openTitles?.length > 0
              ? ` Still open: ${summary.openTitles.slice(0, 3).join(", ")}.`
              : "";
          return `Goodnight. Closed out ${data?.date || "today"} and saved your check-in. ${donePart}${openPart}`;
        }
        return `Goodnight. Closed out ${data?.date || "today"} and saved your evening check-in.`;
      }

      case "record_morning_checkin": {
        if (data?.wakeKind === "NAP_WAKE") {
          const mins = data?.napDurationMinutes ? ` (${data.napDurationMinutes}m)` : "";
          return `Welcome back from your nap${mins}. Logged your energy update.`;
        }
        const hoursStr = data?.sleepHours ? ` (~${data.sleepHours}h sleep)` : "";
        const cleared =
          typeof data?.cancelledBackupAlarms === "number" && data.cancelledBackupAlarms > 0
            ? ` Cleared ${data.cancelledBackupAlarms} remaining backup alarm${data.cancelledBackupAlarms > 1 ? "s" : ""}.`
            : "";
        return `Morning! Logged your check-in${hoursStr}.${cleared}`;
      }

      case "set_context_mode": {
        const mode = data?.mode || "focus";
        return `Switched context mode to ${mode}.`;
      }

      case "clear_context_mode": {
        return `Reset context mode to default.`;
      }

      case "schedule_occurrence": {
        const title = result.targetEntity?.displayName || data?.title || "block";
        const interval = data?.plannedInterval;
        const dateStr = interval?.dateOnly ? ` on ${interval.dateOnly}` : "";
        const durStr = interval?.durationMinutes ? ` (${interval.durationMinutes} min)` : "";
        return `I've scheduled "${title}"${dateStr}${durStr} on your calendar.`;
      }

      case "reschedule_occurrence": {
        const title = result.targetEntity?.displayName || data?.title || "block";
        return `Rescheduled "${title}".`;
      }

      case "cancel_occurrence": {
        const title = result.targetEntity?.displayName || data?.title || "scheduled block";
        const verb = data?.status === "SKIPPED" ? "Skipped" : "Cancelled";
        return `${verb} "${title}".`;
      }

      case "create_temporal_series": {
        const title = data?.title || "recurring schedule";
        return `Created recurring routine: "${title}".`;
      }

      case "delete_temporal_series": {
        const title = result.targetEntity?.displayName || data?.title || "recurring schedule";
        const from = data?.effectiveFromDate ? ` from ${data.effectiveFromDate} onward` : "";
        const historyNote = data?.preservePastHistory !== false ? " Your past history is preserved." : "";
        return `Done — I've removed "${title}" from your timeline${from}.${historyNote}`;
      }

      case "cancel_schedule_range": {
        const title = data?.title ? `"${data.title}" ` : "those blocks ";
        const verb = data?.targetStatus === "SKIPPED" ? "skipped" : "removed";
        const start = typeof data?.startDate === "string" ? data.startDate : "";
        const end = typeof data?.endDate === "string" ? data.endDate : "";
        let isLongRange = false;
        if (start && end) {
          const spanDays = Math.round(
            (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000
          );
          if (Number.isFinite(spanDays) && spanDays >= 60) isLongRange = true;
        }
        if (isLongRange) {
          return `Done — I've ${verb} ${title.trim()} from your timeline going forward.`;
        }
        const range = start && end
          ? start === end
            ? ` on ${start}`
            : ` from ${start} through ${end}`
          : "";
        return `Done — I've ${verb} ${title.trim()}${range}.`;
      }

      case "log_execution_interval": {
        const title = data?.title || "session";
        const dur = data?.durationMinutes ? ` (${data.durationMinutes} min)` : "";
        return `Logged session: "${title}"${dur}.`;
      }


      case "external_capability_action": {
        const payload = data?.payload || result.targetEntity || data || {};
        const capURN = payload.capabilityURN || data?.capabilityURN || (result as any).capabilityURN || (data as any)?.result?.capabilityURN || (result as any).action?.payload?.capabilityURN || "";
        const provId = payload.providerId || data?.providerId || (result as any).providerId || (result as any).action?.payload?.providerId || "";
        const { CapabilityPresentationRegistry } = require("../external/presentation/CapabilityPresentationRegistry");
        const pres = CapabilityPresentationRegistry.getInstance().get(capURN as any);
        if (capURN.includes("playback") || capURN.includes("spotify") || provId === "spotify") {
          const resObj = data?.result || data || {};
          const isPlaying = resObj.isPlaying;
          const nowPlaying = resObj.nowPlaying;
          const itemType = resObj.itemType;
          const deviceName = resObj.deviceName ? ` on ${resObj.deviceName}` : "";

          if (resObj.command === "next" || resObj.command === "skip") {
            return `Skipped to the next track on Spotify${deviceName}.`;
          }

          if (resObj.command === "previous" || resObj.command === "prev") {
            return `Playing the previous track on Spotify${deviceName}.`;
          }

          if (isPlaying === false) {
            return `Paused Spotify playback${deviceName}.`;
          }

          if (resObj.command === "resume") {
            return `Resumed Spotify playback${deviceName}.`;
          }

          if (nowPlaying) {
            if (itemType === "artist") {
              return `Playing tracks by ${nowPlaying} on Spotify${deviceName}.`;
            }
            if (itemType === "playlist") {
              return `Playing playlist "${nowPlaying}" on Spotify${deviceName}.`;
            }
            if (itemType === "track") {
              return `Playing "${nowPlaying}" on Spotify${deviceName}.`;
            }
            return `Playing "${nowPlaying}" on Spotify${deviceName}.`;
          }

          return `Playing music on Spotify${deviceName}.`;
        }
        if (capURN.includes("read_events") || capURN.includes("calendar") || provId === "google_calendar") {
          const events = data?.result?.events || [];
          if (!Array.isArray(events) || events.length === 0) {
            return "You have nothing scheduled on your Google Calendar for today.";
          }
          const rows = events.map((e: any) => {
            const start = e.startTime ? new Date(e.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "All day";
            const end = e.endTime ? new Date(e.endTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
            const timeStr = end ? `${start} – ${end}` : start;
            const loc = e.location ? `\`${e.location}\`` : "—";
            return `| ${timeStr} | **${e.title || "Meeting"}** | ${loc} |`;
          }).join("\n");
          return `You have **${events.length}** event${events.length === 1 ? "" : "s"} scheduled:\n\n| Time | Event | Location |\n|:---|:---|:---|\n${rows}`;
        }
        if (capURN.includes("create_event")) {
          const title = payload.title || data?.title || "event";
          return `I've added "${title}" to your Google Calendar.`;
        }
        if (capURN.includes("email.send_message")) {
          const rawTo = payload.to || data?.to || payload?.parameters?.to;
          const toList = Array.isArray(rawTo) ? rawTo.filter(Boolean).join(", ") : (rawTo || "");
          const to = toList.trim() || "the recipient";
          return `I've sent that email to **${to}**.`;
        }
        if (capURN.includes("email.create_draft") || capURN.includes("email.update_draft")) {
          const resObj = data?.result || data || {};
          const isUpdate = capURN.includes("email.update_draft");
          const rawTo = resObj.to || payload.to || payload?.parameters?.to;
          const toList = Array.isArray(rawTo) ? rawTo.filter(Boolean).join(", ") : (rawTo || "");
          const toStr = toList.trim() ? `**To:** ${toList.trim()}  \n` : "";
          const subject = resObj.subject || payload.subject || payload?.parameters?.subject || "(No Subject)";
          const bodyText = (resObj.bodyText || payload.bodyText || payload?.parameters?.bodyText || "").trim();
          const bodyPreview = bodyText ? `\n\n---\n\n${bodyText}` : "";
          const header = isUpdate ? "### ✉️ Email Draft Updated in Gmail" : "### ✉️ Email Draft Saved to Gmail";
          const footer = isUpdate ? "*Updated in your Gmail Drafts.*" : "*Saved in your Gmail Drafts.*";
          return `${header}\n${toStr}**Subject:** **${subject}**${bodyPreview}\n\n${footer}`;
        }
        if (capURN.includes("contacts.search_contacts")) {
          const resObj = data?.result || data || {};
          const contacts = resObj.contacts || [];
          if (contacts.length === 0) return "I searched your Google Contacts, but found no matching contacts.";
          const rows = contacts.slice(0, 15).map((c: any) => {
            const name = c.name || "Unnamed";
            const email = c.email || "—";
            const phone = c.phone || "—";
            return `| **${name}** | ${email} | ${phone} |`;
          }).join("\n");
          const footer = contacts.length > 15 ? `\n\n*Showing 15 of ${contacts.length} contacts.*` : "";
          return `I found **${contacts.length}** contact${contacts.length === 1 ? "" : "s"} in your Google Contacts:\n\n| Name | Email | Phone |\n|:---|:---|:---|\n${rows}${footer}`;
        }
        if (capURN.includes("contacts.get_contact")) {
          const c = data?.result?.contact || data?.contact || {};
          return `### 👤 Contact Details\n**Name:** **${c.name || "Contact"}**  \n**Email:** ${c.email || "—"}  \n**Phone:** ${c.phone || "—"}${c.company ? `  \n**Company:** ${c.company}` : ""}`;
        }
        if (capURN.includes("email.search_messages")) {
          const resObj = data?.result || data || {};
          const msgs = resObj.messages || [];
          if (msgs.length === 0) return "I checked your Gmail inbox, but found no emails matching your search.";

          if (msgs.length === 1) {
            const m = msgs[0];
            const cleanSender = m.from.replace(/<.*?>/, "").trim() || m.from;
            const senderAddress = m.from.includes("<") ? ` (${m.from.match(/<([^>]+)>/)?.[1] || ""})` : "";
            const dateStr = formatDate(m.date);
            return `### ✉️ Latest Email\n**From:** **${cleanSender}**${senderAddress}  \n**Date:** ${dateStr}  \n**Subject:** ${m.subject}\n\n> ${m.snippet || "(No preview snippet available)"}\n\n*Ask me to open this email or inspect its full contents.*`;
          }

          const rows = msgs.slice(0, 10).map((m: any, idx: number) => {
            const cleanSender = m.from.replace(/<.*?>/, "").replace(/"/g, "").trim() || "Unknown";
            const safeSubject = (m.subject || "(No subject)").replace(/\|/g, "-");
            const dateStr = formatDate(m.date);
            return `| ${idx + 1} | **${cleanSender}** | ${safeSubject} | ${dateStr} |`;
          }).join("\n");
          const footer = msgs.length > 10 ? `\n\n*Showing top 10 emails. Ask me to open any email by number (e.g. "open the first one") or filter by sender.*` : `\n\n*Ask me to open any email by number (e.g. "open the first one") or sender.*`;
          return `Found **${msgs.length}** email${msgs.length === 1 ? "" : "s"} in Gmail:\n\n| # | Sender | Subject | Date |\n|:---:|:---|:---|:---:|\n${rows}${footer}`;
        }
        if (capURN.includes("email.read_message") || capURN.includes("email.read_thread")) {
          const resObj = data?.result || data || {};
          const subject = resObj.subject || "(No Subject)";
          const from = resObj.from || "Unknown";
          const to = resObj.to ? `  \n**To:** ${resObj.to}` : "";
          const dateStr = resObj.date ? `  \n**Date:** ${formatDate(resObj.date)}` : "";

          if (resObj.isSummarized && resObj.summary) {
            return `### ✉️ Executive Summary: ${subject}\n**From:** **${from}**${dateStr}${to}\n\n---\n\n${resObj.summary}`;
          }

          const body = (resObj.bodyText || resObj.snippet || "*(This message contains no text content)*").trim();
          return `### ✉️ ${subject}\n**From:** **${from}**${dateStr}${to}\n\n---\n\n${body}`;
        }
        if (capURN.includes("task.sync_tasks")) {
          const resObj = data?.result || data || {};
          const tasks = resObj.tasks || [];
          if (tasks.length === 0) return "You have no pending tasks in Google Tasks.";
          const rows = tasks.map((t: any) => {
            const status = t.completed ? "✅ Complete" : "⏳ Pending";
            return `| ${status} | **${t.title}** |`;
          }).join("\n");
          return `Here are your current Google Tasks:\n\n| Status | Task |\n|:---:|:---|\n${rows}`;
        }
        if (capURN.includes("task.create_external")) {
          return "I've added that task to your external to-do list.";
        }
        if (capURN.includes("biometrics.read_daily_summary") || capURN.includes("health.activity.sync_telemetry")) {
          const resObj = data?.result || data || {};

          if (resObj.isRange && Array.isArray(resObj.dailyBreakdown) && resObj.dailyBreakdown.length > 0) {
            const totalSteps = typeof resObj.totalSteps === "number" ? resObj.totalSteps : 0;
            const avgSteps = typeof resObj.dailyAverage === "number" ? resObj.dailyAverage : Math.round(totalSteps / resObj.dailyBreakdown.length);
            const totalCalories = typeof resObj.totalCalories === "number" ? resObj.totalCalories : 0;
            const days = resObj.rangeDays || resObj.dailyBreakdown.length;

            const rows = resObj.dailyBreakdown.map((d: any) => {
              const s = typeof d.steps === "number" ? d.steps : 0;
              const c = typeof d.activeCalories === "number" ? d.activeCalories : 0;
              const goalStatus = s >= 10000 ? "🎯 Reached" : `${Math.round((s / 10000) * 100)}%`;
              return `| ${d.dayLabel || d.date} | ${d.date} | **${s.toLocaleString()}** | ${c} kcal | ${goalStatus} |`;
            }).join("\n");

            return `### 🏃 Activity Telemetry — Past ${days} Days (Google Fit)\n\n| Day | Date | Steps | Active Calories | Goal Progress |\n|:---|:---:|:---:|:---:|:---:|\n${rows}\n\n**Weekly Summary:**\n- 👟 **Total Steps:** **${totalSteps.toLocaleString()}** steps\n- 📊 **Daily Average:** **${avgSteps.toLocaleString()}** steps/day\n- 🔥 **Total Active Calories:** **${totalCalories.toLocaleString()}** kcal`;
          }

          const steps = typeof resObj.steps === "number" ? resObj.steps : 0;
          const calories = typeof resObj.activeCalories === "number" ? resObj.activeCalories : (resObj.activeCalories || 0);
          const stepGoal = 10000;
          const pct = Math.min(100, Math.round((steps / stepGoal) * 100));
          return `### 🏃 Today's Activity Telemetry (Google Fit)\n\n| Metric | Recorded Value | Target | Progress |\n|:---|:---:|:---:|:---:|\n| 👟 **Steps** | **${steps.toLocaleString()}** steps | 10,000 | ${pct}% |\n| 🔥 **Active Calories** | **${calories}** kcal | 500 kcal | ${calories > 0 ? "Active" : "Resting"} |\n\n${steps >= stepGoal ? "🎉 You've reached your daily step goal!" : `You're **${(stepGoal - steps).toLocaleString()}** steps away from your daily goal.`}`;
        }
        if (capURN.includes("biometrics.read_sleep")) {
          const resObj = data?.result || data || {};
          const hours = resObj.sleepMinutes ? (resObj.sleepMinutes / 60).toFixed(1) : "unknown";
          const score = resObj.sleepScore ? ` (Sleep Score: **${resObj.sleepScore}**/100)` : "";
          return `### 🌙 Sleep Telemetry (Google Fit)\n\nGoogle Fit recorded **${hours} hours** of sleep last night${score}.`;
        }
        if (capURN.includes("activity.record_workout")) {
          const wType = payload?.parameters?.workoutType || "workout";
          const dur = payload?.parameters?.durationMinutes || 30;
          return `I've logged your ${wType} (${dur} mins) in Google Fit.`;
        }
        if (capURN.includes("git.create_issue")) {
          const resObj = data?.result || data || {};
          const title = payload?.parameters?.title || "Issue";
          return `I've created issue #${resObj.issueNumber || 101} on GitHub: "${title}".`;
        }
        if (capURN.includes("git.list_repos")) {
          const resObj = data?.result || data || {};
          const repos = resObj.repositories || [];
          if (repos.length === 0) return "I checked your GitHub account, but found no repositories.";
          const rows = repos.slice(0, 15).map((r: any) => {
            const vis = r.isPrivate ? "🔒 Private" : "🌐 Public";
            const lang = r.language ? `\`${r.language}\`` : "—";
            return `| **${r.name}** | ${vis} | ${lang} |`;
          }).join("\n");
          return `Here are your GitHub repositories:\n\n| Repository | Visibility | Language |\n|:---|:---:|:---:|\n${rows}`;
        }
        if (capURN.includes("list_prs")) {
          const resObj = data?.result || data || {};
          const prs = resObj.pullRequests || [];
          if (prs.length === 0) return "No open pull requests found on GitHub.";
          const rows = prs.map((p: any) => `| #${p.number} | **${p.title}** | @${p.author} |`).join("\n");
          return `Here are your open pull requests on GitHub:\n\n| PR # | Title | Author |\n|:---:|:---|:---|\n${rows}`;
        }
        if (capURN.includes("storage.list_files")) {
          const resObj = data?.result || data || {};
          const files = resObj.files || [];
          const ext = resObj.extension ? ` ${resObj.extension}` : "";
          const dir = String(resObj.searchDirectory || payload?.parameters?.path || "").trim();

          if (provId === "google_drive" || dir === "Google Drive") {
            if (files.length === 0) return `I checked your Google Drive, but found no${ext} files.`;
            const rows = files.slice(0, 15).map((f: any) => {
              const name = f.name;
              const type = getHumanFileType(f.mimeType, name);
              const size = formatBytes(f.sizeBytes);
              const mod = formatDate(f.modifiedTime);
              return `| **${name}** | ${type} | ${size} | ${mod} |`;
            }).join("\n");
            const footer = files.length > 15 ? `\n\n*Showing top 15 of ${files.length} files. Ask me to search by name or inspect any file.*` : "";
            return `I found **${files.length}**${ext} file${files.length === 1 ? "" : "s"} in your Google Drive:\n\n| File Name | Type | Size | Modified |\n|:---|:---|:---:|:---:|\n${rows}${footer}`;
          }

          if (provId === "obsidian_vault" || dir.toLowerCase().includes("obsidian")) {
            if (files.length === 0) return "I checked your Obsidian vault, but found no notes.";
            const rows = files.slice(0, 15).map((f: any) => `| **${f.name}** | Note |`).join("\n");
            return `I found **${files.length}** note${files.length === 1 ? "" : "s"} in your Obsidian vault:\n\n| Note Name | Type |\n|:---|:---|\n${rows}`;
          }

          if (provId === "notion" || dir.toLowerCase().includes("notion")) {
            if (files.length === 0) return "I checked your Notion workspace, but found no items.";
            const rows = files.slice(0, 15).map((f: any) => `| **${f.name}** | Page |`).join("\n");
            return `I found **${files.length}** item${files.length === 1 ? "" : "s"} in your Notion workspace:\n\n| Item Name | Type |\n|:---|:---|\n${rows}`;
          }

          let location = "on your desktop";
          if (dir.toLowerCase() === "desktop") {
            location = "on your desktop";
          } else if (dir.toLowerCase() === "downloads") {
            location = "in your Downloads folder";
          } else if (dir.toLowerCase() === "documents") {
            location = "in your Documents folder";
          } else if (dir.startsWith("D:") || dir.startsWith("d:") || dir.toLowerCase().includes("d drive")) {
            location = "on your D drive";
          } else if (dir.startsWith("C:") || dir.startsWith("c:") || dir.toLowerCase().includes("c drive")) {
            location = "on your C drive";
          } else if (dir) {
            location = `in ${dir}`;
          }

          const reqType = String(payload?.parameters?.type || payload?.parameters?.itemType || "").toLowerCase();
          const isFolders = reqType === "folder" || reqType === "directory" || (files.length > 0 && files.every((f: any) => f.isDirectory));
          const noun = isFolders ? "folder" : "file";

          if (files.length === 0) {
            return `I checked ${location}, but there are no${ext} ${noun}s.`;
          }
          const rows = files.slice(0, 15).map((f: any) => {
            const type = f.isDirectory ? "Folder" : getHumanFileType(f.mimeType, f.name);
            const size = f.sizeBytes ? formatBytes(f.sizeBytes) : "—";
            return `| **${f.name}** | ${type} | ${size} |`;
          }).join("\n");
          const footer = files.length > 15 ? `\n\n*Showing top 15 of ${files.length} ${noun}s.*` : "";
          return `I found **${files.length}**${ext} ${noun}${files.length === 1 ? "" : "s"} ${location}:\n\n| Name | Type | Size |\n|:---|:---|:---:|\n${rows}${footer}`;
        }
        if (capURN.includes("storage.read_file")) {
          const resObj = data?.result || data || {};
          const fileName = resObj.fileName || require("path").basename(payload?.parameters?.path || payload?.path || "file");

          if (resObj.isSummarized && resObj.summary) {
            return `### 📄 Executive Summary: ${fileName}\n\n${resObj.summary.trim()}`;
          }

          const content = String(resObj.content || "").trim();
          if (!content) {
            return `I opened "${fileName}", but the file appears to be empty.`;
          }

          const fileType = getHumanFileType(resObj.mimeType, fileName);
          const sizeStr = resObj.sizeBytes ? ` • ${formatBytes(resObj.sizeBytes)}` : "";
          const header = `### 📄 ${fileName}\n> **Type:** ${fileType}${sizeStr}\n\n---\n\n`;

          if (content.length > 4000) {
            const preview = content.slice(0, 4000);
            return `${header}${preview}\n\n---\n\n*(Document continues... Ask me to summarize it or look for specific details.)*`;
          }
          return `${header}${content}`;
        }
        if (capURN.includes("storage.write_file")) {
          const resObj = data?.result || data || {};
          const filePath = resObj.path || payload?.parameters?.path || payload?.path || "your file";
          const fileName = require("path").basename(filePath);

          if (provId === "obsidian_vault" || filePath.toLowerCase().includes("obsidian")) {
            return `I've created and saved ${fileName} in your Obsidian vault.`;
          }
          if (provId === "notion") {
            return `I've created the page "${fileName}" in your Notion workspace.`;
          }

          let location = "on your desktop";
          if (filePath.toLowerCase().includes("desktop")) {
            location = "on your desktop";
          } else if (filePath.toLowerCase().includes("downloads")) {
            location = "in your Downloads folder";
          } else if (filePath.toLowerCase().includes("documents")) {
            location = "in your Documents folder";
          } else if (filePath.startsWith("D:") || filePath.startsWith("d:")) {
            location = "on your D drive";
          } else if (filePath.startsWith("C:") || filePath.startsWith("c:")) {
            location = "on your C drive";
          }
          return `I've created and saved ${fileName} ${location}.`;
        }
        if (capURN.includes("open_url")) {
          const resObj = data?.result || data || {};
          const url = resObj.url || payload.url || "the website";
          return `I've opened ${url} in your browser.`;
        }
        if (capURN.includes("read_weather")) {
          const resObj = data?.result || data || {};
          const loc = resObj.location || "your location";
          const temp = resObj.temperature ?? 24;
          const apparent = resObj.apparentTemperature ?? temp;
          const desc = resObj.weatherDescription || "Clear";
          const hum = resObj.humidity ?? 50;
          const wind = resObj.windSpeed ?? 10;
          return `### 🌤️ Weather in ${loc}\n\n| Condition | Temperature | Feels Like | Humidity | Wind |\n|:---|:---:|:---:|:---:|:---:|\n| **${desc}** | **${temp}°C** | ${apparent}°C | ${hum}% | ${wind} km/h |\n\n*Telemetry sourced live from Open-Meteo.*\n*Ask me for a 7-day forecast if you're planning ahead.*\n`;
        }
        if (capURN.includes("get_forecast")) {
          const resObj = data?.result || data || {};
          const loc = resObj.location || "your location";
          const list = resObj.forecast || [];
          const rows = list.slice(0, 7).map((d: any) => `| ${d.date} | **${d.weatherDescription}** | ${d.maxTemp}°C / ${d.minTemp}°C | ${d.precipitationProb}% |`).join("\n");
          return `### 📅 7-Day Forecast for ${loc}\n\n| Date | Condition | High / Low | Rain Chance |\n|:---|:---|:---:|:---:|\n${rows}\n\n*Live open-source meteorological forecast via Open-Meteo.*\n`;
        }
        if (capURN.includes("itinerary.generate")) {
          const resObj = data?.result || data || {};
          const dest = resObj.destination || "your destination";
          const days = resObj.durationDays || 3;
          const summary = resObj.summary || "";
          const plans = (resObj.dailyPlan || []).map((dp: any) => {
            const acts = (dp.activities || []).map((a: string) => `- ${a}`).join("\n");
            return `#### ${dp.title}\n${acts}`;
          }).join("\n\n");
          return `### 🧳 Curated ${days}-Day Itinerary: ${dest}\n\n>${summary}\n\n${plans}\n\n*Powered by OpenStreetMap & Wikivoyage.*\n*Would you like me to block these on your Google Calendar?*\n`;
        }
        if (capURN.includes("flights.search")) {
          const resObj = data?.result || data || {};
          const orig = resObj.origin || "Origin";
          const dest = resObj.destination || "Destination";
          const depDate = resObj.departureDate || "";
          const flights = resObj.flights || [];
          const rows = flights.map((f: any) => `| **${f.airline}** | ${f.departureTime} → ${f.arrivalTime} | ${f.duration} (${f.stops === 0 ? "Direct" : f.stops + " stop"}) | [${f.price}](${f.bookingUrl}) |`).join("\n");
          return `### ✈️ Flights: ${orig} → ${dest} (${depDate})\n\n| Route / Airline | Schedule | Duration | Fare & Booking |\n|:---|:---:|:---:|:---:|\n${rows}\n\n👉 [Open Full Flights Search & Real-Time Fares](${resObj.bookingUrl})\n`;
        }
        if (capURN.includes("hotels.search")) {
          const resObj = data?.result || data || {};
          const loc = resObj.location || "your destination";
          const hotels = resObj.hotels || [];
          const rows = hotels.map((h: any) => `| **${h.name}** | ${"★".repeat(h.stars || 4)} | ${h.address || loc} | [View Deals](${h.bookingUrl}) |`).join("\n");
          return `### 🏨 Accommodations in ${loc}\n\n| Hotel / Stay | Rating | Location | Booking Link |\n|:---|:---:|:---|:---:|\n${rows}\n\n👉 [Compare All Stays on Google Hotels](${resObj.searchUrl})\n`;
        }
        if (capURN.includes("shopping.products.search")) {
          const resObj = data?.result || data || {};
          const q = resObj.query || "Product";
          const products = resObj.products || [];
          const rows = products.map((p: any) => `| **${p.title}** | ${p.platform} | ${p.rating || "Top Rated"} | [View Product & Deals](${p.productUrl}) |`).join("\n");
          return `### 🛒 Product Search & Price Comparison: "${q}"\n\n| Product | Retailer | Rating | Buy Direct |\n|:---|:---:|:---:|:---:|\n${rows}\n\n*Click any retailer link to view live inventory and coupons.*\n`;
        }
        if (capURN.includes("shopping.cart.add")) {
          const resObj = data?.result || data || {};
          return `### 🛒 Product Ready for Purchase\n\n${resObj.message || "Product ready for secure purchase."}\n\n👉 [Proceed to Secure Checkout](${resObj.checkoutUrl})\n`;
        }
        if (capURN.includes("rides.estimate")) {
          const resObj = data?.result || data || {};
          const pickup = resObj.pickup || "Current Location";
          const dropoff = resObj.dropoff || "Destination";
          const options = resObj.options || [];
          const carouselCards = options.map((opt: any) => ({
            id: opt.tier,
            type: "ride",
            title: `${opt.providerName} (${opt.tier})`,
            subtitle: `Arrival ETA: ~${opt.etaMinutes} mins`,
            price: opt.price,
            badge: `⚡ ${opt.etaMinutes}m`,
            platform: opt.providerName,
            imageUrl: opt.imageUrl,
            actionUrl: opt.deepLinkUri,
            actionLabel: "Book Ride",
          }));
          const carouselBlock = carouselCards.length > 0 ? `\`\`\`lifeos-carousel\n${JSON.stringify(carouselCards, null, 2)}\n\`\`\`\n\n` : "";
          const rows = options.map((opt: any) => `| **${opt.providerName}** (${opt.tier}) | **${opt.price}** | ${opt.etaMinutes} mins | [Book Now](${opt.deepLinkUri}) |`).join("\n");
          return `### 🚖 Available Rides: ${pickup} → ${dropoff}\n\n${carouselBlock}| Option | Fare Estimate | Arrival ETA | Action |\n|:---|:---:|:---:|:---:|\n${rows}\n\n*Tap any ride to dispatch directly.*\n`;
        }
        if (capURN.includes("rides.request")) {
          const resObj = data?.result || data || {};
          const prov = (result as any).provenance || (data as any)?.provenance;
          if (prov === "FIXTURE_PREVIEW" || prov === "TEST_SIMULATION" || resObj.deepLinkUri) {
            return `### 🚖 Ride Ready for Dispatch: ${resObj.rideTier || "Cab"} via ${resObj.provider || "Mobility"}\n\n- **Route:** ${resObj.pickup} → ${resObj.dropoff}\n- **Estimated Fare:** **${resObj.fareEstimate}**\n\n👉 [Open ${resObj.provider || "Mobility"} to Confirm & Dispatch](${resObj.deepLinkUri || resObj.trackingUrl})\n`;
          }
          return `### 🚖 Ride Confirmed: ${resObj.rideTier || "Cab"} via ${resObj.provider || "Mobility"}\n\n- **Route:** ${resObj.pickup} → ${resObj.dropoff}\n- **Estimated Fare:** **${resObj.fareEstimate}**\n- **Driver ETA:** ~${resObj.driverEtaMinutes || 2} mins (${resObj.driverName || "Driver"})\n- **Vehicle:** ${resObj.vehiclePlate || "Vehicle"}\n- **Ride OTP:** **${resObj.otp || "—"}**\n\n👉 [Track Driver Live on Mobile App](${resObj.trackingUrl || resObj.deepLinkUri})\n`;
        }
        if (capURN.includes("food.search_restaurants")) {
          const resObj = data?.result || data || {};
          const loc = resObj.location || "your location";
          const rests = resObj.restaurants || [];
          const carouselCards = rests.map((r: any) => ({
            id: r.id,
            type: "restaurant",
            title: r.name,
            subtitle: r.cuisine,
            price: `★ ${r.rating}`,
            badge: `🛵 ${r.etaMinutes}m`,
            platform: r.platform === "swiggy" ? "Swiggy" : "Zomato",
            imageUrl: r.imageUrl,
            actionUrl: r.deepLinkUrl,
            actionLabel: "View Menu",
          }));
          const carouselBlock = carouselCards.length > 0 ? `\`\`\`lifeos-carousel\n${JSON.stringify(carouselCards, null, 2)}\n\`\`\`\n\n` : "";
          const rows = rests.map((r: any) => `| **${r.name}** | ${r.cuisine} | ${r.rating} ★ | ${r.etaMinutes} mins | [View Menu & Order](${r.deepLinkUrl}) |`).join("\n");
          return `### 🍽️ Top Dining Options in ${loc}\n\n${carouselBlock}| Restaurant | Cuisine | Rating | Delivery Time | Direct Link |\n|:---|:---|:---:|:---:|:---:|\n${rows}\n\n*Curated live via Zomato & Swiggy.*\n`;
        }
        if (capURN.includes("food.create_cart")) {
          const resObj = data?.result || data || {};
          const itemsList = (resObj.items || []).map((it: any) => `- ${it.name} (x${it.quantity}) – **${it.price}**`).join("\n");
          return `### 🥡 Food Basket Prepared: ${resObj.restaurantName}\n\n${itemsList}\n\n- **Subtotal:** ${resObj.subtotal}\n- **Delivery Fee:** ${resObj.deliveryFee}\n- **Estimated Total:** **${resObj.totalAmount}**\n\n👉 [Review Basket & Place Order on ${resObj.platform}](${resObj.checkoutUrl})\n`;
        }
        if (capURN.includes("quick.search_catalog")) {
          const resObj = data?.result || data || {};
          const q = resObj.query || "Essentials";
          const items = resObj.items || [];
          const carouselCards = items.map((it: any) => ({
            id: it.id,
            type: "product",
            title: it.name,
            subtitle: it.packSize,
            price: it.price,
            originalPrice: it.originalPrice,
            badge: `⚡ ${it.etaMinutes}m`,
            platform: it.platform === "blinkit" ? "Blinkit" : it.platform === "instamart" ? "Instamart" : "Zepto",
            imageUrl: it.imageUrl,
            actionUrl: it.deepLinkUrl,
            actionLabel: "+ Add to Cart",
          }));
          const carouselBlock = carouselCards.length > 0 ? `\`\`\`lifeos-carousel\n${JSON.stringify(carouselCards, null, 2)}\n\`\`\`\n\n` : "";
          const rows = items.map((it: any) => `| **${it.name}** | ${it.packSize} | **${it.price}** | ${it.etaMinutes} mins | [Add to Cart](${it.deepLinkUrl}) |`).join("\n");
          return `### ⚡ 10-Minute Groceries: "${q}"\n\n${carouselBlock}| Item | Pack Size | Price | Dark Store ETA | Quick Link |\n|:---|:---:|:---:|:---:|:---:|\n${rows}\n\n*Live dark-store inventory via Zepto, Blinkit & Instamart.*\n`;
        }
        if (capURN.includes("quick.create_cart") || capURN.includes("quick.view_cart")) {
          const resObj = data?.result || data || {};
          const items = resObj.items || [];
          if (items.length === 0) {
            return `### 🛒 Quick Commerce Cart (${resObj.platform || "Zepto"})\n\nYour cart is currently empty.\n\n*Search for any groceries or essentials to add items to your 10-minute cart.*`;
          }
          const itemsList = items.map((it: any) => `- ${it.name} (x${it.quantity || 1}) – **${it.price}**`).join("\n");
          return `### 🛒 Quick Commerce Cart (${resObj.platform || "Zepto"})\n\n${itemsList}\n\n- **Total Amount:** **${resObj.totalAmount || "₹0"}**\n- **Delivery Time:** ~${resObj.etaMinutes || 9} minutes\n\n👉 [Proceed to 10-Minute Checkout](${resObj.checkoutUrl || resObj.deepLinkUrl || "https://www.zeptonow.com/cart"})\n`;
        }
        if (capURN.includes("browser.search_and_cart")) {
          const resObj = data?.result || data || {};
          const products = resObj.products || [];
          const carouselCards = products.map((p: any) => ({
            id: p.id,
            type: "product",
            title: p.title,
            subtitle: p.rating,
            price: p.price,
            originalPrice: p.originalPrice,
            badge: p.badge || "Prime",
            platform: p.platform || resObj.store || "Amazon India",
            imageUrl: p.imageUrl,
            actionUrl: p.actionUrl || resObj.checkoutUrl,
            actionLabel: "View on Amazon",
          }));
          const carouselBlock = carouselCards.length > 0 ? `\`\`\`lifeos-carousel\n${JSON.stringify(carouselCards, null, 2)}\n\`\`\`\n\n` : "";
          return `### 🛒 Product Found & Added to Cart (${resObj.store})\n\n${carouselBlock}- **Top Match:** **${resObj.productTitle}**\n- **Price:** **${resObj.price}**\n- **Status:** Added to Cart & Ready for Review\n- **Delivery Address:** ${resObj.deliveryAddress || "Home"}\n\n👉 [Review Cart & Checkout on ${resObj.store}](${resObj.checkoutUrl})\n`;
        }
        if (capURN.includes("browser.checkout_gate")) {
          const resObj = data?.result || data || {};
          return `### 🛡️ Checkout Payment Gate (Human-In-The-Loop)\n\n- **Order:** ${resObj.orderSummary}\n- **Shipping To:** ${resObj.deliveryAddress}\n- **Total Amount:** **${resObj.totalAmount}**\n- **Estimated Delivery:** ${resObj.estimatedDelivery}\n\n⚠️ *For your security, LifeOS pauses at checkout. Tap below to complete payment via UPI / Card:*\n\n👉 [Complete Payment on ${resObj.store}](${resObj.paymentUrl})\n`;
        }
        if (pres?.completedPhrase) {
          return pres.completedPhrase.endsWith(".") ? pres.completedPhrase : `${pres.completedPhrase}.`;
        }
        return "Action completed successfully.";
      }

      case "lifeos.memory.save_explicit": {
        const content = String(
          data?.content ||
          data?.statement ||
          data?.fact ||
          data?.memory?.content ||
          (result as any)?.payload?.content ||
          ""
        ).trim();
        if (content) {
          const concise = content.length > 140 ? `${content.slice(0, 137).trim()}...` : content;
          return `Got it — I'll remember that ${concise.charAt(0).toLowerCase()}${concise.slice(1).replace(/\.+$/, "")}.`;
        }
        return "Got it — I've saved that to your memory.";
      }

      case "lifeos.memory.correct": {
        const content = String(
          data?.content ||
          data?.updatedContent ||
          data?.memory?.content ||
          (result as any)?.payload?.content ||
          ""
        ).trim();
        if (content) {
          const concise = content.length > 140 ? `${content.slice(0, 137).trim()}...` : content;
          return `Updated — I'll remember that ${concise.charAt(0).toLowerCase()}${concise.slice(1).replace(/\.+$/, "")}.`;
        }
        return "Updated — I've corrected that in your memory.";
      }

      default: {
        const noun = cap?.verbalization?.entityNoun || "item";
        const verb = cap?.verbalization?.actionVerbPast || "processed";
        const title = data?.title || data?.name || data?.content;
        if (title) {
          return `Done — I've ${verb} "${String(title).slice(0, 100)}".`;
        }
        return `Done — that ${noun} is ${verb}.`;
      }
    }
  }

  private isTechnicalSchemaError(err: string): boolean {
    return isInternalTechnicalError(err);
  }

  private formatFailure(result: KernelExecutionResult): string {
    const err = result.error || "";

    if (result.actionType === "external_capability_action") {
      const payload = (result as any).payload || (result as any).data || {};
      const capURN = payload.capabilityURN || (result as any).capabilityURN || (result as any).data?.capabilityURN || (result as any).action?.payload?.capabilityURN || "";
      const provId = payload.providerId || (result as any).providerId || (result as any).data?.providerId || (result as any).action?.payload?.providerId || "";
      const { CapabilityPresentationRegistry } = require("../external/presentation/CapabilityPresentationRegistry");
      const pres = CapabilityPresentationRegistry.getInstance().get(capURN as any, provId);
      const provName = (pres && pres.providerDisplayName !== "Service")
        ? pres.providerDisplayName
        : (provId === "google_calendar" ? "Google Calendar" : (provId === "spotify" ? "Spotify" : (provId === "gmail" ? "Gmail" : (provId || "External service"))));

      if (err.includes("AUTH_NOT_CONFIGURED") || err.includes("reconnect") || err.includes("auth") || err.includes("expired") || err.includes("valid access token")) {
        return `I can't access ${provName} because the session has expired or is missing credentials. Please reconnect in Settings > Connections.`;
      }
      if (err.includes("No active") || err.includes("player found") || err.includes("device")) {
        return `I reached ${provName}, but no active playback device was found. Please open Spotify on your phone, PC, or web player first, then ask me again.`;
      }
      if (err.includes("Premium") || err.includes("premium")) {
        return "Spotify Web API playback control requires an active Spotify Premium subscription.";
      }
      if (err.includes("UNKNOWN_EXTERNAL_STATE") || err.includes("timeout")) {
        return `${provName} isn't responding right now. I haven't made any changes.`;
      }
      if (err.includes("permission") || err.includes("forbidden") || err.includes("denied")) {
        return `Aven doesn't currently have permission to do that in ${provName}.`;
      }
      return translateErrorForUser(err, { actionType: result.actionType, providerName: provName });
    }

    return translateErrorForUser(err, { actionType: result.actionType });
  }
}
