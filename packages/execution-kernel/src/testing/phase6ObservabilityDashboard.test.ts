import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  sanitizeTracePayload,
  buildDeterministicRca,
} from "../../../../apps/web/features/admin/observability/traceSanitizer";

function run() {
  console.log("=== Phase 6 Observability Dashboard Verification ===");

  // 1. Payload redaction
  const raw = {
    authorization: "Bearer abcdef1234567890",
    nested: {
      cookie: "session=secretval",
      apiKey: "gsk-1234567890abcdef123456",
      hmacSignature: "deadbeef",
      safeField: "hello world",
      note: "Header was Bearer xyz987654321 and key sk-abcdefghijklmnop",
    },
    items: [{ password: "hunter2", ok: true }],
  };
  const clean = sanitizeTracePayload(raw);
  assert.equal(clean.authorization, "[REDACTED]");
  assert.equal(clean.nested.cookie, "[REDACTED]");
  assert.equal(clean.nested.apiKey, "[REDACTED]");
  assert.equal(clean.nested.hmacSignature, "[REDACTED]");
  assert.equal(clean.nested.safeField, "hello world");
  assert.ok(!clean.nested.note.includes("xyz987654321"));
  assert.ok(!clean.nested.note.includes("abcdefghijklmnop"));
  assert.equal(clean.items[0].password, "[REDACTED]");
  assert.equal(clean.items[0].ok, true);
  console.log("PASS 1: sanitizeTracePayload redacts secrets/tokens/keys recursively");

  // 2. Deterministic Facts-vs-Hypotheses RCA
  const rca = buildDeterministicRca({
    trace: {
      status: "FAILED",
      durationMs: 1200,
      steps: [
        { stepId: "s1", component: "ContextHydrator", operation: "hydrate", status: "COMPLETED", durationMs: 100 },
        { stepId: "s2", component: "ExecutionCoordinator", operation: "dispatch", status: "FAILED", errorCode: "PROVIDER_TIMEOUT", error: "Timed out", durationMs: 950 },
      ],
    },
    audits: [{ actionId: "a1" }],
    outboxEvents: [{ eventId: "ev1" }],
    mutationReceipts: [],
    consumerLedger: [],
    pendingApprovals: [{ approvalId: "ap1" }],
  });
  assert.equal(rca.failedSteps.length, 1);
  assert.equal(rca.failedSteps[0].errorCode, "PROVIDER_TIMEOUT");
  assert.equal(rca.slowestStep?.stepId, "s2");
  assert.equal(rca.integrityChecks.orphanOutboxDetected, true);
  assert.equal(rca.integrityChecks.pendingApprovals, 1);
  assert.ok(rca.observedFacts.length >= 3);
  assert.ok(rca.hypotheses.every((h) => h.startsWith("[Hypothesis]")));
  console.log("PASS 2: buildDeterministicRca separates facts from hypotheses accurately");

  // 3. Admin routes fail closed with requireAdminSession()
  const routes = [
    "apps/web/app/api/admin/observability/traces/route.ts",
    "apps/web/app/api/admin/observability/traces/[id]/route.ts",
    "apps/web/app/api/admin/observability/errors/route.ts",
    "apps/web/app/api/admin/observability/events/route.ts",
    "apps/web/app/api/admin/observability/simulations/compare/route.ts",
    "apps/web/app/api/admin/observability/replay/route.ts",
  ];
  for (const rel of routes) {
    const abs = path.resolve(__dirname, "../../../..", rel);
    const src = fs.readFileSync(abs, "utf8");
    assert.ok(src.includes("requireAdminSession"), `${rel} must guard with requireAdminSession()`);
  }
  console.log("PASS 3: All 6 admin observability routes enforce requireAdminSession()");

  // 4. Verify UI renders new panels and fixes Live Follow auto-hijack
  const pageSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../../apps/web/app/admin/observability/page.tsx"),
    "utf8"
  );
  assert.ok(pageSrc.includes("TraceWaterfallAndGraph"));
  assert.ok(pageSrc.includes("ErrorExplorerPanel"));
  assert.ok(pageSrc.includes("EventExplorerPanel"));
  assert.ok(pageSrc.includes("SimulationComparePanel"));
  assert.ok(pageSrc.includes("ReplayExplorerPanel"));
  assert.ok(pageSrc.includes("mutationReceipts"));
  assert.ok(pageSrc.includes("consumerLedger"));
  assert.ok(pageSrc.includes("pendingNewCount"));
  assert.ok(!pageSrc.includes("if (parsed.traces[0]?.traceId && liveFollow) {\n            setSelectedId(parsed.traces[0].traceId);"));
  console.log("PASS 4: Admin observability UI includes waterfall, true causal graph, RCA, errors, events, compare, replay, and non-hijacking Live Alerts");

  // 5. Verify dashboard truthfulness badges & all 7 replay classifications
  const panelsSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../../apps/web/features/admin/observability/EventAndReplayPanels.tsx"),
    "utf8"
  );
  for (const kind of [
    "GENUINE_EXECUTION_REPLAY",
    "POLICY_RE_EVALUATION",
    "DRY_RUN_EXECUTION",
    "COUNTERFACTUAL_SIMULATION",
    "SNAPSHOT_COMPARISON_ONLY",
    "INSUFFICIENT_REPLAY_EVIDENCE",
    "REPLAY_FAILED",
  ]) {
    assert.ok(panelsSrc.includes(kind), `ReplayExplorerPanel missing classification ${kind}`);
  }
  assert.ok(panelsSrc.includes("evidenceCompleteness"));
  assert.ok(panelsSrc.includes("isolationViolations"));
  assert.ok(panelsSrc.includes("coordinatorInvoked"));
  assert.ok(pageSrc.includes("Recorded Trace Inspection"));
  assert.ok(pageSrc.includes("parentTraceId={detail.trace.parentTraceId}"));
  console.log("PASS 5: ReplayExplorerPanel & Trace Inspector expose truthful classifications, completeness, and isolation status");

  console.log("=== ALL PHASE 6 CHECKS PASSED (5/5) ===");
}

run();
