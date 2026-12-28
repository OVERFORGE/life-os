/**
 * TaskBatchAndUrlAdapters.ts
 *
 * Clean adapters for:
 *  - lifeos.research.fetch_url (SSRF-safe Webpage & GitHub Repo Analyzer)
 *  - propose_task_batch / revise_task_batch / confirm_task_batch / discard_task_batch
 *    (Durable Rolling-Wave Daily Zoom-In task batch co-design)
 */

import mongoose from "mongoose";
import { ActionProposal } from "../contracts/ActionProposalContracts";
import { IKernelActionAdapter, CompensationResult } from "./ActionAdapters";
import { UrlResearchService } from "../../services/UrlResearchService";
import { CapacitySlotFinder, assignSlotToDate } from "../../planning/CapacitySlotFinder";
import { cleanLLMResponse } from "../../shared/groq";
import { invokeLifeOSChat } from "../../shared/langchain/LifeOSChatModel";
import { resolveGroqModel } from "../../shared/modelRegistry";

function isDbConnected(): boolean {
  return mongoose.connection?.readyState === 1;
}

export class UrlResearchReadAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const url = proposal.payload?.url;
    if (!url || typeof url !== "string" || !url.trim()) {
      return { valid: false, reason: "Please share a URL to analyze." };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal): Promise<any> {
    const url = String(proposal.payload?.url || "").trim();
    const focus = proposal.payload?.focus ? String(proposal.payload.focus).trim() : undefined;
    const res = await UrlResearchService.getInstance().fetchAndAnalyze(url, { focus });
    return {
      success: res.found,
      ...res,
    };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, error: "Read-only URL fetch has no side effects" };
  }
}

export class ProposeTaskBatchAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const p = proposal.payload || {};
    if (!p.title || typeof p.title !== "string" || !p.title.trim()) {
      return { valid: false, reason: "A title is required for the action plan." };
    }
    if (!Array.isArray(p.tasks) || p.tasks.length === 0) {
      return { valid: false, reason: "Include at least one actionable step." };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    if (!isDbConnected()) throw new Error("Database not connected for propose_task_batch");
    const { TaskBatchProposal } = await import("../../server/db/models/TaskBatchProposal");
    const p = proposal.payload || {};
    const title = String(p.title).trim();

    let capacityReport = null;
    try {
      capacityReport = await CapacitySlotFinder.getInstance().findSlots(userId, {
        horizonDays: 14,
        sessionDurationMinutes: 60,
        slotsPerDay: 1,
      });
    } catch {
      capacityReport = null;
    }

    const used = new Set<string>();
    const todayStr = new Date().toISOString().slice(0, 10);
    const normalizedTasks = p.tasks
      .filter((t: any) => t && String(t.title || "").trim())
      .map((t: any, idx: number) => {
        const dueDate =
          typeof t.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)
            ? t.dueDate
            : todayStr;
        const estMin =
          Number.isFinite(Number(t.estimatedMinutes)) && Number(t.estimatedMinutes) >= 10
            ? Math.min(240, Math.round(Number(t.estimatedMinutes)))
            : 45;
        let dueTime =
          typeof t.dueTime === "string" && /^\d{1,2}:\d{2}$/.test(t.dueTime.trim())
            ? t.dueTime.trim()
            : undefined;
        if (!dueTime) {
          dueTime = assignSlotToDate(dueDate, capacityReport, used, estMin).dueTime;
        } else {
          const [hh, mm] = dueTime.split(":");
          dueTime = `${hh.padStart(2, "0")}:${mm}`;
          used.add(`${dueDate}|${dueTime}`);
        }
        return {
          title: String(t.title).trim(),
          description: t.description ? String(t.description).trim() : undefined,
          dueDate,
          dueTime,
          estimatedMinutes: estMin,
          priority: ["low", "medium", "high"].includes(t.priority) ? t.priority : idx === p.tasks.length - 1 ? "high" : "medium",
        };
      });

    // Supersede any older pending batch with the same title
    await TaskBatchProposal.updateMany(
      { userId: String(userId), status: "pending", title },
      { $set: { status: "discarded" } }
    ).catch(() => {});

    const doc = await TaskBatchProposal.create({
      userId: String(userId),
      status: "pending",
      title,
      goalId: p.goalId ? String(p.goalId) : undefined,
      goalTitle: p.goalTitle ? String(p.goalTitle) : undefined,
      milestoneId: p.milestoneId ? String(p.milestoneId) : undefined,
      milestoneTitle: p.milestoneTitle ? String(p.milestoneTitle) : undefined,
      parentTaskId: p.parentTaskId ? String(p.parentTaskId) : undefined,
      parentTaskTitle: p.parentTaskTitle ? String(p.parentTaskTitle) : undefined,
      tasks: normalizedTasks,
    });

    const batchId = String(doc._id);
    const batch = {
      batchId,
      title,
      goalId: doc.goalId,
      goalTitle: doc.goalTitle,
      milestoneId: doc.milestoneId,
      milestoneTitle: doc.milestoneTitle,
      parentTaskId: doc.parentTaskId,
      parentTaskTitle: doc.parentTaskTitle,
      tasks: normalizedTasks,
    };

    return {
      success: true,
      batchId,
      batch,
      data: { batchId, batch },
    };
  }

  async compensate(_proposal: ActionProposal, previousResult: any, userId: string): Promise<CompensationResult> {
    if (previousResult?.batchId && isDbConnected()) {
      const { TaskBatchProposal } = await import("../../server/db/models/TaskBatchProposal");
      await TaskBatchProposal.updateOne({ _id: previousResult.batchId, userId }, { $set: { status: "discarded" } });
    }
    return { compensated: true, reversalDetails: "Discarded pending task batch proposal" };
  }
}

export class ReviseTaskBatchAdapter implements IKernelActionAdapter {
  async validatePreconditions(): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    if (!isDbConnected()) throw new Error("Database not connected for revise_task_batch");
    const { TaskBatchProposal } = await import("../../server/db/models/TaskBatchProposal");
    const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
    const p = proposal.payload || {};
    const safeId = toSafeObjectIdString(p.batchId);
    const pending: any = safeId
      ? await TaskBatchProposal.findOne({ _id: safeId, userId, status: "pending" })
      : await TaskBatchProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });

    if (!pending) {
      return { success: false, error: "No pending action plan draft found to update." };
    }

    let nextTitle = pending.title;
    let nextTasks = Array.isArray(pending.tasks) ? pending.tasks : [];

    if (p.updates && Array.isArray(p.updates.tasks)) {
      nextTasks = p.updates.tasks;
      if (p.updates.title) nextTitle = String(p.updates.title).trim();
    } else if (p.modificationInstructions && process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== "mock_key_for_dev") {
      const mergePrompt = `Update this pending LifeOS task batch strictly according to the user's instructions.
Existing Batch:
${JSON.stringify({ title: pending.title, tasks: pending.tasks }, null, 2)}

Requested Changes: "${p.modificationInstructions}"

Return ONLY strict JSON:
{ "title": string, "tasks": [{ "title": string, "description"?: string, "dueDate": "YYYY-MM-DD", "dueTime": "HH:MM", "estimatedMinutes": number, "priority": "low"|"medium"|"high" }] }`;
      const raw = await invokeLifeOSChat({
        messages: [{ role: "user", content: mergePrompt }],
        model: resolveGroqModel(),
        temperature: 0,
        maxTokens: 2000,
      });
      const cleaned = cleanLLMResponse(raw);
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start !== -1 && end > start) {
        const parsed = JSON.parse(cleaned.slice(start, end + 1));
        if (Array.isArray(parsed?.tasks) && parsed.tasks.length > 0) {
          nextTasks = parsed.tasks;
          if (parsed.title) nextTitle = String(parsed.title).trim();
        }
      }
    }

    await TaskBatchProposal.updateOne(
      { _id: pending._id },
      { $set: { title: nextTitle, tasks: nextTasks } }
    );

    const batch = {
      batchId: String(pending._id),
      title: nextTitle,
      goalId: pending.goalId,
      goalTitle: pending.goalTitle,
      milestoneId: pending.milestoneId,
      milestoneTitle: pending.milestoneTitle,
      parentTaskId: pending.parentTaskId,
      parentTaskTitle: pending.parentTaskTitle,
      tasks: nextTasks,
    };
    return {
      success: true,
      batchId: String(pending._id),
      batch,
      data: { batchId: String(pending._id), batch, updated: true },
    };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Revision superseded by next edit" };
  }
}

export class ConfirmTaskBatchAdapter implements IKernelActionAdapter {
  async validatePreconditions(): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    if (!isDbConnected()) throw new Error("Database not connected for confirm_task_batch");
    const { TaskBatchProposal } = await import("../../server/db/models/TaskBatchProposal");
    const { Task } = await import("../../server/db/models/Task");
    const { Goal } = await import("../../server/db/models/Goal");
    const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
    const p = proposal.payload || {};
    const safeId = toSafeObjectIdString(p.batchId);
    const pending: any = safeId
      ? await TaskBatchProposal.findOne({ _id: safeId, userId, status: "pending" })
      : await TaskBatchProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });

    if (!pending) {
      return { success: false, error: "I couldn't find a pending action plan to confirm." };
    }

    if (p.action === "reject") {
      await TaskBatchProposal.updateOne({ _id: pending._id }, { $set: { status: "discarded" } });
      return { success: true, rejected: true, title: pending.title, data: { rejected: true, title: pending.title } };
    }

    const goalOid = toSafeObjectIdString(pending.goalId) ? new mongoose.Types.ObjectId(String(pending.goalId)) : null;
    const parentTaskOid = toSafeObjectIdString(pending.parentTaskId)
      ? new mongoose.Types.ObjectId(String(pending.parentTaskId))
      : null;

    const createdIds: string[] = [];
    for (const item of pending.tasks || []) {
      const doc = await Task.create({
        userId: String(userId),
        title: String(item.title).trim(),
        description: item.description ? String(item.description).trim() : "",
        dueDate: item.dueDate,
        dueTime: item.dueTime || null,
        priority: item.priority || "medium",
        status: "pending",
        goalId: goalOid,
        milestoneId: pending.milestoneId || null,
        parentTaskId: parentTaskOid,
        metadata: {
          estimatedDuration: Number(item.estimatedMinutes) || 45,
          goalTitle: pending.goalTitle || null,
          milestoneTitle: pending.milestoneTitle || null,
        },
      });
      createdIds.push(String(doc._id));
    }

    if (goalOid && pending.milestoneId && createdIds.length > 0) {
      await Goal.updateOne(
        { _id: goalOid, "milestones.milestoneId": pending.milestoneId },
        { $addToSet: { "milestones.$.linkedTaskIds": { $each: createdIds } } }
      ).catch(() => {});
    }

    await TaskBatchProposal.updateOne({ _id: pending._id }, { $set: { status: "confirmed" } });

    return {
      success: true,
      batchId: String(pending._id),
      title: pending.title,
      createdCount: createdIds.length,
      createdTaskIds: createdIds,
      invalidationTags: ["tasks", "goals", "timeline", "surface"],
      data: {
        batchId: String(pending._id),
        title: pending.title,
        createdCount: createdIds.length,
        createdTaskIds: createdIds,
      },
    };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, error: "Batch task creation requires explicit task deletion" };
  }
}

export class DiscardTaskBatchAdapter implements IKernelActionAdapter {
  async validatePreconditions(): Promise<{ valid: boolean; reason?: string }> {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    if (!isDbConnected()) throw new Error("Database not connected for discard_task_batch");
    const { TaskBatchProposal } = await import("../../server/db/models/TaskBatchProposal");
    const { toSafeObjectIdString } = await import("./utils/entityIdGuard");
    const safeId = toSafeObjectIdString(proposal.payload?.batchId);
    const filter: Record<string, any> = safeId ? { _id: safeId, userId } : { userId, status: "pending" };
    await TaskBatchProposal.updateMany(filter, { $set: { status: "discarded" } });
    return { success: true, discarded: true };
  }

  async compensate(): Promise<CompensationResult> {
    return { compensated: false, reversalDetails: "Proposal discard is terminal" };
  }
}
