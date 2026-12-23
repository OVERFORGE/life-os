import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ActionAdapterRegistry,
  KernelCapabilityService,
  ExecutionCoordinator,
  PendingApprovalStore,
  CapabilityRegistry,
  ObjectiveVerificationEngine,
  createRequestContext,
  type IKernelActionAdapter,
} from "../orchestration";
import { InMemoryKernelCollection } from "../orchestration/kernel/InMemoryAuditStore";
import type { WorkflowExecutionPlan } from "../orchestration/contracts/WorkflowExecutionContracts";

function createIsolatedHarness(
  adapters: Record<string, Partial<IKernelActionAdapter> & Pick<IKernelActionAdapter, "execute">>,
  customVerifier?: ObjectiveVerificationEngine
) {
  const adapterRegistry = new ActionAdapterRegistry();
  for (const [name, adapter] of Object.entries(adapters)) {
    adapterRegistry.register(name, {
      validatePreconditions: async () => ({ valid: true }),
      ...adapter,
    });
  }
  const auditModel = new InMemoryKernelCollection();
  const receiptModel = new InMemoryKernelCollection();
  const kernel = new KernelCapabilityService(adapterRegistry, { auditModel, receiptModel });
  const approvalStore = new PendingApprovalStore();
  const coordinator = new ExecutionCoordinator(
    kernel,
    approvalStore,
    CapabilityRegistry.getInstance(),
    customVerifier || new ObjectiveVerificationEngine()
  );
  return { coordinator, kernel, approvalStore, adapterRegistry, auditModel, receiptModel };
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Workstream A: ExecutionCoordinator Correctness & Hardening", () => {
  it("1. Valid linear execution passes $ref outputs from step A to step B", async () => {
    const order: string[] = [];
    let receivedFromA: any;
    const { coordinator } = createIsolatedHarness({
      op_a: {
        execute: async () => {
          order.push("A");
          return { token: "tok_abc_123" };
        },
        compensate: async () => ({ compensated: true }),
      },
      op_b: {
        execute: async (proposal) => {
          order.push("B");
          receivedFromA = proposal.payload.inputToken;
          return { done: true };
        },
        compensate: async () => ({ compensated: true }),
      },
    });

    const ctx = createRequestContext({ userId: "u_linear", environment: "test" });
    const plan: WorkflowExecutionPlan = {
      goal: "Linear A then B",
      userRequest: "Run A then B",
      steps: [
        { stepId: "A", description: "Step A", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
        {
          stepId: "B",
          description: "Step B",
          actionType: "op_b",
          parameters: { inputToken: "$ref:A.token" },
          dependsOn: ["A"],
        } as any,
      ],
    };

    const res = await coordinator.executePlan(ctx, plan, undefined, { allowRegisteredAdapterActions: true });
    assert.equal(res.status, "SUCCEEDED");
    assert.deepEqual(order, ["A", "B"]);
    assert.equal(receivedFromA, "tok_abc_123");
    assert.equal(res.actionsExecuted, 2);
  });

  it("2. Valid parallel execution runs independent steps concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const makeParallelAdapter = (): Partial<IKernelActionAdapter> & Pick<IKernelActionAdapter, "execute"> => ({
      execute: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(50);
        inFlight -= 1;
        return { ok: true };
      },
      compensate: async () => ({ compensated: true }),
    });

    const { coordinator } = createIsolatedHarness({
      par_a: makeParallelAdapter(),
      par_b: makeParallelAdapter(),
    });
    const ctx = createRequestContext({
      userId: "u_parallel",
      environment: "test",
      governancePolicy: { maxParallelSteps: 2 },
    });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Parallel A and B",
        userRequest: "Run A and B in parallel",
        steps: [
          { stepId: "A", description: "A", actionType: "par_a", parameters: {}, dependsOn: [] } as any,
          { stepId: "B", description: "B", actionType: "par_b", parameters: {}, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "SUCCEEDED");
    assert.equal(maxInFlight, 2, "Independent steps should run concurrently");
  });

  it("3. Missing dependency is rejected before execution with zero actions executed", async () => {
    let executed = 0;
    const { coordinator } = createIsolatedHarness({
      op_a: { execute: async () => { executed++; return {}; } },
    });
    const ctx = createRequestContext({ userId: "u_missdep", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Missing dep",
        userRequest: "Invalid plan",
        steps: [
          { stepId: "A", description: "A", actionType: "op_a", parameters: {}, dependsOn: ["GHOST"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "FAILED");
    assert.equal(res.errorCode, "UNDECLARED_DEPENDENCY_REFERENCE");
    assert.equal(res.actionsExecuted, 0);
    assert.equal(executed, 0);
  });

  it("4. Cyclic dependency (self-loop and A<->B) is rejected with zero executions", async () => {
    let executed = 0;
    const { coordinator } = createIsolatedHarness({
      op_a: { execute: async () => { executed++; return {}; } },
    });
    const ctx = createRequestContext({ userId: "u_cycle", environment: "test" });

    const selfLoop = await coordinator.executePlan(
      ctx,
      {
        goal: "Self cycle",
        userRequest: "Self loop",
        steps: [{ stepId: "A", description: "A", actionType: "op_a", parameters: {}, dependsOn: ["A"] } as any],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(selfLoop.status, "FAILED");
    assert.equal(selfLoop.errorCode, "DEPENDENCY_CYCLE_DETECTED");

    const mutual = await coordinator.executePlan(
      ctx,
      {
        goal: "Mutual cycle",
        userRequest: "A<->B",
        steps: [
          { stepId: "A", description: "A", actionType: "op_a", parameters: {}, dependsOn: ["B"] } as any,
          { stepId: "B", description: "B", actionType: "op_a", parameters: {}, dependsOn: ["A"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(mutual.status, "FAILED");
    assert.equal(mutual.errorCode, "DEPENDENCY_CYCLE_DETECTED");
    assert.equal(executed, 0);
  });

  it("5. RequestContext maxPlanSteps budget violation is rejected", async () => {
    const { coordinator } = createIsolatedHarness({
      op_a: { execute: async () => ({ ok: true }) },
    });
    const ctx = createRequestContext({
      userId: "u_maxsteps",
      environment: "test",
      governancePolicy: { maxPlanSteps: 2 },
    });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Too many steps",
        userRequest: "3 steps when max is 2",
        steps: [
          { stepId: "s1", description: "1", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
          { stepId: "s3", description: "3", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "FAILED");
    assert.equal(res.errorCode, "MAX_PLAN_STEPS_EXCEEDED");
    assert.equal(res.actionsExecuted, 0);
  });

  it("6. RequestContext maxParallelSteps strictly caps concurrent in-flight actions", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const adapter: Partial<IKernelActionAdapter> & Pick<IKernelActionAdapter, "execute"> = {
      execute: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(40);
        inFlight -= 1;
        return { ok: true };
      },
    };
    const { coordinator } = createIsolatedHarness({ op_p: adapter });
    const ctx = createRequestContext({
      userId: "u_maxpar",
      environment: "test",
      governancePolicy: { maxParallelSteps: 2 },
    });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "4 independent capped at 2",
        userRequest: "Cap concurrency at 2",
        steps: [
          { stepId: "s1", description: "1", actionType: "op_p", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "op_p", parameters: {}, dependsOn: [] } as any,
          { stepId: "s3", description: "3", actionType: "op_p", parameters: {}, dependsOn: [] } as any,
          { stepId: "s4", description: "4", actionType: "op_p", parameters: {}, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "SUCCEEDED");
    assert.equal(res.actionsExecuted, 4);
    assert.ok(maxInFlight <= 2, `Expected maxInFlight <= 2, got ${maxInFlight}`);
  });

  it("7. Failed prerequisite blocks downstream step from executing", async () => {
    let downstreamRan = false;
    const { coordinator } = createIsolatedHarness({
      fail_step: {
        execute: async () => {
          throw new Error("Validation rejected before write");
        },
      },
      down_step: {
        execute: async () => {
          downstreamRan = true;
          return { ok: true };
        },
      },
    });
    const ctx = createRequestContext({ userId: "u_prereq", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Block downstream on failure",
        userRequest: "Fail step 1",
        steps: [
          { stepId: "s1", description: "1", actionType: "fail_step", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "down_step", parameters: {}, dependsOn: ["s1"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "FAILED");
    assert.equal(downstreamRan, false);
    assert.equal(res.steps.find((s) => s.stepId === "s2")?.status, "SKIPPED");
  });

  it("8. Failed objective verification never returns SUCCEEDED", async () => {
    const failingVerifier = new ObjectiveVerificationEngine();
    failingVerifier.verifyWorkflowObjective = async () => ({
      verified: false,
      outcomeStatus: "NOT_VERIFIED",
      primaryLayer: "OBJECTIVE_VERIFICATION",
      testedRequirements: ["Artifact matches expected state"],
      authoritativeEvidence: [],
      truthfulDisclosure: "Post-condition check failed.",
    });

    const { coordinator } = createIsolatedHarness(
      { ok_op: { execute: async () => ({ saved: true }) } },
      failingVerifier
    );
    const ctx = createRequestContext({ userId: "u_verifyfail", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Verify failure honesty",
        userRequest: "Do something",
        steps: [{ stepId: "s1", description: "1", actionType: "ok_op", parameters: {}, dependsOn: [] } as any],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.notEqual(res.status, "SUCCEEDED");
    assert.equal(res.status, "PARTIALLY_SUCCEEDED");
    assert.equal(res.errorCode, "OBJECTIVE_VERIFICATION_FAILED");
    assert.equal(res.verification?.verified, false);
  });

  it("9. Partial execution returns PARTIALLY_SUCCEEDED when compensation is disabled", async () => {
    const { coordinator } = createIsolatedHarness({
      ok_op: { execute: async () => ({ ok: true }) },
      fail_op: { execute: async () => { throw new Error("Hard 422 rejection"); } },
    });
    const ctx = createRequestContext({ userId: "u_partial", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Partial",
        userRequest: "Step 1 ok, Step 2 fail",
        steps: [
          { stepId: "s1", description: "1", actionType: "ok_op", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "fail_op", parameters: {}, dependsOn: ["s1"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true, compensateOnFailure: false }
    );
    assert.equal(res.status, "PARTIALLY_SUCCEEDED");
    assert.equal(res.actionsExecuted, 1);
  });

  it("10. Cancellation via AbortController returns CANCELLED and skips remaining steps", async () => {
    const ac = new AbortController();
    let step2Ran = false;
    const { coordinator } = createIsolatedHarness({
      step1: {
        execute: async () => {
          ac.abort();
          return { ok: true };
        },
        compensate: async () => ({ compensated: true }),
      },
      step2: {
        execute: async () => {
          step2Ran = true;
          return { ok: true };
        },
      },
    });
    const ctx = createRequestContext({
      userId: "u_cancel",
      environment: "test",
      abortSignal: ac.signal,
    });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Cancel mid-plan",
        userRequest: "Abort after step 1",
        steps: [
          { stepId: "s1", description: "1", actionType: "step1", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "step2", parameters: {}, dependsOn: ["s1"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "CANCELLED");
    assert.equal(step2Ran, false);
    assert.equal(res.steps.find((s) => s.stepId === "s1")?.compensation?.compensated, true);
  });

  it("11. Approval suspension (AWAITING_APPROVAL) and resumption preserves parentTraceId", async () => {
    const prevSecret = process.env.KERNEL_HMAC_SECRET;
    process.env.KERNEL_HMAC_SECRET = "test-kernel-hmac-secret-at-least-32-bytes-long!!";
    try {
      const { coordinator } = createIsolatedHarness({
        external_capability_action: {
          execute: async () => ({ sent: true, messageId: "msg_1" }),
        },
      });
      const originCtx = createRequestContext({
        userId: "u_hitl",
        environment: "production",
      });
      const paused = await coordinator.executePlan(originCtx, {
        goal: "Send approved email",
        userRequest: "Email team",
        steps: [
          {
            stepId: "s_email",
            description: "Send email",
            capabilityURN: "productivity.email.send_message",
            actionType: "external_capability_action",
            parameters: { to: ["team@example.com"], subject: "Hello", body: "World" },
          } as any,
        ],
      });
      assert.equal(paused.status, "AWAITING_APPROVAL");
      assert.ok(paused.pendingApprovalId);
      assert.ok(paused.pendingApprovalSignature);

      const resumeCtx = createRequestContext({
        userId: "u_hitl",
        environment: "production",
      });
      const resumed = await coordinator.resumeFromApproval(resumeCtx, {
        approvalId: paused.pendingApprovalId!,
        providedSignature: paused.pendingApprovalSignature,
      });
      assert.equal(
        resumed.status,
        "SUCCEEDED",
        `Expected SUCCEEDED, got ${resumed.status} (errorCode=${resumed.errorCode}, verification=${JSON.stringify(resumed.verification)}, steps=${JSON.stringify(resumed.steps.map((s) => ({ id: s.stepId, st: s.status, err: s.error, code: s.errorCode })))})`
      );
      assert.equal(resumed.parentTraceId, originCtx.traceId);
      assert.notEqual(resumed.traceId, originCtx.traceId);
      assert.notEqual(resumed.executionId, originCtx.executionId);
    } finally {
      if (prevSecret === undefined) delete process.env.KERNEL_HMAC_SECRET;
      else process.env.KERNEL_HMAC_SECRET = prevSecret;
    }
  });

  it("12. Compensation executes in strict reverse dependency order on failure", async () => {
    const compOrder: string[] = [];
    const { coordinator } = createIsolatedHarness({
      op1: {
        execute: async () => ({ id: "1" }),
        compensate: async () => { compOrder.push("s1"); return { compensated: true }; },
      },
      op2: {
        execute: async () => ({ id: "2" }),
        compensate: async () => { compOrder.push("s2"); return { compensated: true }; },
      },
      op3_fail: {
        execute: async () => { throw new Error("Precondition failed"); },
      },
    });
    const ctx = createRequestContext({ userId: "u_comp_ok", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Reverse rollback",
        userRequest: "Fail on s3",
        steps: [
          { stepId: "s1", description: "1", actionType: "op1", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "op2", parameters: {}, dependsOn: ["s1"] } as any,
          { stepId: "s3", description: "3", actionType: "op3_fail", parameters: {}, dependsOn: ["s2"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.deepEqual(compOrder, ["s2", "s1"]);
    assert.equal(res.steps.find((s) => s.stepId === "s1")?.compensation?.classification, "COMPENSATED");
    assert.equal(res.steps.find((s) => s.stepId === "s2")?.compensation?.classification, "COMPENSATED");
  });

  it("13. Compensation failure is recorded truthfully as COMPENSATION_FAILED", async () => {
    const { coordinator } = createIsolatedHarness({
      op_bad_comp: {
        execute: async () => ({ id: "1" }),
        compensate: async () => ({ compensated: false, error: "Rollback API returned 409" }),
      },
      op_fail: {
        execute: async () => { throw new Error("Definite rejection"); },
      },
    });
    const ctx = createRequestContext({ userId: "u_comp_fail", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Honest compensation failure",
        userRequest: "Fail comp",
        steps: [
          { stepId: "s1", description: "1", actionType: "op_bad_comp", parameters: {}, dependsOn: [] } as any,
          { stepId: "s2", description: "2", actionType: "op_fail", parameters: {}, dependsOn: ["s1"] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "COMPENSATION_FAILED");
    assert.equal(res.steps.find((s) => s.stepId === "s1")?.compensation?.classification, "COMPENSATION_FAILED");
  });

  it("14. Unknown mutation outcome is quarantined as OUTCOME_UNKNOWN without retry or fake rollback", async () => {
    let attempts = 0;
    let compCalled = false;
    const { coordinator } = createIsolatedHarness({
      op_timeout: {
        execute: async () => {
          attempts += 1;
          throw new Error("Socket ETIMEDOUT after request sent (UNKNOWN_EXTERNAL_STATE)");
        },
        compensate: async () => {
          compCalled = true;
          return { compensated: true };
        },
      },
    });
    const ctx = createRequestContext({ userId: "u_unknown", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Unknown outcome quarantine",
        userRequest: "Timeout during write",
        steps: [{ stepId: "s1", description: "1", actionType: "op_timeout", parameters: { taskId: "task_timeout_1" }, dependsOn: [] } as any],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "OUTCOME_UNKNOWN");
    assert.equal(attempts, 1, "Must NOT blindly retry uncertain outcome");
    assert.equal(compCalled, false, "Must NOT blindly compensate uncertain outcome");
    assert.equal(res.steps[0].status, "OUTCOME_UNKNOWN");
    // Reservation must remain retained as AMBIGUOUS_RETAINED
    assert.ok(
      res.graphSnapshot?.activeReservations.some((r) => r.status === "AMBIGUOUS_RETAINED"),
      "Reservation must be retained as AMBIGUOUS_RETAINED on OUTCOME_UNKNOWN"
    );
  });

  it("15. Duplicate step IDs are rejected before any mutation occurs", async () => {
    let executed = 0;
    const { coordinator } = createIsolatedHarness({
      op_a: { execute: async () => { executed++; return {}; } },
    });
    const ctx = createRequestContext({ userId: "u_dupid", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Dup IDs",
        userRequest: "Duplicate step IDs",
        steps: [
          { stepId: "dup", description: "1", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
          { stepId: "dup", description: "2", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "FAILED");
    assert.equal(res.errorCode, "DUPLICATE_STEP_ID");
    assert.equal(executed, 0);
  });

  it("16. Resource conflicts are serialized by ConflictGovernanceEngine", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const { coordinator } = createIsolatedHarness({
      write_file_op: {
        execute: async () => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await delay(40);
          inFlight -= 1;
          return { ok: true };
        },
        compensate: async () => ({ compensated: true }),
      },
    });
    const ctx = createRequestContext({
      userId: "u_conflict",
      environment: "test",
      governancePolicy: { maxParallelSteps: 3 },
    });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Conflicting resource writes",
        userRequest: "Two writes to the same taskId",
        steps: [
          { stepId: "w1", description: "W1", actionType: "write_file_op", parameters: { taskId: "task_shared_1" }, dependsOn: [] } as any,
          { stepId: "w2", description: "W2", actionType: "write_file_op", parameters: { taskId: "task_shared_1" }, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "SUCCEEDED");
    assert.equal(res.actionsExecuted, 2);
    assert.equal(maxInFlight, 1, "Conflicting exclusive writes to same taskId must not run concurrently");
  });

  it("17. Ambiguous retained reservation blocks conflicting step from executing", async () => {
    let executed = 0;
    const { coordinator } = createIsolatedHarness({
      op_blocked: {
        execute: async () => {
          executed += 1;
          return { ok: true };
        },
      },
    });
    const ctx = createRequestContext({ userId: "u_ambig", environment: "test" });
    const res = await coordinator.executePlan(
      ctx,
      {
        goal: "Blocked by retained reservation",
        userRequest: "Write to quarantined task",
        steps: [
          {
            stepId: "s1",
            description: "Write task_q",
            actionType: "op_blocked",
            parameters: { taskId: "task_quarantined" },
            dependsOn: [],
          } as any,
        ],
      },
      undefined,
      {
        allowRegisteredAdapterActions: true,
        initialReservations: [
          {
            reservationId: "res_ambig_1",
            tenantId: "u_ambig",
            resourceKey: "task:task_quarantined",
            stepId: "prev_step",
            lockType: "EXCLUSIVE",
            status: "AMBIGUOUS_RETAINED",
            acquiredAt: new Date(),
          },
        ],
      }
    );
    assert.equal(res.status, "OUTCOME_UNKNOWN");
    assert.equal(res.errorCode, "RESERVATION_CONFLICT_BLOCKED");
    assert.equal(executed, 0);
  });

  it("18. Approval rejection finalizes REJECTED with zero execution", async () => {
    let executed = 0;
    const { coordinator, approvalStore } = createIsolatedHarness({
      external_capability_action: {
        execute: async () => {
          executed += 1;
          return { sent: true };
        },
      },
    });
    const originCtx = createRequestContext({ userId: "u_reject", environment: "production" });
    const paused = await coordinator.executePlan(originCtx, {
      goal: "Reject email",
      userRequest: "Email Bob",
      steps: [
        {
          stepId: "s_email",
          description: "Email",
          capabilityURN: "productivity.email.send_message",
          actionType: "external_capability_action",
          parameters: { to: ["bob@example.com"], subject: "Hi", body: "Hello" },
        } as any,
      ],
    });
    assert.equal(paused.status, "AWAITING_APPROVAL");

    const rejectCtx = createRequestContext({ userId: "u_reject", environment: "production" });
    const rejected = await coordinator.resumeFromApproval(rejectCtx, {
      approvalId: paused.pendingApprovalId!,
      decision: "reject",
      reason: "User declined",
      providedSignature: paused.pendingApprovalSignature,
    });
    assert.equal(rejected.status, "FAILED");
    assert.equal(rejected.errorCode, "APPROVAL_REJECTED");
    assert.equal(executed, 0);
    const rec = await approvalStore.findById(paused.pendingApprovalId!);
    assert.equal(rec?.status, "REJECTED");
  });

  it("19. Approval expiry is enforced deterministically using clock", async () => {
    const t0 = Date.parse("2026-06-01T12:00:00.000Z");
    const adapterRegistry = new ActionAdapterRegistry();
    adapterRegistry.register("external_capability_action", {
      validatePreconditions: async () => ({ valid: true }),
      execute: async () => ({ sent: true }),
    });
    const kernel = new KernelCapabilityService(adapterRegistry, {
      auditModel: new InMemoryKernelCollection(),
      receiptModel: new InMemoryKernelCollection(),
    });
    const approvalStore = new PendingApprovalStore({ forceInMemory: true, clock: () => t0 });
    const coordinator = new ExecutionCoordinator(
      kernel,
      approvalStore,
      CapabilityRegistry.getInstance(),
      new ObjectiveVerificationEngine()
    );

    const originCtx = createRequestContext({
      userId: "u_expire",
      environment: "production",
      clock: () => t0,
    });
    const paused = await coordinator.executePlan(originCtx, {
      goal: "Expire email",
      userRequest: "Email Bob",
      steps: [
        {
          stepId: "s_email",
          description: "Email",
          capabilityURN: "productivity.email.send_message",
          actionType: "external_capability_action",
          parameters: { to: ["bob@example.com"], subject: "Hi", body: "Hello" },
        } as any,
      ],
    });
    assert.equal(paused.status, "AWAITING_APPROVAL");

    // Advance past 10-minute default TTL
    const expiredCtx = createRequestContext({
      userId: "u_expire",
      environment: "production",
      clock: () => t0 + 11 * 60 * 1000,
    });
    const res = await coordinator.resumeFromApproval(expiredCtx, {
      approvalId: paused.pendingApprovalId!,
      providedSignature: paused.pendingApprovalSignature,
    });
    assert.equal(res.status, "FAILED");
    assert.equal(res.errorCode, "APPROVAL_EXPIRED");
  });

  it("20. Multi-step approval resumption continues without duplicating step 1 and rejects duplicate resume", async () => {
    const prevSecret = process.env.KERNEL_HMAC_SECRET;
    process.env.KERNEL_HMAC_SECRET = "test-kernel-hmac-secret-at-least-32-bytes-long!!";
    try {
      const runs: string[] = [];
      const { coordinator, approvalStore } = createIsolatedHarness({
        prep_step: {
          execute: async () => {
            runs.push("prep");
            return { draft: "Prepared draft" };
          },
        },
        external_capability_action: {
          execute: async (p) => {
            runs.push("send");
            return { sent: true, messageId: "msg_multi_1", draft: p.payload.body };
          },
        },
        log_step: {
          execute: async () => {
            runs.push("log");
            return { logged: true };
          },
        },
      });

      const originCtx = createRequestContext({ userId: "u_multi_hitl", environment: "production" });
      const paused = await coordinator.executePlan(
        originCtx,
        {
          goal: "Prep -> Approve Email -> Log",
          userRequest: "Prepare, email, and log",
          steps: [
            { stepId: "prep", description: "Prep", actionType: "prep_step", parameters: {}, dependsOn: [] } as any,
            {
              stepId: "send",
              description: "Send email",
              capabilityURN: "productivity.email.send_message",
              actionType: "external_capability_action",
              parameters: { to: ["team@example.com"], subject: "Update", body: "$ref:prep.draft" },
              dependsOn: ["prep"],
            } as any,
            { stepId: "log", description: "Log", actionType: "log_step", parameters: {}, dependsOn: ["send"] } as any,
          ],
        },
        undefined,
        { allowRegisteredAdapterActions: true }
      );
      assert.equal(paused.status, "AWAITING_APPROVAL");
      assert.deepEqual(runs, ["prep"]);

      const approval = await approvalStore.findById(paused.pendingApprovalId!);
      assert.ok(approval?.continuationState?.priorCompletedOutputs?.prep);

      const resumeCtx = createRequestContext({ userId: "u_multi_hitl", environment: "production" });
      const resumed = await coordinator.resumeFromApproval(resumeCtx, {
        approvalId: paused.pendingApprovalId!,
        providedSignature: paused.pendingApprovalSignature,
      });
      assert.equal(
        resumed.status,
        "SUCCEEDED",
        `Expected SUCCEEDED, got ${resumed.status} (errorCode=${resumed.errorCode}, verification=${JSON.stringify(resumed.verification)}, steps=${JSON.stringify(resumed.steps.map((s) => ({ id: s.stepId, st: s.status, err: s.error, code: s.errorCode })))})`
      );
      assert.equal(resumed.parentTraceId, originCtx.traceId);
      assert.deepEqual(runs, ["prep", "send", "log"], "prep must NOT re-execute on resumption");
      assert.equal(resumed.steps.find((s) => s.stepId === "prep")?.status, "SUCCEEDED");

      // Duplicate resumption attempt MUST be rejected
      const dupCtx = createRequestContext({ userId: "u_multi_hitl", environment: "production" });
      const dupRes = await coordinator.resumeFromApproval(dupCtx, {
        approvalId: paused.pendingApprovalId!,
        providedSignature: paused.pendingApprovalSignature,
      });
      assert.equal(dupRes.status, "FAILED");
      assert.equal(dupRes.errorCode, "APPROVAL_ALREADY_RESOLVED");
      assert.deepEqual(runs, ["prep", "send", "log"]);
    } finally {
      if (prevSecret === undefined) delete process.env.KERNEL_HMAC_SECRET;
      else process.env.KERNEL_HMAC_SECRET = prevSecret;
    }
  });

  it("21. Depth > 5 and undeclared $ref are rejected even when allowRegisteredAdapterActions=true", async () => {
    const { coordinator } = createIsolatedHarness({
      op_a: { execute: async () => ({ v: 1 }) },
    });
    const ctx = createRequestContext({ userId: "u_depth", environment: "test" });

    const deepSteps = Array.from({ length: 6 }, (_, i) => ({
      stepId: `d${i + 1}`,
      description: `Depth ${i + 1}`,
      actionType: "op_a",
      parameters: {},
      dependsOn: i === 0 ? [] : [`d${i}`],
    })) as any[];

    const deepRes = await coordinator.executePlan(
      ctx,
      { goal: "Too deep", userRequest: "6 sequential steps", steps: deepSteps },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(deepRes.status, "FAILED");
    assert.equal(deepRes.errorCode, "PLAN_DEPTH_EXCEEDED");

    const refRes = await coordinator.executePlan(
      ctx,
      {
        goal: "Undeclared ref",
        userRequest: "Bad $ref",
        steps: [
          { stepId: "a", description: "a", actionType: "op_a", parameters: {}, dependsOn: [] } as any,
          { stepId: "b", description: "b", actionType: "op_a", parameters: { x: "$ref:a.v" }, dependsOn: [] } as any,
        ],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(refRes.status, "FAILED");
    assert.equal(refRes.errorCode, "UNDECLARED_DEPENDENCY_REFERENCE");
  });
});
