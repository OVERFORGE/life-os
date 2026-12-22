import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createRequestContext,
  PostCommitTaskRegistry,
  ContextHydrator,
  ExecutionCoordinator,
  PendingApprovalStore,
  StepDataResolver,
  CapabilityRegistry,
  ActionAdapterRegistry,
  registerDefaultActionAdapters,
} from "../orchestration";

describe("Phase 0–3 Unified Architecture Invariants", () => {
  it("PostCommitTaskRegistry drains tracked async work cleanly with bounded timeout", async () => {
    const registry = new PostCommitTaskRegistry();
    let completed = false;
    registry.register(
      "test-job",
      new Promise<void>((resolve) =>
        setTimeout(() => {
          completed = true;
          resolve();
        }, 25)
      )
    );
    assert.equal(registry.size, 1);
    const result = await registry.flush(500);
    assert.equal(completed, true);
    assert.equal(result.timedOut, false);
    assert.equal(registry.size, 0);
  });

  it("ContextHydrator runs independent sources in parallel and isolates timeouts/errors", async () => {
    const ctx = createRequestContext({
      userId: "user_hydrator_test",
      conversationId: "conv_1",
      environment: "test",
    });

    const hydrator = new ContextHydrator({
      loadConversation: async () => {
        await new Promise((r) => setTimeout(r, 40));
        return { conversation: { id: "conv_1" }, recentMessages: [{ role: "user", content: "hi" }], stm: {} };
      },
      loadWorldProjection: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return null;
      },
      loadTasks: async () => {
        throw new Error("tasks db unavailable");
      },
      loadGoals: async () => {
        await new Promise((r) => setTimeout(r, 40));
        return [{ id: "g1", title: "Ship V2" }];
      },
    });

    const hydrated = await hydrator.hydrate(ctx, {
      conversationTimeoutMs: 250,
      worldModelTimeoutMs: 60,
      entitiesTimeoutMs: 250,
    });

    assert.equal(hydrated.freshness.conversation.status, "FRESH");
    assert.equal(hydrated.freshness.worldModel.status, "TIMED_OUT");
    assert.equal(hydrated.freshness.tasks.status, "UNAVAILABLE");
    assert.equal(hydrated.freshness.goals.status, "FRESH");
    assert.equal(hydrated.knownGoals.length, 1);
    assert.equal(hydrated.knownTasks.length, 0);
  });

  it("PendingApprovalStore enforces HMAC signing, ownership, atomic claim, and replay protection", async () => {
    const store = PendingApprovalStore.getInstance();
    const record = await store.create({
      userId: "user_apr_1",
      conversationId: "conv_apr_1",
      executionId: "exec_apr_1",
      originTraceId: "trc_origin_1",
      domain: "productivity",
      actionType: "external_capability_action",
      capabilityURN: "productivity.email.send_message",
      providerId: "gmail",
      summary: "Send test email",
      payload: { to: ["dev@example.com"], subject: "Hello" },
      ttlMs: 60_000,
    });

    assert.equal(store.verifySignature(record), true);
    assert.equal(store.verifySignature(record, "deadbeef".repeat(8)), false);

    // Wrong user rejected
    const wrongUser = await store.claim({
      approvalId: record.approvalId,
      userId: "intruder_user",
      resumedTraceId: "trc_res_1",
    });
    assert.equal(wrongUser.ok, false);
    if (!wrongUser.ok) assert.equal(wrongUser.code, "UNAUTHORIZED");

    // Legitimate claim succeeds once
    const claimed = await store.claim({
      approvalId: record.approvalId,
      userId: "user_apr_1",
      resumedTraceId: "trc_res_2",
    });
    assert.equal(claimed.ok, true);
    if (!claimed.ok) return;

    // Duplicate concurrent claim rejected while lease is active
    const dup = await store.claim({
      approvalId: record.approvalId,
      userId: "user_apr_1",
      resumedTraceId: "trc_res_3",
    });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.code, "LEASE_ACTIVE");

    // Finalize and verify replay rejection
    const finalized = await store.finalize({
      approvalId: record.approvalId,
      leaseToken: claimed.leaseToken,
      status: "EXECUTED",
      result: { sent: true },
    });
    assert.equal(finalized, true);

    const replay = await store.claim({
      approvalId: record.approvalId,
      userId: "user_apr_1",
      resumedTraceId: "trc_res_4",
    });
    assert.equal(replay.ok, false);
    if (!replay.ok) assert.equal(replay.code, "ALREADY_RESOLVED");
  });

  it("ExecutionCoordinator pauses approval-gated capability and binds PendingApproval to origin trace", async () => {
    const ctx = createRequestContext({
      userId: "user_coord_hitl",
      conversationId: "conv_coord",
      environment: "production",
    });
    const coordinator = ExecutionCoordinator.getInstance();
    const res = await coordinator.executePlan(ctx, {
      goal: "Send status email",
      userRequest: "Email status update",
      steps: [
        {
          stepId: "s_email",
          description: "Send status update email",
          capabilityURN: "productivity.email.send_message",
          actionType: "external_capability_action",
          parameters: { to: ["team@example.com"], subject: "Status", body: "All green" },
        } as any,
      ],
    });

    assert.equal(res.status, "AWAITING_APPROVAL");
    assert.ok(res.pendingApprovalId);
    assert.ok(res.pendingApprovalSignature);
    assert.equal(res.actionsExecuted, 0);

    const stored = await PendingApprovalStore.getInstance().findById(res.pendingApprovalId!);
    assert.ok(stored);
    assert.equal(stored!.originTraceId, ctx.traceId);
    assert.equal(stored!.executionId, ctx.executionId);
  });

  it("StepDataResolver delegates solely to CapabilityRegistry and rejects unregistered URNs", () => {
    assert.equal(CapabilityRegistry.getInstance().hasCapability("phantom.nonexistent.cap"), false);
    const check = StepDataResolver.validateCapabilityContract("phantom.nonexistent.cap", {});
    assert.equal(check.valid, false);
  });

  it("DefaultActionAdapters return honest non-NO-OP compensation results for append-only telemetry", async () => {
    const registry = ActionAdapterRegistry.getInstance();
    registerDefaultActionAdapters(registry);

    for (const actionType of ["log_meal", "log_workout", "log_activity", "update_weight", "record_mental_estimate"]) {
      const adapter = registry.get(actionType);
      assert.ok(adapter && adapter.compensate, `Adapter ${actionType} must exist`);
      const comp = await adapter.compensate!(
        {
          id: `p_${actionType}`,
          domain: "health",
          actionType: actionType as any,
          payload: {},
          rationale: "test",
          reversibility: "irreversible_local",
          idempotencyKey: `k_${actionType}`,
        },
        {},
        "user_comp_test"
      );
      assert.equal(comp.compensated, false, `${actionType} must NOT fake compensated: true`);
      assert.match(comp.error || "", /APPEND_ONLY|COMPENSATION_UNAVAILABLE/);
    }
  });
});
