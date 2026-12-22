import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { Task } from "../../../../apps/web/server/db/models/Task";
import {
  validateAndNormalizeTaskCreate,
  evaluateTaskTriage,
} from "../validation/TaskSchemaValidator";
import { AuthoritativeEntityResolver } from "../orchestration/context/AuthoritativeEntityResolver";
import { handleCreateTask } from "../orchestration/kernel/adapters/handleCreateTask";
import { handleUpdateTask } from "../orchestration/kernel/adapters/handleUpdateTask";
import { SemanticIntentInterpreter } from "../orchestration/semantic/SemanticIntentInterpreter";
import { setMockGroqChat } from "../shared/groq";

describe("Task Schema Validation, Inflection Resolution, Update Rename & Fail-Closed Interpreter", () => {
  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-task-schema-chat-test" });
  });

  after(async () => {
    setMockGroqChat(undefined);
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  it("TaskSchemaValidator enforces 1-5 energy scale, triage thresholds, and 2h urgency guardrail; handleCreateTask preserves local dueTime + reminders", async () => {
    // 2026-11-28T10:00:00Z = 2026-11-28 15:30 IST (Asia/Calcutta)
    const refMs = Date.parse("2026-11-28T10:00:00.000Z");

    const trivial = validateAndNormalizeTaskCreate(
      {
        title: "Boil milk",
        dueDate: "2026-11-28",
        dueTime: "22:15",
        priority: "low",
        energyCost: 1,
        estimatedDuration: 10,
      },
      { timezone: "Asia/Calcutta", referenceTimeMs: refMs }
    );

    assert.equal(trivial.valid, true);
    if (!trivial.valid) return;
    assert.equal(trivial.data.dueDate, "2026-11-28");
    assert.equal(trivial.data.dueTime, "22:15");
    assert.equal(trivial.data.metadata.energyCost, 1);
    assert.equal(trivial.data.priority, "low");

    const trivialTriage = evaluateTaskTriage(trivial.data);
    assert.equal(trivialTriage.isTrivial, true);
    assert.equal(trivialTriage.requiresReviewCard, false);

    // Energy > 2 out of 5 -> substantial review card required
    const substantial = validateAndNormalizeTaskCreate(
      {
        title: "Prepare system architecture slides",
        dueDate: "2026-11-29",
        priority: "medium",
        energyCost: 9, // out-of-range clamped to 5
        estimatedDuration: 60,
      },
      { timezone: "Asia/Calcutta", referenceTimeMs: refMs }
    );
    assert.equal(substantial.valid, true);
    if (!substantial.valid) return;
    assert.equal(substantial.data.metadata.energyCost, 5);
    const substantialTriage = evaluateTaskTriage(substantial.data);
    assert.equal(substantialTriage.isTrivial, false);
    assert.equal(substantialTriage.requiresReviewCard, true);

    // Within 2 hours (15:30 IST -> 16:30 IST) for non-trivial task auto-upgrades priority from low to medium
    const urgent = validateAndNormalizeTaskCreate(
      {
        title: "Submit report",
        dueDate: "2026-11-28",
        dueTime: "16:30",
        priority: "low",
        energyCost: 3,
        estimatedDuration: 45,
      },
      { timezone: "Asia/Calcutta", referenceTimeMs: refMs }
    );
    assert.equal(urgent.valid, true);
    if (!urgent.valid) return;
    assert.equal(urgent.data.priority, "medium");

    // handleCreateTask converts local dueTime in Asia/Calcutta to UTC reminder ISO
    const user = await User.create({
      name: "Reminder User",
      email: "reminder_tz@test.local",
      settings: { timezone: "Asia/Calcutta" },
    });
    const created = await handleCreateTask(
      {
        title: "Boil milk",
        dueDate: "2026-11-28",
        dueTime: "22:15",
        priority: "low",
        energyCost: 1,
        estimatedDuration: 10,
        timezone: "Asia/Calcutta",
        referenceTimeMs: refMs,
      },
      String(user._id)
    );
    assert.equal(created.success, true);
    assert.equal(created.dueTime, "22:15");
    const saved = await Task.findById(created.taskId).lean();
    assert.equal((saved as any)?.dueTime, "22:15");
    assert.equal(new Date((saved as any)?.reminders?.[0]).toISOString(), "2026-11-28T16:45:00.000Z");
  });

  it("AuthoritativeEntityResolver matches inflected expressions like 'doing my homework' to 'Do homework'", async () => {
    const user = await User.create({
      name: "Homework User",
      email: "hw_resolver@test.local",
      settings: { timezone: "Asia/Calcutta" },
    });
    const task = await Task.create({
      userId: String(user._id),
      title: "Do homework",
      dueDate: "2026-11-28",
      status: "pending",
      priority: "medium",
    });

    const outcome = await AuthoritativeEntityResolver.getInstance().resolveEntity({
      userId: String(user._id),
      rawExpression: "doing my homework",
      entityType: "task",
      statusFilter: "pending",
    });

    assert.equal(outcome.status, "RESOLVED");
    assert.equal(outcome.entityId, String(task._id));
    assert.equal(outcome.title, "Do homework");
  });

  it("handleUpdateTask renames task using newTitle without clobbering title", async () => {
    const user = await User.create({
      name: "Rename User",
      email: "rename_task@test.local",
      settings: { timezone: "Asia/Calcutta" },
    });
    const task = await Task.create({
      userId: String(user._id),
      title: "Do homework",
      dueDate: "2026-11-28",
      status: "pending",
      priority: "medium",
    });

    const res = await handleUpdateTask(
      {
        taskId: String(task._id),
        title: "Do homework",
        targetEntityTitle: "Do homework",
        newTitle: "Complete math homework",
        timezone: "Asia/Calcutta",
      },
      String(user._id)
    );

    assert.equal(res.success, true);
    assert.equal(res.title, "Complete math homework");
    assert.equal((res as any).task?.title, "Complete math homework");

    const updatedDoc = await Task.findById(task._id).lean();
    assert.equal((updatedDoc as any)?.title, "Complete math homework");
  });

  it("SemanticIntentInterpreter fails closed to OPERATION_AMBIGUOUS on non-JSON LLM output instead of CASUAL_DIALOGUE", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "test_key_for_mock";
    let calls = 0;
    setMockGroqChat(async () => {
      calls += 1;
      return "Sure! I can help you with your task whenever you are ready.";
    });

    try {
      const interpreter = SemanticIntentInterpreter.getInstance();
      const turn = await interpreter.interpret("Rename my homework task to math homework", {
        userId: "user_fail_closed_test",
        conversationId: "conv_fail_closed_test",
        timezone: "Asia/Calcutta",
        referenceTimeMs: Date.now(),
        activeFocus: null,
        recentEntities: [],
        pendingOperation: null,
        recentHistory: [],
        knownTasks: [],
        knownGoals: [],
      });

      assert.equal(calls, 2); // initial attempt + 1 strict JSON retry
      assert.equal(turn.ambiguityStatus, "OPERATION_AMBIGUOUS");
      assert.equal(turn.clarification?.required, true);
      assert.equal(turn.operations.length, 0);
    } finally {
      setMockGroqChat(undefined);
      if (prevKey === undefined) {
        delete process.env.GROQ_API_KEY;
      } else {
        process.env.GROQ_API_KEY = prevKey;
      }
    }
  });
});
