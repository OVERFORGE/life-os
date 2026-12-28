import { GoalProposal } from "../../../server/db/models/GoalProposal";
import { handleCreateGoal } from "./handleCreateGoal";
import { cleanLLMResponse } from "../../../shared/groq";
import { invokeLifeOSChat } from "../../../shared/langchain/LifeOSChatModel";
import { requireKernelBinding } from "../../../persistence/KernelAppBindings";
const upsertCatalogDocWithOutbox = (...args: any[]) => requireKernelBinding("catalogMutationEngine").upsertCatalogDocWithOutbox(...args);

export interface ConfirmGoalPayload {
    action?: "confirm" | "reject" | "modify";
    updates?: Record<string, any>;
    goalId?: string;
    modificationInstructions?: string;
}

export async function handleConfirmGoal(input: string | ConfirmGoalPayload, userId: string, model?: string) {
    // Load the most recent pending proposal
    const pending = await GoalProposal.findOne({ userId, status: "pending" }).sort({ createdAt: -1 });

    if (!pending) {
        return {
            type: "confirm_goal",
            success: false,
            error: "No pending goal proposal found. Please describe the goal you want to create first.",
        };
    }

    const structuredInput: ConfirmGoalPayload =
        typeof input === "string"
            ? { action: "confirm" }
            : input || { action: "confirm" };

    if (structuredInput.action === "reject") {
        await upsertCatalogDocWithOutbox({
            userId,
            model: GoalProposal,
            filter: { _id: pending._id, userId },
            aggregateType: "goal_proposal",
            eventType: "domain.goal_proposal.updated",
            domain: "goals",
            updateFields: { status: "rejected" },
            options: { source: "kernel.confirm_goal.reject" },
        });
        return {
            type: "confirm_goal",
            success: true,
            data: { rejected: true, ai_instruction: "Pending goal proposal cancelled." },
        };
    }

    if (structuredInput.action === "modify") {
        const modificationSummary =
            structuredInput.modificationInstructions ||
            JSON.stringify(structuredInput.updates || {});
        // Let LLM merge the structured changes into the existing proposal
        const mergePrompt = `
You are updating an existing goal/habit proposal based on structured user changes.

Existing Proposal:
${JSON.stringify(pending.proposal, null, 2)}

Requested Changes: ${modificationSummary}

Apply ONLY the specified changes. Keep everything else the same.
CRITICAL: When updating a "finite_deliverable" goal, preserve EVERY milestone's existing "tasks" array (title, dueDate, dueTime, estimatedMinutes, priority) unless the user explicitly asked to remove or change them.
Return the full updated proposal as strict JSON supporting BOTH natures:
{
  "title": "...",
  "description": "...",
  "nature": "habitual_cadence" | "finite_deliverable",
  "type": "performance" | "identity" | "maintenance",
  "cadence": "daily" | "weekly" | "flexible",
  "rules": { "minActiveDaysPerWeek": 4, "graceDaysPerWeek": 2 },
  "horizon": "1 Month" | "3 Months" | "6 Months" | "1 Year" | "Custom",
  "targetCompletionDate": "YYYY-MM-DD" | null,
  "definitionOfDone": "..." | null,
  "signals": [ { "key": "physical.gym", "weight": 40, "direction": "higher_better", "targetDaysPerWeek": 4 } ],
  "newSignals": [],
  "milestones": [ { "title": "...", "targetDate": "YYYY-MM-DD", "tasks": [ { "title": "...", "dueDate": "YYYY-MM-DD", "dueTime": "HH:MM", "estimatedMinutes": 45 } ] } ]
}
Preserve canonical signal keys (physical.gym, physical.steps, sleep.hours, mental.energy, etc.), use integer percentage weights summing to 100, and include targetDaysPerWeek (1-7) per signal.
`;
        try {
            const res = await invokeLifeOSChat({
                messages: [{ role: "user", content: mergePrompt }],
                temperature: 0,
                maxTokens: 2400,
                model,
            });
            const cleaned = cleanLLMResponse(res);
            let merged: any;
            try {
                merged = JSON.parse(cleaned);
            } catch {
                const start = cleaned.indexOf("{");
                const end = cleaned.lastIndexOf("}");
                if (start !== -1 && end > start) {
                    merged = JSON.parse(cleaned.slice(start, end + 1));
                } else {
                    throw new Error("Could not parse updated draft.");
                }
            }
            if (Array.isArray(merged?.milestones)) {
                const { normalizeGoalMilestones } = await import("../utils/goalMilestoneNormalizer");
                merged.milestones = normalizeGoalMilestones(merged.milestones);
            }
            await upsertCatalogDocWithOutbox({
                userId,
                model: GoalProposal,
                filter: { _id: pending._id, userId },
                aggregateType: "goal_proposal",
                eventType: "domain.goal_proposal.updated",
                domain: "goals",
                updateFields: { proposal: merged, status: "pending" },
                options: { source: "kernel.confirm_goal.modify" },
            });
            pending.proposal = merged;
            pending.status = "pending"; // keep pending

            return {
                type: "confirm_goal",
                success: true,
                proposalId: String(pending._id),
                proposal: pending.proposal,
                data: {
                    updated: true,
                    proposalId: String(pending._id),
                    proposal: pending.proposal,
                    ai_instruction: `The goal proposal has been updated based on the user's changes.`,
                },
            };
        } catch (e: any) {
            return { type: "confirm_goal", success: false, error: "Failed to apply changes: " + e.message };
        }
    }

    // User confirmed — create the goal from the proposal
    const result = await handleCreateGoal(pending.proposal, userId);

    if (result.success) {
        await upsertCatalogDocWithOutbox({
            userId,
            model: GoalProposal,
            filter: { _id: pending._id, userId },
            aggregateType: "goal_proposal",
            eventType: "domain.goal_proposal.updated",
            domain: "goals",
            updateFields: { status: "confirmed" },
            options: { source: "kernel.confirm_goal.confirm" },
        });
        return {
            ...result,
            type: "confirm_goal",
            data: {
                ...result.data,
                ai_instruction: `SUCCESS. The goal "${pending.proposal.title}" has been officially created and is now active in the system. Confirm this clearly to the user and encourage them to start tracking.`,
            },
        };
    }

    return result;
}
