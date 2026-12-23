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
      assert.equal(resumed.status, "SUCCEEDED");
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
        steps: [{ stepId: "s1", description: "1", actionType: "op_timeout", parameters: {}, dependsOn: [] } as any],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    assert.equal(res.status, "OUTCOME_UNKNOWN");
    assert.equal(attempts, 1, "Must NOT blindly retry uncertain outcome");
    assert.equal(compCalled, false, "Must NOT blindly compensate uncertain outcome");
    assert.equal(res.steps[0].status, "OUTCOME_UNKNOWN");
  });
});
