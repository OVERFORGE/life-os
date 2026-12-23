import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ReplayEngine,
  ReplayHarness,
  ReplayIsolationViolationError,
  type ReplaySnapshotPayload,
} from "../replay";
import {
  ExecutionCoordinator,
  KernelCapabilityService,
  PendingApprovalStore,
  ActionAdapterRegistry,
} from "../orchestration";
import { TracePersistenceService } from "../orchestration/observability/TracePersistenceService";

function makeReplayableSnapshot(overrides?: Partial<ReplaySnapshotPayload>): ReplaySnapshotPayload {
  return {
    snapshotId: "rsnap_hardening_1",
    sourceTraceId: "trc_orig_1",
    executionId: "exec_orig_1",
    requestId: "req_orig_1",
    userId: "u_replay_1",
    environment: "production",
    seed: 1337,
    capturedAtMs: Date.parse("2026-06-01T09:00:00.000Z"),
    redacted: true,
    sanitizedInput: { userMessagePreview: "Run step A then B" },
    contextSummary: { conversationId: "conv_r1", routingStrategy: "MULTI_STEP_PLAN" },
    plan: {
      goal: "Linear recorded plan",
      userRequest: "Run A then B",
      steps: [
        { stepId: "A", description: "Step A", actionType: "rec_a", parameters: {}, dependsOn: [] } as any,
        {
          stepId: "B",
          description: "Step B",
          actionType: "rec_b",
          parameters: { ref: "$ref:A.value" },
          dependsOn: ["A"],
        } as any,
      ],
    },
    llmExchanges: [
      {
        key: "llm_1",
        promptHash: "hash_1",
        messages: [{ role: "user", content: "Run A then B" }],
        model: "openai/gpt-oss-120b",
        provider: "groq",
        response: '{"plan":"A->B"}',
      },
    ],
    toolResults: [
      {
        stepId: "A",
        idempotencyKey: "idem_A",
        capabilityURN: "lifeos.rec.a",
        actionType: "rec_a",
        result: { value: "from_A" },
        status: "SUCCEEDED",
      },
      {
        stepId: "B",
        idempotencyKey: "idem_B",
        capabilityURN: "lifeos.rec.b",
        actionType: "rec_b",
        result: { saved: true },
        status: "SUCCEEDED",
      },
    ],
    expectedOutcome: {
      status: "SUCCEEDED",
      routingStrategy: "MULTI_STEP_PLAN",
      stepCount: 2,
      executionOrder: ["A", "B"],
      seed: 1337,
    },
    ...overrides,
  };
}

describe("Workstream B: Genuine Isolated Deterministic Replay", () => {
  it("1. Identical recorded replay executes through isolated ExecutionCoordinator with zero diffs", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, { mode: "PURE_RECORDED_REPLAY" });
    assert.equal(res.executionKind, "GENUINE_EXECUTION_REPLAY");
    assert.equal(res.replayedOutcome.status, "SUCCEEDED");
    assert.equal(res.replayedOutcome.actionsExecuted, 2);
    assert.deepEqual(res.replayedOutcome.executionOrder, ["A", "B"]);
    assert.equal(res.comparison.matches, true);
    assert.equal(res.parentTraceId, "trc_orig_1");
    // Replay trace itself must be persisted in memory ring buffer
    const memTraces = TracePersistenceService.getInstance().getInMemoryTraces();
    assert.ok(memTraces.some((t) => t.traceId === res.replayTraceId && t.parentTraceId === "trc_orig_1"));
  });

  it("2. Missing LLM evidence is flagged honestly as MISSING_HISTORICAL_EVIDENCE", async () => {
    const snap = makeReplayableSnapshot({ llmExchanges: [] });
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "PURE_RECORDED_REPLAY",
      requireLlmEvidence: true,
    });
    assert.ok(res.missingEvidence.includes("llm_exchanges_missing"));
    assert.ok(res.comparison.diffs.some((d) => d.divergenceClass === "MISSING_HISTORICAL_EVIDENCE"));
  });

  it("3. Missing tool evidence fails closed when requireToolEvidence is set", async () => {
    const snap = makeReplayableSnapshot({ toolResults: [] });
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "PURE_RECORDED_REPLAY",
      requireToolEvidence: true,
    });
    assert.equal(res.replayedOutcome.status, "FAILED");
    assert.ok(res.missingEvidence.some((m) => m.startsWith("tool_evidence_missing:")));
  });

  it("4. Changed policy (stricter maxPlanSteps) causes POLICY_RE_EVALUATION divergence", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "POLICY_RE_EVALUATION",
      overridePolicy: { maxPlanSteps: 1 },
    });
    assert.equal(res.executionKind, "POLICY_RE_EVALUATION");
    assert.equal(res.coordinatorInvoked, true);
    assert.equal(res.replayedOutcome.status, "FAILED");
    assert.equal(res.replayedOutcome.errorCode, "MAX_PLAN_STEPS_EXCEEDED");
    assert.equal(res.comparison.matches, false);
    assert.ok(res.policyDecisionDiffs?.some((d) => d.field === "maxPlanSteps" && d.replayed === 1));
    assert.ok(res.comparison.diffs.some((d) => d.category === "STATUS_DIVERGENCE" && d.divergenceClass === "GENUINE_DIVERGENCE"));
  });

  it("5. Changed input applies controlled override during COUNTERFACTUAL_SIMULATION", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "COUNTERFACTUAL_SIMULATION",
      overrideInput: { note: "what-if" },
    });
    assert.equal(res.executionKind, "COUNTERFACTUAL_SIMULATION");
    assert.equal(res.coordinatorInvoked, true);
    assert.ok(res.comparison.diffs.some((d) => d.category === "TOOL_RESULT_DIVERGENCE"));
  });

  it("6. Counterfactual tool result override triggers TOOL_RESULT_DIVERGENCE", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "COUNTERFACTUAL_SIMULATION",
      counterfactualToolResults: { idem_B: { saved: false, reason: "simulated_quota" } },
    });
    assert.equal(res.comparison.matches, false);
    assert.ok(res.comparison.diffs.some((d) => d.category === "TOOL_RESULT_DIVERGENCE"));
  });

  it("7. Blocked external side effect throws ReplayIsolationViolationError", async () => {
    const snap = makeReplayableSnapshot();
    await assert.rejects(
      () =>
        ReplayEngine.executeReplay(snap, {
          mode: "PURE_RECORDED_REPLAY",
          simulateBlockedCapabilityAttempt: "productivity.email.send_message",
        }),
      ReplayIsolationViolationError
    );
  });

  it("8. Attempted production database access fails closed with ReplayIsolationViolationError", async () => {
    const snap = makeReplayableSnapshot();
    await assert.rejects(
      () =>
        ReplayEngine.executeReplay(snap, {
          mode: "PURE_RECORDED_REPLAY",
          simulateProductionDbWriteAttempt: true,
        }),
      ReplayIsolationViolationError
    );
    assert.throws(
      () => ReplayEngine.assertNoProductionDbAccess("mongodb://localhost/life-os"),
      ReplayIsolationViolationError
    );
  });

  it("9. Different random seed changes seededSample and is classified EXPECTED_NONDETERMINISTIC", async () => {
    const snap = makeReplayableSnapshot();
    const r1 = await ReplayEngine.executeReplay(snap, { mode: "COUNTERFACTUAL_SIMULATION", seed: 1337 });
    const r2 = await ReplayEngine.executeReplay(snap, { mode: "COUNTERFACTUAL_SIMULATION", seed: 9999 });
    assert.notEqual(r1.replayedOutcome.seededSample, r2.replayedOutcome.seededSample);
    assert.ok(
      r2.comparison.diffs.some(
        (d) => d.category === "SEED_DIVERGENCE" && d.divergenceClass === "EXPECTED_NONDETERMINISTIC"
      )
    );
  });

  it("10. Different execution ordering is classified as ORDERING_DIVERGENCE", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "PURE_RECORDED_REPLAY",
      overrideExecutionOrder: ["B", "A"],
    });
    assert.equal(res.comparison.matches, false);
    assert.ok(res.comparison.diffs.some((d) => d.category === "ORDERING_DIVERGENCE"));
  });

  it("11. Incomplete historical snapshot without plan is honestly marked SNAPSHOT_COMPARISON_ONLY", async () => {
    const snap = makeReplayableSnapshot({ plan: undefined, missingEvidenceFlags: [] });
    const res = await ReplayEngine.executeReplay(snap, { mode: "PURE_RECORDED_REPLAY" });
    assert.equal(res.executionKind, "SNAPSHOT_COMPARISON_ONLY");
    assert.ok(res.missingEvidence.includes("plan_definition_absent"));
    assert.ok(res.comparison.diffs.some((d) => d.divergenceClass === "MISSING_HISTORICAL_EVIDENCE"));
  });

  it("12. Replay of execution containing approval-gated step pauses cleanly at AWAITING_APPROVAL", async () => {
    const snap = makeReplayableSnapshot({
      plan: {
        goal: "Email approval replay",
        userRequest: "Email Bob",
        steps: [
          {
            stepId: "email_step",
            description: "Send email to Bob",
            capabilityURN: "productivity.email.send_message",
            actionType: "external_capability_action",
            parameters: { to: ["bob@example.com"], subject: "Deck", body: "Attached" },
            dependsOn: [],
          } as any,
        ],
      },
      expectedOutcome: {
        status: "AWAITING_APPROVAL",
        routingStrategy: "APPROVAL_REQUIRED",
        stepCount: 1,
        executionOrder: [],
        seed: 1337,
      },
    });
    const res = await ReplayEngine.executeReplay(snap, { mode: "PURE_RECORDED_REPLAY" });
    assert.equal(res.executionKind, "GENUINE_EXECUTION_REPLAY");
    assert.equal(res.coordinatorInvoked, true);
    assert.equal(res.replayedOutcome.status, "AWAITING_APPROVAL");
    assert.ok(res.replayedOutcome.pendingApprovalId);
  });

  it("13. Recorded LLM miss throws [RECORDED_LLM_MISS] fail-closed", async () => {
    const snap = makeReplayableSnapshot();
    await assert.rejects(
      () =>
        ReplayEngine.executeReplay(snap, {
          mode: "PURE_RECORDED_REPLAY",
          expectedLlmPromptKeys: ["non_existent_prompt_key"],
        }),
      /RECORDED_LLM_MISS/
    );
  });

  it("14. ReplayHarness guarantees zero production singleton leakage", () => {
    const snap = makeReplayableSnapshot();
    const harness = new ReplayHarness({
      snapshot: snap,
      mode: "PURE_RECORDED_REPLAY",
      seed: 1337,
      traceId: "trc_iso_check",
      requestId: "req_iso_check",
      executionId: "exec_iso_check",
    });
    assert.doesNotThrow(() => harness.assertIsolatedFromProduction());
    assert.notEqual(harness.adapterRegistry, ActionAdapterRegistry.getInstance());
    assert.notEqual(harness.kernel, KernelCapabilityService.getInstance());
    assert.notEqual(harness.approvalStore, PendingApprovalStore.getInstance());
    assert.notEqual(harness.coordinator, ExecutionCoordinator.getInstance());
  });

  it("15. DRY_RUN_PLANNER validates DAG waves with zero mutations and reports DRY_RUN_EXECUTION", async () => {
    const snap = makeReplayableSnapshot();
    const res = await ReplayEngine.executeReplay(snap, { mode: "DRY_RUN_PLANNER" });
    assert.equal(res.executionKind, "DRY_RUN_EXECUTION");
    assert.equal(res.coordinatorInvoked, true);
    assert.equal(res.replayedOutcome.actionsExecuted, 0);
    assert.equal(res.dryRunPlanReport?.valid, true);
    assert.deepEqual(res.dryRunPlanReport?.plannedWaves, [["A"], ["B"]]);
  });

  it("16. strictEvidence=true with missing plan returns INSUFFICIENT_REPLAY_EVIDENCE", async () => {
    const snap = makeReplayableSnapshot({ plan: undefined, missingEvidenceFlags: [] });
    const res = await ReplayEngine.executeReplay(snap, {
      mode: "PURE_RECORDED_REPLAY",
      strictEvidence: true,
    });
    assert.equal(res.executionKind, "INSUFFICIENT_REPLAY_EVIDENCE");
    assert.equal(res.evidenceCompleteness, "INSUFFICIENT");
    assert.equal(res.coordinatorInvoked, false);
  });
});
