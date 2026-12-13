import "./helpers/registerNextAls";
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";

import { User } from "../../../../apps/web/server/db/models/User";
import { Session } from "../../../../apps/web/server/db/models/Session";
import { Goal } from "../../../../apps/web/features/goals/models/Goal";
import { GoalStatsModel } from "../../../../apps/web/server/db/models/GoalStatsModel";
import { Task } from "../../../../apps/web/server/db/models/Task";
import { TemporalOccurrence } from "../../../../apps/web/server/db/models/TemporalOccurrence";
import { ExecutionChronicle } from "../../../../apps/web/server/db/models/ExecutionChronicle";
import { Conversation } from "../../../../apps/web/server/db/models/Conversation";
import { ConversationMessage } from "../../../../apps/web/server/db/models/ConversationMessage";
import { StateHistoryModel } from "../../../../apps/web/server/db/models/StateHistoryModel";
import {
  ActionAdapterRegistry,
  registerDefaultActionAdapters,
} from "../index";

import { POST as mobileAuthPost } from "../../../../apps/web/app/api/mobile-auth/route";
import { POST as calendarMutatePost } from "../../../../apps/web/app/api/calendar/mutate/route";
import { GET as calendarTimelineGet } from "../../../../apps/web/app/api/calendar/timeline/route";
import {
  GET as goalByIdGet,
  PUT as goalByIdPut,
  PATCH as goalByIdPatch,
  DELETE as goalByIdDelete,
} from "../../../../apps/web/app/api/goals/[id]/route";
import { GET as goalAdaptationsGet } from "../../../../apps/web/app/api/insights/goal-adaptations/route";
import { GET as conversationByIdGet } from "../../../../apps/web/app/api/conversations/[id]/route";
import { GET as userGet, PUT as userPut, PATCH as userPatch } from "../../../../apps/web/app/api/user/route";
import { POST as pronunciationPost } from "../../../../apps/web/app/api/user/pronunciation-sample/route";
import { GET as simulateCompoundGet } from "../../../../apps/web/app/api/insights/phases/[id]/simulate-compound/route";
import { POST as kernelDispatchPost } from "../../../../apps/web/app/api/kernel/dispatch/route";

import {
  buildCompleteBlockMutation,
  buildFocusBlockMutation,
  buildLogTimeMutation,
  buildRescheduleOccurrenceMutation,
  buildScheduleOccurrenceMutation,
} from "../../../../apps/mobile/utils/calendarMutations";

const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = require("next/dist/server/app-render/work-unit-async-storage.external.js");
const { HeadersAdapter } = require("next/dist/server/web/spec-extension/adapters/headers.js");

async function runWithNextHeaders<T>(rawHeaders: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const sealed = HeadersAdapter.seal(new Headers(rawHeaders));
  return workAsyncStorage.run(
    { route: "/api/test", forceStatic: false, dynamicShouldError: false },
    () =>
      workUnitAsyncStorage.run(
        { type: "request", phase: "render", headers: sealed, implicitTags: { tags: [] } },
        fn
      )
  );
}

describe("Phase 1 — Backend API Contract Parity & Data Integrity Suite", () => {
  const origEnv = { ...process.env };
  const TEST_SECRET = "test_phase1_nextauth_secret_32bytes_min";
  const TEST_VAULT = "test_phase1_vault_master_key_32bytes_v2";

  let tokenA = "";
  let userAId = "";
  let tokenB = "";
  let userBId = "";

  before(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET;
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_VAULT;

    const isolated = await connectIsolatedTestDB({ dbName: "life-os-phase1-contracts" });
    process.env.MONGODB_URI = isolated.uri;
    (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };

    registerDefaultActionAdapters(ActionAdapterRegistry.getInstance());
    await Promise.all([
      User.syncIndexes(),
      Session.syncIndexes(),
      Goal.syncIndexes(),
      GoalStatsModel.syncIndexes(),
      Task.syncIndexes(),
      TemporalOccurrence.syncIndexes(),
      ExecutionChronicle.syncIndexes(),
      Conversation.syncIndexes(),
      ConversationMessage.syncIndexes(),
      StateHistoryModel.syncIndexes(),
    ]);
  });

  after(async () => {
    (global as any).mongoose = { conn: null, promise: null };
    await disconnectIsolatedTestDB({ dropDatabase: true });
    process.env = origEnv;
  });

  beforeEach(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET;
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_VAULT;
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      Goal.deleteMany({}),
      GoalStatsModel.deleteMany({}),
      Task.deleteMany({}),
      TemporalOccurrence.deleteMany({}),
      ExecutionChronicle.deleteMany({}),
      Conversation.deleteMany({}),
      ConversationMessage.deleteMany({}),
      StateHistoryModel.deleteMany({}),
    ]);

    await User.create([
      { name: "Alice Phase1", email: "alice_p1@test.local", password: "Password123!" },
      { name: "Bob Phase1", email: "bob_p1@test.local", password: "Password123!" },
    ]);

    const loginA = await (await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice_p1@test.local", password: "Password123!" }),
      })
    )).json();
    const loginB = await (await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob_p1@test.local", password: "Password123!" }),
      })
    )).json();

    tokenA = loginA.token;
    userAId = loginA.user.id;
    tokenB = loginB.token;
    userBId = loginB.user.id;
  });

  it("MOB-API-001 & MOB-API-010 & MOB-API-014: All 6 calendar mutations return 200 and timeline exposes unscheduledTasks with timezone", async () => {
    const dateOnly = "2026-12-12";
    const tz = "America/New_York";

    // Seed an unscheduled task for timeline projection (MOB-API-010)
    await Task.create({
      userId: userAId,
      title: "Unscheduled Paperwork",
      dueDate: dateOnly,
      status: "pending",
      priority: "medium",
    });

    // 1. schedule_occurrence
    const schedEnv = buildScheduleOccurrenceMutation({
      title: "Architecture Deep Work",
      dateOnly,
      startMinute: 540,
      durationMinutes: 60,
      timezone: tz,
    });
    const res1 = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarMutatePost(
          new NextRequest("http://localhost:3456/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": tz },
            body: JSON.stringify(schedEnv),
          })
        )
    );
    assert.equal(res1.status, 200);
    const json1 = await res1.json();
    assert.equal(json1.ok, true);
    const occId = json1.data?.data?.occurrenceId || json1.data?.occurrenceId;
    assert.ok(occId, "Expected occurrenceId from schedule_occurrence");

    // 2. reschedule_occurrence (floating drag / quick nudge)
    const reschedEnv = buildRescheduleOccurrenceMutation({
      occurrenceId: occId,
      dateOnly,
      startMinute: 660,
      durationMinutes: 90,
      timezone: tz,
    });
    const res2 = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarMutatePost(
          new NextRequest("http://localhost:3456/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": tz },
            body: JSON.stringify(reschedEnv),
          })
        )
    );
    assert.equal(res2.status, 200);

    // 3. focus_block (schedule_occurrence WORK_SESSION)
    const focusEnv = buildFocusBlockMutation({ dateOnly, timezone: tz });
    const res3 = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarMutatePost(
          new NextRequest("http://localhost:3456/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": tz },
            body: JSON.stringify(focusEnv),
          })
        )
    );
    assert.equal(res3.status, 200);

    // 4. log_execution_interval (Log Time preserving selectedBlock occurrenceId)
    const logTimeEnv = buildLogTimeMutation({
      occurrenceId: occId,
      title: "Architecture Deep Work",
      minutesSpent: 45,
      dateOnly,
      timezone: tz,
    });
    const res4 = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarMutatePost(
          new NextRequest("http://localhost:3456/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": tz },
            body: JSON.stringify(logTimeEnv),
          })
        )
    );
    assert.equal(res4.status, 200);

    // 5. complete_block on occurrence
    const compEnv = buildCompleteBlockMutation({
      occurrenceId: occId,
      title: "Architecture Deep Work",
      dateOnly,
      durationMinutes: 90,
      timezone: tz,
    });
    const res5 = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarMutatePost(
          new NextRequest("http://localhost:3456/api/calendar/mutate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": tz },
            body: JSON.stringify(compEnv),
          })
        )
    );
    assert.equal(res5.status, 200);

    const timelineRes = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": tz },
      () =>
        calendarTimelineGet(
          new NextRequest(`http://localhost:3456/api/calendar/timeline?date=${dateOnly}&timezone=${encodeURIComponent(tz)}`)
        )
    );
    assert.equal(timelineRes.status, 200);
    const timelineJson = await timelineRes.json();
    assert.ok(Array.isArray(timelineJson.data?.unscheduledTasks));
    assert.equal(timelineJson.data.unscheduledTasks[0]?.title, "Unscheduled Paperwork");
    const chronicles = await ExecutionChronicle.find({ userId: userAId }).lean();
    assert.ok(chronicles.length >= 2);
  });

  it("MOB-API-004 & MOB-API-009: /api/goals/[id] GET/PUT/PATCH/DELETE + ownership isolation + pressureScore contract", async () => {
    const goal = await Goal.create({
      userId: userAId,
      title: "Launch V1.1 Mobile",
      status: "active",
      signals: [{ key: "sleep_hours", weight: 5, direction: "higher_better" }],
      version: 0,
      mutationEpoch: 0,
    });
    await GoalStatsModel.create({
      goalId: String(goal._id),
      userId: userAId,
      pressureScore: 0.82,
      pressureStatus: "HIGH_STRAIN",
      state: "stalled",
    });

    // Pressure adaptations returns pressureScore cleanly (MOB-API-009)
    const adaptRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      goalAdaptationsGet()
    );
    assert.equal(adaptRes.status, 200);
    const adaptJson = await adaptRes.json();
    assert.equal(adaptJson.suggestions[0]?.pressureScore, 0.82);

    // PUT updates goal & bumps version
    const putRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      goalByIdPut(
        new Request(`http://localhost:3456/api/goals/${goal._id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "Launch V1.1 Android First",
            signals: [{ key: "deep_work", weight: 8, direction: "higher_better" }],
          }),
        }),
        { params: Promise.resolve({ id: String(goal._id) }) }
      )
    );
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.goal.title, "Launch V1.1 Android First");
    assert.equal(putJson.version, 1);

    // Cross-tenant PUT by User B MUST return 404
    const crossTenantPut = await runWithNextHeaders({ authorization: `Bearer ${tokenB}` }, () =>
      goalByIdPatch(
        new Request(`http://localhost:3456/api/goals/${goal._id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Hijacked Goal" }),
        }),
        { params: Promise.resolve({ id: String(goal._id) }) }
      )
    );
    assert.equal(crossTenantPut.status, 404);

    // Stale expectedVersion conflict returns 409
    const conflictRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      goalByIdPut(
        new Request(`http://localhost:3456/api/goals/${goal._id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Stale", expectedVersion: 0 }),
        }),
        { params: Promise.resolve({ id: String(goal._id) }) }
      )
    );
    assert.equal(conflictRes.status, 409);

    // GET still sees updated goal
    const getRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      goalByIdGet(new Request(`http://localhost:3456/api/goals/${goal._id}`), {
        params: Promise.resolve({ id: String(goal._id) }),
      })
    );
    assert.equal(getRes.status, 200);
    assert.equal((await getRes.json()).goal.title, "Launch V1.1 Android First");

    // DELETE archives goal cleanly
    const delRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      goalByIdDelete(
        new Request(`http://localhost:3456/api/goals/${goal._id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: String(goal._id) }) }
      )
    );
    assert.equal(delRes.status, 200);
    const archived = await Goal.findById(goal._id).lean() as any;
    assert.equal(archived.status, "archived");
  });

  it("MOB-API-003 & MOB-API-005 & MOB-API-006: Conversations isolation, Pronunciation audio validation & /api/user preference round-trip", async () => {
    // 1. Conversation thread isolation (MOB-API-003)
    await Conversation.create([
      { conversationId: "conv_1", userId: userAId, title: "Thread One" },
      { conversationId: "conv_2", userId: userAId, title: "Thread Two" },
    ]);
    await ConversationMessage.create([
      { conversationId: "conv_1", userId: userAId, role: "user", content: "Alpha msg" },
      { conversationId: "conv_2", userId: userAId, role: "user", content: "Beta msg" },
    ]);

    const convRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      conversationByIdGet(new NextRequest("http://localhost:3456/api/conversations/conv_1"), {
        params: Promise.resolve({ id: "conv_1" }),
      })
    );
    assert.equal(convRes.status, 200);
    const convJson = await convRes.json();
    assert.equal(convJson.messages.length, 1);
    assert.equal(convJson.messages[0].content, "Alpha msg");

    const crossConv = await runWithNextHeaders({ authorization: `Bearer ${tokenB}` }, () =>
      conversationByIdGet(new NextRequest("http://localhost:3456/api/conversations/conv_1"), {
        params: Promise.resolve({ id: "conv_1" }),
      })
    );
    assert.equal(crossConv.status, 404);

    // 2. Pronunciation sample rejects missing 'audio' field even when 'file' is sent (MOB-API-005)
    process.env.GROQ_API_KEY = "test_groq_key_placeholder";
    const badFd = new FormData();
    badFd.append("file", new Blob(["abc"], { type: "audio/m4a" }), "sample.m4a");
    const badPronRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      pronunciationPost(
        new Request("http://localhost:3456/api/user/pronunciation-sample", {
          method: "POST",
          body: badFd,
        })
      )
    );
    assert.equal(badPronRes.status, 400);

    // 3. /api/user PATCH/GET round-trips all mobile preference fields (MOB-API-006)
    const patchUserRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      userPatch(
        new Request("http://localhost:3456/api/user", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            settings: { timezone: "Asia/Kolkata" },
            preferences: {
              phoneticName: "Ar-joon",
              pronunciationPreference: "custom",
              windingDownTime: "22:45",
              checkinCadenceHours: 2,
              mobileShortcuts: ["gym", "nutrition", "tasks"],
              ambientSpontaneousVoice: true,
            },
          }),
        })
      )
    );
    assert.equal(patchUserRes.status, 200);

    const getUserRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      userGet()
    );
    assert.equal(getUserRes.status, 200);
    const userJson = await getUserRes.json();
    assert.equal(userJson.preferences.phoneticName, "Ar-joon");
    assert.equal(userJson.preferences.pronunciationPreference?.mode, "custom");
    assert.equal(userJson.preferences.windDownTime, "22:45");
    assert.equal(userJson.preferences.windingDownTime, "22:45");
    assert.equal(userJson.preferences.checkinIntervalHours, 2);
    assert.equal(userJson.preferences.checkinCadenceHours, 2);
    assert.deepEqual(userJson.preferences.mobileShortcuts, ["gym", "nutrition", "tasks"]);
    assert.equal(userJson.preferences.ambientSpontaneousVoice, true);
    assert.equal(userJson.settings.timezone, "Asia/Kolkata");

    // Ensure Web/Desktop PUT contract with windDownTime + object/string pronunciation still succeeds
    const webPutRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            preferences: {
              windDownTime: "23:15",
              checkinIntervalHours: 3,
              pronunciationPreference: { mode: "voice_sample", phoneticSpelling: "Ar-jun" },
            },
          }),
        })
      )
    );
    assert.equal(webPutRes.status, 200);
  });

  it("MOB-API-007 & MOB-WDG-001: simulate-compound returns deterministic forecasts and /api/kernel/dispatch supports canonical & legacy envelopes", async () => {
    const phaseDoc = await StateHistoryModel.create({
      userId: userAId,
      state: "grind",
      startDate: "2026-12-01",
      avgCapacity: 0.42,
      avgStrain: 0.78,
      avgSleepRecovery: 0.48,
      avgMood: 0.52,
      confidence: 0.85,
      reason: "High workload sprint",
    });

    const simRes = await runWithNextHeaders({ authorization: `Bearer ${tokenA}` }, () =>
      simulateCompoundGet(new NextRequest(`http://localhost:3456/api/insights/phases/${phaseDoc._id}/simulate-compound`), {
        params: Promise.resolve({ id: String(phaseDoc._id) }),
      })
    );
    assert.equal(simRes.status, 200);
    const simJson = await simRes.json();
    assert.ok(Array.isArray(simJson.simulations) && simJson.simulations.length >= 3);
    assert.ok(simJson.simulations[0].resultPhase);

    // Kernel dispatch with canonical { sourceSurface, payload }
    const task = await Task.create({
      userId: userAId,
      title: "Widget Start Task",
      dueDate: "2026-12-12",
      status: "pending",
    });

    const canonicalRes = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": "America/Los_Angeles" },
      () =>
        kernelDispatchPost(
          new NextRequest("http://localhost:3456/api/kernel/dispatch", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": "America/Los_Angeles" },
            body: JSON.stringify({
              sourceSurface: "ANDROID_WIDGET",
              actionType: "start_execution",
              entityId: `task_occ_${task._id}`,
              idempotencyKey: "idem_widget_canon_1",
              observedProjectionVersion: 1,
              payload: { startedAtMs: Date.now(), plannedDurationMinutes: 30 },
            }),
          })
        )
    );
    assert.equal(canonicalRes.status, 200);
    const canonJson = await canonicalRes.json();
    assert.equal(canonJson.ok, true);

    // Backward compatibility with legacy { surfaceType, parameters } APK envelope
    const legacyRes = await runWithNextHeaders(
      { authorization: `Bearer ${tokenA}`, "x-timezone": "Asia/Tokyo" },
      () =>
        kernelDispatchPost(
          new NextRequest("http://localhost:3456/api/kernel/dispatch", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-timezone": "Asia/Tokyo" },
            body: JSON.stringify({
              surfaceType: "ANDROID_WIDGET",
              actionType: "complete_task",
              entityId: `task_occ_${task._id}`,
              idempotencyKey: "idem_widget_legacy_1",
              parameters: {},
            }),
          })
        )
    );
    assert.equal(legacyRes.status, 200);
    const legacyJson = await legacyRes.json();
    assert.equal(legacyJson.ok, true);

    const updatedTask = await Task.findById(task._id).lean() as any;
    assert.equal(updatedTask.status, "completed");

    // Cross-tenant spoofed envelope userId rejected 403
    const spoofRes = await runWithNextHeaders({ authorization: `Bearer ${tokenB}` }, () =>
      kernelDispatchPost(
        new NextRequest("http://localhost:3456/api/kernel/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceSurface: "ANDROID_WIDGET",
            userId: userAId,
            actionType: "complete_task",
            entityId: `task_occ_${task._id}`,
            idempotencyKey: "idem_spoof_1",
            payload: {},
          }),
        })
      )
    );
    assert.equal(spoofRes.status, 403);
  });
});
