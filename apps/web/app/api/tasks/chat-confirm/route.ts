import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { ConversationShortTermMemory } from "@/server/db/models/ConversationShortTermMemory";
import { ConversationMessage } from "@/server/db/models/ConversationMessage";
import {
  KernelCapabilityService,
  validateAndNormalizeTaskCreate,
  type ActionProposal,
} from "@life-os/execution-kernel";

export async function POST(req: Request) {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const body = await req.json();
  const { conversationId = "default", actionId, decision = "confirm", taskDraft } = body || {};

  if (!actionId) {
    return NextResponse.json({ error: "actionId is required" }, { status: 400 });
  }

  if (decision === "cancel") {
    await Promise.all([
      ConversationShortTermMemory.updateOne(
        { conversationId, userId, "pendingOperation.operationId": actionId },
        { $set: { pendingOperation: null } }
      ),
      ConversationMessage.updateMany(
        { conversationId, userId, "taskCard.actionId": actionId },
        { $set: { status: "completed", "taskCard.status": "cancelled" } }
      ),
    ]);
    return NextResponse.json({ ok: true, status: "cancelled" });
  }

  const user = await User.findById(userId).select("settings").lean();
  const timezone =
    req.headers.get("x-timezone") ||
    taskDraft?.timezone ||
    (user as any)?.settings?.timezone ||
    "UTC";

  const validation = validateAndNormalizeTaskCreate(taskDraft || {}, {
    timezone,
    referenceTimeMs: Date.now(),
    explicitPriorityProvided: true,
  });

  if (!validation.valid) {
    return NextResponse.json(
      { ok: false, error: validation.errors.join(" ") },
      { status: 400 }
    );
  }

  const normalized = validation.data;
  const kernel = KernelCapabilityService.getInstance();
  const proposal: ActionProposal = {
    id: `act_${actionId}`,
    operationId: actionId,
    domain: "productivity",
    actionType: "create_task",
    payload: {
      ...normalized,
      energyCost: normalized.metadata.energyCost,
      estimatedDuration: normalized.metadata.estimatedDuration,
      timezone,
      referenceTimeMs: Date.now(),
      userExplicitlyConfirmedSchema: true,
    },
    rationale: "Confirmed task draft from chat card",
    reversibility: "reversible_with_compensation",
    idempotencyKey: `chat_task_card_${userId}_${actionId}`,
  };

  const propValidation = await kernel.validateActionProposals(userId, [proposal]);
  if (!propValidation.valid || propValidation.validDecisions.length === 0) {
    const reason = propValidation.rejectedProposals[0]?.reason || "Validation failed";
    return NextResponse.json({ ok: false, error: reason }, { status: 400 });
  }

  const results = await kernel.executeActionBatch(userId, propValidation.validDecisions);
  const res = results[0];
  if (!res?.success) {
    return NextResponse.json(
      { ok: false, error: res?.error || "Failed to create task" },
      { status: 500 }
    );
  }

  const createdData = res.data || {};
  const taskId = createdData.taskId || res.targetEntityId;
  const finalTitle = createdData.title || createdData.taskTitle || normalized.title;

  const activeFocus = taskId
    ? {
        entityType: "task",
        entityId: String(taskId),
        displayName: finalTitle,
        domain: "productivity",
        updatedAt: new Date(),
        lastReferencedTurnId: actionId,
      }
    : undefined;

  const stmDoc = await ConversationShortTermMemory.findOne({ conversationId, userId }).lean();
  const prevRecent: any[] = Array.isArray((stmDoc as any)?.recentEntities)
    ? (stmDoc as any).recentEntities
    : [];
  const nextRecent = activeFocus
    ? [activeFocus, ...prevRecent.filter((e) => e.entityId !== activeFocus.entityId)].slice(0, 8)
    : prevRecent;

  const finalCardUpdates = {
    status: "completed",
    "taskCard.status": "created",
    "taskCard.taskId": taskId ? String(taskId) : undefined,
    "taskCard.title": finalTitle,
    "taskCard.description": normalized.description,
    "taskCard.dueDate": createdData.dueDate || normalized.dueDate,
    "taskCard.dueTime": createdData.dueTime ?? normalized.dueTime ?? null,
    "taskCard.priority": createdData.priority || normalized.priority,
    "taskCard.recurring": normalized.recurring,
    "taskCard.goalId": createdData.goalId ?? normalized.goalId ?? null,
    "taskCard.goalTitle": createdData.goalTitle ?? taskDraft?.goalTitle ?? null,
    "taskCard.energyCost": createdData.metadata?.energyCost ?? normalized.metadata.energyCost,
    "taskCard.estimatedDuration":
      createdData.metadata?.estimatedDuration ?? normalized.metadata.estimatedDuration,
    "taskCard.subtasks": createdData.subtasks || normalized.subtasks,
  };

  await Promise.all([
    ConversationShortTermMemory.updateOne(
      { conversationId, userId },
      {
        $set: {
          pendingOperation: null,
          ...(activeFocus ? { activeFocus, recentEntities: nextRecent } : {}),
        },
      },
      { upsert: true }
    ),
    ConversationMessage.updateMany(
      { conversationId, userId, "taskCard.actionId": actionId },
      { $set: finalCardUpdates }
    ),
  ]);

  return NextResponse.json({
    ok: true,
    status: "created",
    taskId,
    taskCard: {
      ...taskDraft,
      actionId,
      status: "created",
      taskId,
      title: finalTitle,
      description: normalized.description,
      dueDate: createdData.dueDate || normalized.dueDate,
      dueTime: createdData.dueTime ?? normalized.dueTime ?? null,
      priority: createdData.priority || normalized.priority,
      recurring: normalized.recurring,
      goalId: createdData.goalId ?? normalized.goalId ?? null,
      goalTitle: createdData.goalTitle ?? taskDraft?.goalTitle ?? null,
      energyCost: createdData.metadata?.energyCost ?? normalized.metadata.energyCost,
      estimatedDuration:
        createdData.metadata?.estimatedDuration ?? normalized.metadata.estimatedDuration,
      subtasks: createdData.subtasks || normalized.subtasks,
    },
  });
}
