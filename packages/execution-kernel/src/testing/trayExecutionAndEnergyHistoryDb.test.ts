import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import {
  StartExecutionAdapter,
  PauseExecutionAdapter,
  DeferExecutionAdapter,
  CompleteTaskAdapter,
} from "../orchestration/kernel/DefaultActionAdapters";
import { InteractionSurfaceService } from "../experience/surface/InteractionSurfaceService";
import { checkinSuppressionEngine } from "../worldv2/CheckinSuppressionEngine";
import { dailyCheckinScheduler } from "../worldv2/DailyCheckinScheduler";

describe("Tray Execution Lifecycle, Clock-Skew Clamping & Suppression Suite", () => {
  const userId = new mongoose.Types.ObjectId().toString();

  before(async () => {
    await connectIsolatedTestDB({
      dbName: "life-os-tray-exec-test",
      useMemoryReplSet: true,
    });
    const { User } = await import("../../../../apps/web/server/db/models/User");
    const { Task } = await import("../../../../apps/web/server/db/models/Task");
    const { TemporalOccurrence } = await import("../../../../apps/web/server/db/models/TemporalOccurrence");
    const { ExecutionChronicle } = await import("../../../../apps/web/server/db/models/ExecutionChronicle");
    await Promise.all([
      User.syncIndexes(),
      Task.syncIndexes(),
      TemporalOccurrence.syncIndexes(),
      ExecutionChronicle.syncIndexes(),
    ]);
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    const { User } = await import("../../../../apps/web/server/db/models/User");
    const { Task } = await import("../../../../apps/web/server/db/models/Task");
    const { TemporalOccurrence } = await import("../../../../apps/web/server/db/models/TemporalOccurrence");
    const { ExecutionChronicle } = await import("../../../../apps/web/server/db/models/ExecutionChronicle");
    await Promise.all([
      User.deleteMany({}),
      Task.deleteMany({}),
      TemporalOccurrence.deleteMany({}),
      ExecutionChronicle.deleteMany({}),
    ]);
    await User.create({
      _id: new mongoose.Types.ObjectId(userId),
      name: "Test User",
      email: `tray_${userId}@test.local`,
      settings: { timezone: "Asia/Kolkata" },
      preferences: { usualSleepTime: "23:30", usualWakeTime: "07:30", energyCheckinCount: 4 },
    });
  });

  it("1. StartExecutionAdapter clamps ahead-of-server clock skew, marks Task in_progress, and resolves ACTIVE", async () => {
    const { Task } = await import("../../../../apps/web/server/db/models/Task");
    const { ExecutionChronicle } = await import("../../../../apps/web/server/db/models/ExecutionChronicle");

    const task: any = await Task.create({
      userId,
      title: "Deep Architecture Review",
      status: "pending",
      priority: "high",
      dueDate: "2026-12-02",
      dueTime: "10:00",
      metadata: { estimatedDuration: 45, energyCost: 4 },
    });

    const adapter = new StartExecutionAdapter();
    const clientAheadMs = Date.now() + 60_000;
    const res = await adapter.execute(
      {
        id: "prop_start_skew",
        domain: "productivity",
        actionType: "start_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: {
          occurrenceId: `task_occ_${task._id}`,
          taskId: String(task._id),
          startedAtMs: clientAheadMs,
          plannedDurationMinutes: 45,
          source: "desktop_heartbeat",
        },
        rationale: "Start from tray",
        reversibility: "atomic_single_doc",
        idempotencyKey: "idem_start_skew",
      },
      userId
    );

    assert.equal(res.success, true);
    assert.ok(res.startedAtMs <= Date.now(), "startedAtMs must be clamped <= serverNow");

    const updatedTask: any = await Task.findById(task._id).lean();
    assert.equal(updatedTask.status, "in_progress");

    const chronicles: any[] = await ExecutionChronicle.find({ userId }).lean();
    assert.equal(chronicles.length, 1);
    assert.equal(chronicles[0].endedAtMs, 0);

    const surface = await InteractionSurfaceService.getInstance().computeSurfaceProjection(userId, {
      referenceTimeMs: Date.now(),
      occurrences: [],
      chronicles: chronicles.map((c) => ({
        chronicleId: c.chronicleId,
        userId: c.userId,
        occurrenceId: c.occurrenceId,
        entityType: c.entityType,
        entityId: c.entityId,
        title: c.title,
        startedAtMs: c.startedAtMs,
        endedAtMs: c.endedAtMs,
        durationMinutes: c.durationMinutes,
        interruptionsCount: c.interruptionsCount || 0,
        source: c.source,
        createdAt: Date.now(),
      })),
    });

    assert.equal(surface.activeExecution?.status, "ACTIVE");
    assert.equal(surface.activeExecution?.title, "Deep Architecture Review");
  });

  it("2. PauseExecutionAdapter transitions to PAUSED instead of bouncing back to PROPOSAL_PENDING", async () => {
    const { Task } = await import("../../../../apps/web/server/db/models/Task");
    const { ExecutionChronicle } = await import("../../../../apps/web/server/db/models/ExecutionChronicle");

    const task: any = await Task.create({
      userId,
      title: "Focus Sprint",
      status: "in_progress",
      dueDate: "2026-12-02",
      metadata: { estimatedDuration: 30, energyCost: 3 },
    });

    await new StartExecutionAdapter().execute(
      {
        id: "prop_start_p",
        domain: "productivity",
        actionType: "start_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: { occurrenceId: `task_occ_${task._id}`, taskId: String(task._id), startedAtMs: Date.now() - 120_000 },
        rationale: "Start",
        reversibility: "atomic_single_doc",
        idempotencyKey: "idem_start_p",
      },
      userId
    );

    const pauseRes = await new PauseExecutionAdapter().execute(
      {
        id: "prop_pause_p",
        domain: "productivity",
        actionType: "pause_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: { occurrenceId: `task_occ_${task._id}`, taskId: String(task._id), pausedAtMs: Date.now() },
        rationale: "Pause",
        reversibility: "atomic_single_doc",
        idempotencyKey: "idem_pause_p",
      },
      userId
    );

    assert.equal(pauseRes.status, "PAUSED");

    const chronicles: any[] = await ExecutionChronicle.find({ userId }).lean();
    assert.equal(chronicles[0].isPaused, true);

    const surface = await InteractionSurfaceService.getInstance().computeSurfaceProjection(userId, {
      referenceTimeMs: Date.now(),
      occurrences: [],
      chronicles: chronicles.map((c) => ({
        chronicleId: c.chronicleId,
        userId: c.userId,
        occurrenceId: c.occurrenceId,
        entityType: c.entityType,
        entityId: c.entityId,
        title: c.title,
        startedAtMs: c.startedAtMs,
        endedAtMs: c.endedAtMs,
        durationMinutes: c.durationMinutes,
        isPaused: Boolean(c.isPaused),
        pausedAtMs: c.pausedAtMs,
        interruptionsCount: c.interruptionsCount || 0,
        source: c.source,
        createdAt: Date.now(),
      })),
    });

    assert.equal(surface.activeExecution?.status, "PAUSED");
  });

  it("3. DeferExecutionAdapter extends active duration in extend mode and reschedules in user timezone in defer mode", async () => {
    const { Task } = await import("../../../../apps/web/server/db/models/Task");
    const { ExecutionChronicle } = await import("../../../../apps/web/server/db/models/ExecutionChronicle");

    const task: any = await Task.create({
      userId,
      title: "Extendable Block",
      status: "pending",
      dueDate: "2026-12-02",
      dueTime: "10:00",
      metadata: { estimatedDuration: 30, energyCost: 3 },
    });

    await new StartExecutionAdapter().execute(
      {
        id: "prop_start_d",
        domain: "productivity",
        actionType: "start_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: { occurrenceId: `task_occ_${task._id}`, taskId: String(task._id), plannedDurationMinutes: 30 },
        rationale: "Start",
        reversibility: "atomic_single_doc",
        idempotencyKey: "idem_start_d",
      },
      userId
    );

    const extRes = await new DeferExecutionAdapter().execute(
      {
        id: "prop_ext_d",
        domain: "productivity",
        actionType: "defer_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: { occurrenceId: `task_occ_${task._id}`, taskId: String(task._id), deferMinutes: 15, mode: "extend" },
        rationale: "Extend +15m",
        reversibility: "reversible_with_compensation",
        idempotencyKey: "idem_ext_d",
      },
      userId
    );
    assert.equal(extRes.status, "EXTENDED");

    const chronAfterExt: any = await ExecutionChronicle.findOne({ entityId: String(task._id) }).lean();
    assert.equal(chronAfterExt.durationMinutes, 45);

    const defRes = await new DeferExecutionAdapter().execute(
      {
        id: "prop_def_d",
        domain: "productivity",
        actionType: "defer_execution",
        targetEntityId: `task_occ_${task._id}`,
        payload: { occurrenceId: `task_occ_${task._id}`, taskId: String(task._id), deferMinutes: 30, mode: "defer" },
        rationale: "Defer +30m",
        reversibility: "reversible_with_compensation",
        idempotencyKey: "idem_def_d",
      },
      userId
    );
    assert.equal(defRes.status, "DEFERRED");

    const taskAfterDefer: any = await Task.findById(task._id).lean();
    assert.equal(taskAfterDefer.status, "pending");
    assert.ok(/^\d{2}:\d{2}$/.test(taskAfterDefer.dueTime));
  });

  it("4. CompleteTaskAdapter completes standalone TemporalOccurrence cleanly without Task doc", async () => {
    const { TemporalOccurrence } = await import("../../../../apps/web/server/db/models/TemporalOccurrence");
    const occId = `occ_standalone_${Date.now()}`;
    await TemporalOccurrence.create({
      occurrenceId: occId,
      userId,
      title: "Standalone Focus Block",
      kind: "WORK_SESSION",
      dateOnly: "2026-12-02",
      plannedInterval: {
        dateOnly: "2026-12-02",
        startMinute: 600,
        endMinute: 630,
        durationMinutes: 30,
        startIsoUtc: new Date().toISOString(),
        endIsoUtc: new Date(Date.now() + 30 * 60_000).toISOString(),
        timezone: "Asia/Kolkata",
        isMidnightCrossing: false,
      },
      locationContext: { category: "CUSTOM", label: "Desk", requiresPhysicalTransit: false },
      rigidity: "ELASTIC",
      status: "IN_PROGRESS",
    });

    const res = await new CompleteTaskAdapter().execute(
      {
        id: "prop_comp_occ",
        domain: "productivity",
        actionType: "complete_task",
        targetEntityId: occId,
        payload: { occurrenceId: occId, taskId: occId },
        rationale: "Complete standalone block",
        reversibility: "atomic_single_doc",
        idempotencyKey: "idem_comp_occ",
      },
      userId
    );

    assert.equal(res.success, true);
    assert.equal(res.status, "COMPLETED");
    const occAfter: any = await TemporalOccurrence.findOne({ occurrenceId: occId }).lean();
    assert.equal(occAfter.status, "COMPLETED");
  });

  it("5. Voluntary energy report suppresses nearby +/-60m check-in slot while preserving distant slots", () => {
    const wakeMs = Date.UTC(2026, 11, 2, 2, 30); // 08:00 IST
    const schedule = dailyCheckinScheduler.computeSchedule({
      userId,
      wakeTimestampUtc: wakeMs,
      usualSleepTime: "23:30",
      timezone: "Asia/Kolkata",
      energyCheckinCount: 4,
    });

    const slot1 = schedule.slots.find((s) => s.slotIndex === 1)!;
    const slot2 = schedule.slots.find((s) => s.slotIndex === 2)!;

    const supp = checkinSuppressionEngine.suppressForVoluntaryEnergy(
      schedule,
      "mut_voluntary_energy_1",
      slot1.scheduledAtUtc + 20 * 60_000,
      "DIRECT_USER",
      1.0
    );

    assert.equal(supp.slots.find((s) => s.slotIndex === 1)?.status, "SUPPRESSED", "Slot 1 within +/-60m must be suppressed");
    assert.equal(supp.slots.find((s) => s.slotIndex === 2)?.status, slot2.status, "Distant Slot 2 must stay active");
  });
});
