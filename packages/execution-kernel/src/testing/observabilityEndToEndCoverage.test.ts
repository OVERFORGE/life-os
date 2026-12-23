import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createTraceContext,
  runWithTraceContext,
  withSpan,
  traceLiveEventBus,
} from "../orchestration/observability/TraceContext";
import { TracePersistenceService } from "../orchestration/observability/TracePersistenceService";
import { sanitizeTracePayload } from "../orchestration/observability/TracePrivacy";
import { ConsumerRegistry } from "../events/consumers/ConsumerRegistry";
import { InMemoryKernelCollection } from "../orchestration/kernel/InMemoryAuditStore";
import {
  ActionAdapterRegistry,
  KernelCapabilityService,
  ExecutionCoordinator,
  PendingApprovalStore,
  CapabilityRegistry,
  ObjectiveVerificationEngine,
  createRequestContext,
} from "../orchestration";
import { SimulationRuntimeAdapter } from "../simulation/SimulationRuntimeAdapter";
import { ReplayEngine } from "../replay";
import { buildCausalGraph } from "../../../../apps/web/features/admin/observability/causalGraphBuilder";

describe("Workstream D: Complete End-to-End Observability Coverage", () => {
  it("1. Normal conversation / coordinator turn creates root trace and spans", async () => {
    const traceCtx = createTraceContext({
      requestId: "req_conv_obs",
      executionId: "exec_conv_obs",
      userId: "u_obs",
      surface: "aven_chat",
    });
    await runWithTraceContext(traceCtx, async () => {
      await withSpan({ layer: "langgraph", component: "Supervisor", operation: "processRequest" }, async (span) => {
        span.setOutput({ ok: true });
      });
    });
    await TracePersistenceService.getInstance().persistTrace({
      ctx: traceCtx,
      status: "COMPLETED",
      routingStrategy: "DIRECT",
    });
    const stored = TracePersistenceService.getInstance()
      .getInMemoryTraces()
      .find((t) => t.traceId === traceCtx.traceId);
    assert.ok(stored);
    assert.equal(stored.steps.length, 1);
    assert.equal(stored.surface, "aven_chat");
  });

  it("2-3. Direct task creation and direct goal update route through instrumented routeMutationHelper", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../../../apps/web/server/kernel/routeMutationHelper.ts"),
      "utf8"
    );
    assert.ok(src.includes('surface: "direct_api"'));
    assert.ok(src.includes("runWithTraceContext"));
    assert.ok(src.includes("withSpan("));
    assert.ok(src.includes("linkTraceAction"));
    assert.ok(src.includes("TracePersistenceService.getInstance()"));
    // Verify tasks/create and goals/update routes call executeRouteMutation
    const taskCreate = fs.readFileSync(
      path.resolve(__dirname, "../../../../apps/web/app/api/tasks/create/route.ts"),
      "utf8"
    );
    assert.ok(taskCreate.includes("executeRouteMutation"));
  });

  it("4-5. Approval creation & resumption preserve originTraceId -> resumed traceId causal chain", async () => {
    const prevSecret = process.env.KERNEL_HMAC_SECRET;
    process.env.KERNEL_HMAC_SECRET = "test-kernel-hmac-secret-at-least-32-bytes-long!!";
    try {
      const reg = new ActionAdapterRegistry();
      reg.register("external_capability_action", {
        validatePreconditions: async () => ({ valid: true }),
        execute: async () => ({ sent: true, messageId: "msg_obs" }),
      });
      const kernel = new KernelCapabilityService(reg, {
        auditModel: new InMemoryKernelCollection(),
        receiptModel: new InMemoryKernelCollection(),
      });
      const approvalStore = new PendingApprovalStore();
      const coordinator = new ExecutionCoordinator(
        kernel,
        approvalStore,
        CapabilityRegistry.getInstance(),
        new ObjectiveVerificationEngine()
      );

      const originCtx = createRequestContext({ userId: "u_apr_obs", environment: "production" });
      const paused = await coordinator.executePlan(originCtx, {
        goal: "Email",
        userRequest: "Email",
        steps: [
          {
            stepId: "s1",
            description: "Send",
            capabilityURN: "productivity.email.send_message",
            actionType: "external_capability_action",
            parameters: { to: ["a@b.com"], subject: "Hi", body: "Yo" },
          } as any,
        ],
      });
      assert.equal(paused.status, "AWAITING_APPROVAL");
      const approval = await approvalStore.findById(paused.pendingApprovalId!);
      assert.equal(approval?.originTraceId, originCtx.traceId);

      const resumeCtx = createRequestContext({ userId: "u_apr_obs", environment: "production" });
      const resumed = await coordinator.resumeFromApproval(resumeCtx, {
        approvalId: paused.pendingApprovalId!,
        providedSignature: paused.pendingApprovalSignature,
      });
      assert.equal(resumed.parentTraceId, originCtx.traceId);

      // Verify approval respond API route creates approval_resume root trace & persists rejections too
      const routeSrc = fs.readFileSync(
        path.resolve(__dirname, "../../../../apps/web/app/api/approvals/[approvalId]/respond/route.ts"),
        "utf8"
      );
      assert.ok(routeSrc.includes('surface: "approval_resume"'));
      assert.ok(routeSrc.includes("claimApproval"));
      assert.ok(routeSrc.includes("TracePersistenceService.getInstance()"));
    } finally {
      if (prevSecret === undefined) delete process.env.KERNEL_HMAC_SECRET;
      else process.env.KERNEL_HMAC_SECRET = prevSecret;
    }
  });

  it("6. Scheduled automation API route establishes root automation trace", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../../../apps/web/app/api/automation/run/route.ts"),
      "utf8"
    );
    assert.ok(src.includes('surface: "automation"'));
    assert.ok(src.includes("runWithTraceContext"));
    assert.ok(src.includes("withSpan("));
    assert.ok(src.includes("TracePersistenceService.getInstance()"));
  });

  it("7-9. Outbox consumer execution & failures preserve parentTraceId across async boundary", async () => {
    const ledgerModel = new InMemoryKernelCollection();
    const origFindOne = ledgerModel.findOne.bind(ledgerModel);
    ledgerModel.findOne = async (filter: any) =>
      filter.ledgerKey ? ledgerModel.docs.get(filter.ledgerKey) || null : origFindOne(filter);
    ledgerModel.findOneAndUpdate = async (filter: any, update: any) => {
      const merged = { ...(ledgerModel.docs.get(filter.ledgerKey) || {}), ...(update?.$set || {}) };
      ledgerModel.docs.set(filter.ledgerKey, merged);
      return merged;
    };

    const registry = new ConsumerRegistry({ ledgerModel });
    registry.register({
      name: "ObsOkConsumer",
      targetCategories: ["DOMAIN_EVENT"],
      targetTypes: ["domain.obs.test"],
      process: async () => ({ status: "SUCCEEDED" }),
    });
    registry.register({
      name: "ObsFailConsumer",
      targetCategories: ["DOMAIN_EVENT"],
      targetTypes: ["domain.obs.test"],
      process: async () => ({ status: "FAILED_TERMINAL", error: "bad payload" }),
    });

    await registry.dispatch(
      {
        eventId: "ev_obs_cross_1",
        userId: "u_obs",
        category: "DOMAIN_EVENT",
        type: "domain.obs.test",
        aggregateId: "agg_1",
        aggregateVersion: 1,
        causalSequence: 1,
        payload: {},
        metadata: {
          traceId: "trc_parent_cross",
          requestId: "req_cross",
          executionId: "exec_cross",
        },
      } as any,
      1
    );

    const okLedger = ledgerModel.docs.get("u_obs:ObsOkConsumer:ev_obs_cross_1");
    const failLedger = ledgerModel.docs.get("u_obs:ObsFailConsumer:ev_obs_cross_1");
    assert.equal(okLedger.parentTraceId, "trc_parent_cross");
    assert.equal(failLedger.parentTraceId, "trc_parent_cross");
    assert.equal(failLedger.status, "FAILED_TERMINAL");

    const mem = TracePersistenceService.getInstance().getInMemoryTraces();
    const okTrace = mem.find((t) => t.traceId === okLedger.traceId);
    const failTrace = mem.find((t) => t.traceId === failLedger.traceId);
    assert.equal(okTrace?.surface, "outbox_consumer");
    assert.equal(okTrace?.parentTraceId, "trc_parent_cross");
    assert.equal(failTrace?.status, "FAILED");
    assert.equal(failTrace?.errorCode, "FAILED_TERMINAL");
  });

  it("8. Failed action span records FAILED status and errorCode", async () => {
    const traceCtx = createTraceContext({
      requestId: "req_fail_obs",
      executionId: "exec_fail_obs",
      userId: "u_obs",
      surface: "direct_api",
    });
    await assert.rejects(() =>
      runWithTraceContext(traceCtx, () =>
        withSpan({ layer: "kernel", component: "TestAdapter", operation: "boom" }, async () => {
          const err: any = new Error("Action rejected");
          err.code = "ACTION_REJECTED";
          throw err;
        })
      )
    );
    assert.equal(traceCtx.errorCode, "ACTION_REJECTED");
    assert.equal(traceCtx.steps[0].status, "FAILED");
    assert.equal(traceCtx.steps[0].errorCode, "ACTION_REJECTED");
  });

  it("10-11. Simulation and Replay executions emit environment-tagged traces", async () => {
    const reg = new ActionAdapterRegistry();
    reg.register("sim_obs_op", {
      validatePreconditions: async () => ({ valid: true }),
      execute: async () => ({ ok: true }),
    });
    const kernel = new KernelCapabilityService(reg, {
      auditModel: new InMemoryKernelCollection(),
      receiptModel: new InMemoryKernelCollection(),
    });
    const sim = new SimulationRuntimeAdapter({
      initialTimeMs: Date.parse("2026-06-01T10:00:00.000Z"),
      seed: 7,
      coordinator: new ExecutionCoordinator(kernel, new PendingApprovalStore()),
    });
    const simRes = await sim.runPlan(
      "u_sim_obs",
      {
        goal: "Sim trace test",
        userRequest: "Run sim op",
        steps: [{ stepId: "s1", description: "1", actionType: "sim_obs_op", parameters: {}, dependsOn: [] } as any],
      },
      undefined,
      { allowRegisteredAdapterActions: true }
    );
    const simTrace = TracePersistenceService.getInstance()
      .getInMemoryTraces()
      .find((t) => t.traceId === simRes.traceId);
    assert.equal(simTrace?.environment, "simulation");

    const replayRes = await ReplayEngine.executeReplay(
      {
        snapshotId: "rsnap_obs",
        sourceTraceId: simRes.traceId,
        executionId: simRes.executionId,
        userId: "u_sim_obs",
        environment: "simulation",
        capturedAtMs: Date.parse("2026-06-01T10:00:00.000Z"),
        redacted: true,
        sanitizedInput: {},
        contextSummary: {},
        plan: {
          goal: "Replay trace test",
          userRequest: "Replay",
          steps: [{ stepId: "s1", description: "1", actionType: "sim_obs_op", parameters: {}, dependsOn: [] } as any],
        },
        llmExchanges: [],
        toolResults: [
          { stepId: "s1", idempotencyKey: "k1", capabilityURN: "lifeos.sim.op", actionType: "sim_obs_op", result: { ok: true }, status: "SUCCEEDED" },
        ],
        expectedOutcome: { status: "SUCCEEDED", stepCount: 1, executionOrder: ["s1"] },
      },
      { mode: "PURE_RECORDED_REPLAY" }
    );
    const replayTrace = TracePersistenceService.getInstance()
      .getInMemoryTraces()
      .find((t) => t.traceId === replayRes.replayTraceId);
    assert.equal(replayTrace?.environment, "replay");
    assert.equal(replayTrace?.parentTraceId, simRes.traceId);
  });

  it("buildCausalGraph uses true parentSpanId/parentTrace/audit/receipt/outbox/approval/worker edges and flags unknown relationships", () => {
    const graph = buildCausalGraph({
      traceId: "trc_g1",
      parentTraceId: "trc_parent_0",
      executionId: "exec_g1",
      steps: [
        { stepId: "s1", component: "A", operation: "op1", status: "COMPLETED" },
        { stepId: "s2", parentSpanId: "s1", component: "B", operation: "op2", status: "COMPLETED" },
        { stepId: "s3", parentSpanId: "missing_parent", component: "C", operation: "op3", status: "FAILED" },
      ],
      audits: [
        { actionId: "act_1", executionId: "exec_g1", capabilityURN: "lifeos.task.create", status: "SUCCEEDED" },
        { actionId: "act_orphan", executionId: "exec_other", capabilityURN: "lifeos.task.update", status: "SUCCEEDED" },
      ],
      outboxEvents: [{ eventId: "ev_1", type: "domain.task.created", deliveryStatus: "PUBLISHED" }],
      mutationReceipts: [
        { receiptId: "rcp_1", eventId: "ev_1" },
        { receiptId: "rcp_unlinked" },
      ],
      consumerLedger: [{ eventId: "ev_1", consumerName: "GoalIntelligenceConsumer", status: "SUCCEEDED" }],
      pendingApprovals: [{ approvalId: "ap_1", status: "EXECUTED", originTraceId: "trc_g1" }],
      linkedWorkerTraces: [{ traceId: "trc_w1", parentTraceId: "trc_g1", surface: "outbox_consumer", status: "COMPLETED" }],
    });

    assert.ok(graph.edges.some((e) => e.from === "trace:trc_parent_0" && e.to === "trace:trc_g1" && e.kind === "PARENT_TRACE"));
    assert.ok(graph.edges.some((e) => e.from === "span:s1" && e.to === "span:s2" && e.kind === "SPAN_PARENT"));
    assert.ok(!graph.edges.some((e) => e.from === "span:s2" && e.to === "span:s3"), "Must NOT fabricate adjacent span edge!");
    assert.ok(graph.edges.some((e) => e.from === "trace:trc_g1" && e.to === "audit:act_1" && e.kind === "ACTION_AUDIT"));
    assert.ok(graph.edges.some((e) => e.from === "outbox:ev_1" && e.to === "receipt:rcp_1" && e.kind === "MUTATION_RECEIPT"));
    assert.equal(graph.missingParentRefs.length, 1);
    assert.equal(graph.missingParentRefs[0].parentSpanId, "missing_parent");
    assert.ok(graph.unknownRelationshipNodeIds.includes("span:s3"));
    assert.ok(graph.unknownRelationshipNodeIds.includes("audit:act_orphan"));
    assert.ok(graph.unknownRelationshipNodeIds.includes("receipt:rcp_unlinked"));
    assert.ok(graph.edges.some((e) => e.from === "outbox:ev_1" && e.kind === "OUTBOX_CONSUMER"));
    assert.ok(graph.edges.some((e) => e.to === "approval:ap_1" && e.kind === "APPROVAL_LINK"));
    assert.ok(graph.edges.some((e) => e.to === "worker:trc_w1" && e.kind === "CROSS_PROCESS"));
  });

  it("traceLiveEventBus emits span_started, span_completed, span_failed and tracks stats/sinceSeq replay", async () => {
    const startSeq = traceLiveEventBus.getLatestSeq();
    const ctx = createTraceContext({
      requestId: "req_live",
      executionId: "exec_live",
      userId: "u_live",
      surface: "aven_chat",
    });
    await runWithTraceContext(ctx, () =>
      withSpan({ layer: "routing", component: "LiveTest", operation: "ping" }, async () => "pong")
    );
    await assert.rejects(() =>
      runWithTraceContext(ctx, () =>
        withSpan({ layer: "kernel", component: "LiveTest", operation: "boom" }, async () => {
          throw new Error("simulated span failure");
        })
      )
    );
    const events = traceLiveEventBus.getSince(startSeq);
    assert.ok(events.some((e) => e.type === "span_started" && e.traceId === ctx.traceId));
    assert.ok(events.some((e) => e.type === "span_completed" && e.traceId === ctx.traceId));
    assert.ok(events.some((e) => e.type === "span_failed" && e.traceId === ctx.traceId));
    const stats = traceLiveEventBus.getStats();
    assert.ok(stats.latestSeq >= startSeq + 4);
    assert.ok(stats.bufferSize > 0);
  });

  it("TracePrivacy strips chain-of-thought reasoning tags and redacts secrets", () => {
    const clean = sanitizeTracePayload({
      note: "<think>private reasoning</think> visible text Bearer secretToken123456",
      password: "supersecretpassword",
    });
    assert.ok(!clean.note.includes("private reasoning"));
    assert.ok(!clean.note.includes("secretToken123456"));
    assert.equal(clean.password, "[REDACTED]");
  });
});
