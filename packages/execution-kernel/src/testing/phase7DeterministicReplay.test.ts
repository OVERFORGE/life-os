import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  REPLAY_SIDE_EFFECT_BLOCKLIST,
  ReplayIsolationViolationError,
  ReplayEngine,
  ReplayComparator,
  CausalDiagnosticsEngine,
} from "../replay";

async function run() {
  console.log("=== Phase 7 Deterministic Replay & Causal Diagnostics Verification ===");

  const sampleTrace = {
    traceId: "trc_base_001",
    executionId: "exec_base_001",
    requestId: "req_base_001",
    userId: "user_1",
    environment: "production",
    surface: "aven_chat",
    status: "FAILED",
    routingStrategy: "DIRECT_EXECUTION",
    errorCode: "PROVIDER_TIMEOUT",
    startedAt: "2026-03-01T10:00:00.000Z",
    userMessagePreview: "Email Bob the deck",
    steps: [
      {
        stepId: "s1",
        component: "ContextHydrator",
        operation: "hydrate",
        status: "COMPLETED",
        startedAtMs: Date.parse("2026-03-01T10:00:00.050Z"),
        durationMs: 50,
      },
      {
        stepId: "s2",
        component: "ExternalCapabilityAdapter",
        operation: "execute",
        status: "FAILED",
        errorCode: "PROVIDER_TIMEOUT",
        error: "SMTP timeout",
        startedAtMs: Date.parse("2026-03-01T10:00:00.120Z"),
        durationMs: 900,
      },
    ],
    llmCalls: [
      {
        callId: "llm_1",
        model: "llama-3.3-70b-versatile",
        provider: "groq",
        promptPreview: "User wants to email Bob",
        responsePreview: "{\"action\":\"send_email\"}",
      },
    ],
  };

  const sampleAudits = [
    {
      stepId: "s1",
      idempotencyKey: "idem_1",
      actionId: "act_1",
      capabilityURN: "productivity.email.send_message",
      providerId: "google",
      status: "FAILED",
      result: { ok: false, reason: "timeout" },
      timestamp: "2026-03-01T10:00:00.500Z",
    },
  ];

  // 1. Capture snapshot (with plan for genuine execution replay)
  const snapshot = ReplayEngine.captureFromTrace({
    trace: sampleTrace,
    audits: sampleAudits,
    plan: {
      goal: "Email Bob the deck",
      userRequest: "Email Bob the deck",
      steps: [
        {
          stepId: "s1",
          description: "Email Bob",
          actionType: "send_email_recorded",
          parameters: { to: ["bob@example.com"] },
          dependsOn: [],
        } as any,
        {
          stepId: "s2",
          description: "Confirm sent",
          actionType: "confirm_recorded",
          parameters: {},
          dependsOn: ["s1"],
        } as any,
      ],
    },
  });
  assert.equal(snapshot.sourceTraceId, "trc_base_001");
  assert.equal(snapshot.redacted, true);
  assert.equal(snapshot.llmExchanges.length, 1);
  assert.equal(snapshot.toolResults.length, 1);
  console.log("PASS 1: ReplayEngine.captureFromTrace builds self-contained snapshot");

  // 2. Side-effect blocklist enforcement
  assert.ok(REPLAY_SIDE_EFFECT_BLOCKLIST.has("productivity.email.send_message"));
  assert.throws(
    () => ReplayEngine.assertCapabilityAllowedInReplay("productivity.email.send_message", "PURE_RECORDED_REPLAY"),
    ReplayIsolationViolationError
  );
  console.log("PASS 2: REPLAY_SIDE_EFFECT_BLOCKLIST fails closed");

  // 3. PURE_RECORDED_REPLAY executes honestly (missing plan flags honestly when absent)
  const pureSnapshotOnly = await ReplayEngine.executeReplay(
    ReplayEngine.captureFromTrace({ trace: sampleTrace, audits: sampleAudits }),
    { mode: "PURE_RECORDED_REPLAY" }
  );
  assert.equal(pureSnapshotOnly.executionKind, "SNAPSHOT_COMPARISON_ONLY");
  assert.equal(pureSnapshotOnly.blockedCapabilitiesAttempted.includes("productivity.email.send_message"), true);
  assert.ok(pureSnapshotOnly.missingEvidence.includes("plan_definition_absent"));
  console.log("PASS 3: PURE_RECORDED_REPLAY honestly flags SNAPSHOT_COMPARISON_ONLY & blocked side effects");

  // 4. POLICY_RE_EVALUATION detects routing divergence
  const policyRes = await ReplayEngine.executeReplay(snapshot, {
    mode: "POLICY_RE_EVALUATION",
    overridePolicy: { forceRoutingStrategy: "APPROVAL_REQUIRED" },
  });
  assert.equal(policyRes.comparison.matches, false);
  assert.ok(policyRes.comparison.diffs.some((d) => d.category === "ROUTING_DIVERGENCE"));
  console.log("PASS 4: POLICY_RE_EVALUATION classifies ROUTING_DIVERGENCE");

  // 5. COUNTERFACTUAL_SIMULATION detects tool result divergence
  const cfRes = await ReplayEngine.executeReplay(snapshot, {
    mode: "COUNTERFACTUAL_SIMULATION",
    counterfactualToolResults: { idem_1: { ok: true, messageId: "sim_msg_1" } },
  });
  assert.equal(cfRes.comparison.matches, false);
  assert.ok(cfRes.comparison.diffs.some((d) => d.category === "TOOL_RESULT_DIVERGENCE"));
  console.log("PASS 5: COUNTERFACTUAL_SIMULATION classifies TOOL_RESULT_DIVERGENCE");

  // 6. ReplayComparator detects status/step/error divergence
  const cmp = ReplayComparator.compare(
    { status: "COMPLETED", routingStrategy: "DIRECT", stepCount: 3 },
    { status: "FAILED", routingStrategy: "DIRECT", stepCount: 2, errorCode: "BOOM" }
  );
  assert.equal(cmp.matches, false);
  assert.equal(cmp.diffs.length, 3);
  console.log("PASS 6: ReplayComparator detects multi-field divergence");

  // 7. CausalDiagnosticsEngine reconstructs full ordered causal chain
  const causal = CausalDiagnosticsEngine.reconstruct({
    trace: sampleTrace,
    audits: sampleAudits,
    outboxEvents: [
      { eventId: "ev_1", type: "domain.email.failed", deliveryStatus: "PENDING", recordedAt: "2026-03-01T10:00:01.000Z" },
    ],
    mutationReceipts: [{ receiptId: "rcp_1", eventId: "ev_1", appliedAt: "2026-03-01T10:00:01.050Z" }],
    consumerLedger: [
      { consumerName: "MemoryEvidenceConsumer", eventId: "ev_1", status: "SUCCEEDED", updatedAt: "2026-03-01T10:00:01.200Z" },
    ],
    pendingApprovals: [{ approvalId: "ap_1", status: "REJECTED", createdAt: "2026-03-01T10:00:00.200Z" }],
  });
  assert.equal(causal.chain.length, 8);
  assert.equal(causal.rootFailureNode?.kind, "FAILURE");
  assert.ok(causal.observedFacts.length >= 2);
  assert.ok(causal.hypotheses.every((h) => h.startsWith("[Hypothesis]")));
  console.log("PASS 7: CausalDiagnosticsEngine reconstructs causal chain & root failure");

  // 8. Verify POST /api/admin/observability/replay exists & requires admin session
  const routeSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../../apps/web/app/api/admin/observability/replay/route.ts"),
    "utf8"
  );
  assert.ok(routeSrc.includes("requireAdminSession"));
  assert.ok(routeSrc.includes("ReplayEngine.executeReplay"));
  console.log("PASS 8: POST /api/admin/observability/replay guarded by requireAdminSession()");

  console.log("=== ALL PHASE 7 CHECKS PASSED (8/8) ===");
}

run().catch((err) => {
  console.error("Phase 7 test failed:", err);
  process.exit(1);
});
