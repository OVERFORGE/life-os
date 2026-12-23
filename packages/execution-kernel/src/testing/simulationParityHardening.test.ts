import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SimulationRuntimeAdapter,
  SimulationIsolationViolationError,
  assertSimulationEnvironmentIsolated,
  assertSimulationSideEffectAllowed,
  RecordedLlmTransport,
} from "../simulation/SimulationRuntimeAdapter";
import {
  ActionAdapterRegistry,
  KernelCapabilityService,
  ExecutionCoordinator,
  PendingApprovalStore,
  CapabilityRegistry,
  ObjectiveVerificationEngine,
  createRequestContext,
} from "../orchestration";
import { InMemoryKernelCollection } from "../orchestration/kernel/InMemoryAuditStore";
import { ConsumerRegistry } from "../events/consumers/ConsumerRegistry";
import { TracePersistenceService } from "../orchestration/observability/TracePersistenceService";
import { KernelMetricsRegistry } from "../diagnostics/KernelMetricsRegistry";
import { BehavioralProfile } from "../learning/BehaviorProfile";

const REQUIRED_9_CONSUMERS = [
  "GoalIntelligenceConsumer",
  "ExecutionGraphConsumer",
  "TemporalConflictConsumer",
  "PhysicalReadinessConsumer",
  "CadenceLearningConsumer",
  "BehavioralIntelligenceConsumer",
  "CognitiveHistoryConsumer",
  "StateHistoryConsumer",
  "MemoryEvidenceConsumer",
];

describe("Workstream C: Production / Simulation Parity & Isolation Hardening", () => {
  it("1. simOutboxDrain registers all 9 canonical production consumers", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../../../apps/web/simulation/runtime/simOutboxDrain.ts"),
      "utf8"
    );
    for (const consumerName of REQUIRED_9_CONSUMERS) {
      assert.ok(src.includes(`new ${consumerName}(`), `Missing ${consumerName} in simOutboxDrain.ts`);
    }
  });

  it("2. ConsumerRegistry enforces idempotency on duplicate dispatch and sibling failure isolation", async () => {
    const ledgerModel = new InMemoryKernelCollection();
    // Add findOne matching ledgerKey
    const origFindOne = ledgerModel.findOne.bind(ledgerModel);
    ledgerModel.findOne = async (filter: any) => {
      if (filter.ledgerKey) {
        return ledgerModel.docs.get(filter.ledgerKey) || null;
      }
      return origFindOne(filter);
    };
    const origUpsert = ledgerModel.findOneAndUpdate.bind(ledgerModel);
    ledgerModel.findOneAndUpdate = async (filter: any, update: any) => {
      const key = filter.ledgerKey;
      const merged = { ...(ledgerModel.docs.get(key) || {}), ...(update?.$set || {}) };
      ledgerModel.docs.set(key, merged);
      return merged;
    };

    const registry = new ConsumerRegistry({ ledgerModel });
    let okCalls = 0;
    let failCalls = 0;

    registry.register({
      name: "GoodConsumer",
      targetCategories: ["DOMAIN_EVENT"],
      targetTypes: ["domain.task.completed"],
      process: async () => {
        okCalls += 1;
        return { status: "SUCCEEDED" };
      },
    });
    registry.register({
      name: "FlakyConsumer",
      targetCategories: ["DOMAIN_EVENT"],
      targetTypes: ["domain.task.completed"],
      process: async () => {
        failCalls += 1;
        return { status: "FAILED_RETRYABLE", error: "transient" };
      },
    });

    const envelope: any = {
      eventId: "ev_parity_1",
      userId: "u_sim_parity",
      category: "DOMAIN_EVENT",
      type: "domain.task.completed",
      aggregateId: "task_1",
      aggregateVersion: 1,
      causalSequence: 1,
      payload: {},
      metadata: {
        traceId: "trc_origin_outbox",
        requestId: "req_origin_outbox",
        executionId: "exec_origin_outbox",
      },
    };

    // First attempt: GoodConsumer succeeds, FlakyConsumer fails
    const r1 = await registry.dispatch(envelope, 1);
    assert.equal(r1.success, false);
    assert.equal(okCalls, 1);
    assert.equal(failCalls, 1);
    assert.deepEqual(r1.processedConsumers, ["GoodConsumer"]);

    // Second attempt (retry): GoodConsumer MUST be skipped, only FlakyConsumer retried
    const r2 = await registry.dispatch(envelope, 2);
    assert.equal(okCalls, 1, "Succeeded sibling must not re-run on retry");
    assert.equal(failCalls, 2);
    assert.deepEqual(r2.skippedConsumers, ["GoodConsumer"]);
  });

  it("3. Production leakage guards block prod DB URI, real external capabilities, and live LLM", async () => {
    const prevProd = process.env.MONGODB_URI;
    process.env.MONGODB_URI = "mongodb+srv://user:pass@cluster.mongodb.net/life-os";
    try {
      assert.throws(
        () => assertSimulationEnvironmentIsolated("mongodb+srv://user:pass@cluster.mongodb.net/life-os"),
        SimulationIsolationViolationError
      );
      assert.throws(
        () => assertSimulationEnvironmentIsolated("mongodb://127.0.0.1:27017/life-os"),
        SimulationIsolationViolationError
      );
      // Isolated sim URI is allowed
      assert.doesNotThrow(() =>
        assertSimulationEnvironmentIsolated("mongodb://127.0.0.1:27017/lifeos_simulation")
      );
    } finally {
      if (prevProd === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevProd;
    }

    assert.throws(
      () => assertSimulationSideEffectAllowed("productivity.email.send_message"),
      SimulationIsolationViolationError
    );
    const liveTransport = new RecordedLlmTransport("live_llm");
    await assert.rejects(
      () => liveTransport.complete("k", [{ role: "user", content: "hi" }]),
      /SIM_LIVE_LLM_GUARD/
    );
  });

  it("4. Equivalent logical plan produces identical execution parity in prod-like vs simulation runtimes", async () => {
    const metricsBefore = JSON.stringify((KernelMetricsRegistry.getInstance() as any).getSummary?.() || {});
    const behaviorBefore = JSON.stringify((new BehavioralProfile() as any).getPatterns?.() || []);

    const makeHarness = () => {
      const reg = new ActionAdapterRegistry();
      reg.register("logical_step_1", {
        validatePreconditions: async () => ({ valid: true }),
        execute: async () => ({ score: 42 }),
      });
      reg.register("logical_step_2", {
        validatePreconditions: async () => ({ valid: true }),
        execute: async (proposal) => ({ doubled: Number(proposal.payload.input) * 2 }),
      });
      const kernel = new KernelCapabilityService(reg, {
        auditModel: new InMemoryKernelCollection(),
        receiptModel: new InMemoryKernelCollection(),
      });
      return new ExecutionCoordinator(
        kernel,
        new PendingApprovalStore(),
        CapabilityRegistry.getInstance(),
        new ObjectiveVerificationEngine()
      );
    };

    const plan: any = {
      goal: "Compute score",
      userRequest: "Double the score",
      steps: [
        { stepId: "s1", description: "1", actionType: "logical_step_1", parameters: {}, dependsOn: [] },
        { stepId: "s2", description: "2", actionType: "logical_step_2", parameters: { input: "$ref:s1.score" }, dependsOn: ["s1"] },
      ],
    };

    const prodLike = makeHarness();
    const prodRes = await prodLike.executePlan(
      createRequestContext({ userId: "u_parity_prod", environment: "production" }),
      plan,
      undefined,
      { allowRegisteredAdapterActions: true }
    );

    const simAdapter = new SimulationRuntimeAdapter({
      initialTimeMs: Date.parse("2026-06-01T10:00:00.000Z"),
      seed: 42,
      coordinator: makeHarness(),
      hitlMode: "DENY_ALL",
    });
    const simRes = await simAdapter.runPlan("u_parity_sim", plan, undefined, {
      allowRegisteredAdapterActions: true,
    });

    assert.equal(simRes.status, prodRes.status);
    assert.deepEqual(simRes.executionOrder, prodRes.executionOrder);
    assert.equal(simRes.actionsExecuted, prodRes.actionsExecuted);
    assert.deepEqual(
      simRes.steps.map((s) => s.data),
      prodRes.steps.map((s) => s.data)
    );
    // Delivery was captured in memory sink (zero real external delivery)
    assert.equal(simAdapter.deliverySink.items.length, 1);
    assert.equal(simAdapter.deliverySink.items[0].kind, "sse");
    // Simulation trace recorded with environment="simulation"
    const simTrace = TracePersistenceService.getInstance()
      .getInMemoryTraces()
      .find((t) => t.traceId === simRes.traceId);
    assert.ok(simTrace);
    assert.equal(simTrace.environment, "simulation");
    assert.equal(simTrace.surface, "simulation");
    // Global singletons untouched
    assert.equal(JSON.stringify((KernelMetricsRegistry.getInstance() as any).getSummary?.() || {}), metricsBefore);
    assert.equal(JSON.stringify((new BehavioralProfile() as any).getPatterns?.() || []), behaviorBefore);
  });

  it("5. Default SimulationRuntimeAdapter never uses production singletons and uses frozen clock + seeded PRNG", () => {
    const t0 = Date.parse("2026-07-04T08:30:00.000Z");
    const sim1 = new SimulationRuntimeAdapter({ initialTimeMs: t0, seed: 2026 });
    const sim2 = new SimulationRuntimeAdapter({ initialTimeMs: t0, seed: 2026 });

    assert.doesNotThrow(() => sim1.assertIsolatedFromProduction());
    assert.equal(sim1.createContext({ userId: "u_clk" }).referenceTimeMs, t0);
    assert.equal(sim1.rng.next(), sim2.rng.next(), "Seeded PRNG must be reproducible");

    // Passing production singleton fails closed
    const bad = new SimulationRuntimeAdapter({
      initialTimeMs: t0,
      seed: 1,
      coordinator: ExecutionCoordinator.getInstance(),
    });
    assert.throws(() => bad.assertIsolatedFromProduction(), SimulationIsolationViolationError);
  });

  it("6. All blocked external capabilities fail closed in simulation", () => {
    for (const cap of [
      "productivity.email.send_message",
      "productivity.calendar.create_event",
      "productivity.calendar.update_event",
      "productivity.calendar.delete_event",
      "productivity.storage.write_file",
      "external.webhook.dispatch",
      "notification.push.send",
    ]) {
      assert.throws(() => assertSimulationSideEffectAllowed(cap), SimulationIsolationViolationError);
    }
  });
});
