import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createTraceContext,
  runWithTraceContext,
  withSpan,
  linkTraceOutboxEvent,
  getActiveTraceContext,
  TracePersistenceService,
  isOtlpExportEnabled,
  buildOtlpPayload,
  computeRealSystemHealth,
} from "../orchestration/observability";
import {
  recordProviderTelemetry,
  getLastProviderTelemetry,
} from "../shared/modelRegistry";

describe("Phase 4: Observability Foundation & Causal Correlation", () => {
  it("withSpan captures nested parentSpanId relationships and stays fail-open", async () => {
    const ctx = createTraceContext({
      requestId: "req_p4_1",
      executionId: "exec_p4_1",
      userId: "u_p4",
      surface: "aven_chat",
      environment: "test",
    });

    const out = await runWithTraceContext(ctx, async () => {
      return withSpan(
        { layer: "context", component: "ParentComp", operation: "parentOp", inputs: { apiKey: "secret-123" } },
        async (parentSpan) => {
          const inner = await withSpan(
            { layer: "kernel", component: "ChildComp", operation: "childOp" },
            async () => {
              linkTraceOutboxEvent("evt_causal_001");
              return 42;
            }
          );
          parentSpan.setOutput({ inner });
          return inner;
        }
      );
    });

    assert.equal(out, 42);
    assert.equal(ctx.steps.length, 2);
    const child = ctx.steps.find((s) => s.component === "ChildComp")!;
    const parent = ctx.steps.find((s) => s.component === "ParentComp")!;
    assert.equal(child.parentSpanId, parent.stepId);
    assert.ok(ctx.outboxEventIds.includes("evt_causal_001"));
    // Secret must be redacted
    assert.notEqual(parent.inputs?.apiKey, "secret-123");
  });

  it("withSpan records errorCode and rethrows original error unchanged", async () => {
    const ctx = createTraceContext({
      requestId: "req_p4_err",
      executionId: "exec_p4_err",
      userId: "u_p4",
      surface: "direct_api",
    });

    await assert.rejects(
      () =>
        runWithTraceContext(ctx, () =>
          withSpan(
            { layer: "kernel", component: "FailComp", operation: "boom" },
            async () => {
              const e: any = new Error("DB write refused");
              e.code = "DB_REFUSED";
              throw e;
            }
          )
        ),
      /DB write refused/
    );

    assert.equal(ctx.errorCode, "DB_REFUSED");
    assert.equal(ctx.steps[0].status, "FAILED");
    assert.equal(ctx.steps[0].errorCode, "DB_REFUSED");
  });

  it("Concurrent requests keep providerTelemetry isolated via AsyncLocalStorage", async () => {
    const ctxA = createTraceContext({
      requestId: "req_A",
      executionId: "exec_A",
      userId: "u_A",
      surface: "aven_chat",
    });
    const ctxB = createTraceContext({
      requestId: "req_B",
      executionId: "exec_B",
      userId: "u_B",
      surface: "aven_chat",
    });

    const [telA, telB] = await Promise.all([
      runWithTraceContext(ctxA, async () => {
        recordProviderTelemetry({
          requestedModel: "model-alpha",
          resolvedModel: "model-alpha",
          attemptedModels: ["model-alpha"],
          providerFallbackCount: 0,
          quotaDegraded: false,
          timestamp: Date.now(),
        });
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(getActiveTraceContext()?.executionId, "exec_A");
        return getLastProviderTelemetry();
      }),
      runWithTraceContext(ctxB, async () => {
        recordProviderTelemetry({
          requestedModel: "model-alpha",
          resolvedModel: "model-beta",
          attemptedModels: ["model-alpha", "model-beta"],
          providerFallbackCount: 2,
          quotaDegraded: true,
          timestamp: Date.now(),
        });
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(getActiveTraceContext()?.executionId, "exec_B");
        return getLastProviderTelemetry();
      }),
    ]);

    assert.equal(telA?.resolvedModel, "model-alpha");
    assert.equal(telB?.resolvedModel, "model-beta");
    assert.equal(telB?.providerFallbackCount, 2);
  });

  it("TracePersistenceService stores ExecutionTraceRecordV2 fields in memory ring buffer", async () => {
    const ctx = createTraceContext({
      requestId: "req_p4_v2",
      executionId: "exec_p4_v2",
      userId: "u_v2",
      surface: "aven_chat",
      environment: "simulation",
    });
    await TracePersistenceService.getInstance().persistTrace({
      ctx,
      status: "COMPLETED",
      routingStrategy: "FAST_PATH",
      terminationReason: "GOAL_SATISFIED",
      userMessage: "hi",
      finalResponse: "hello",
    });
    const latest = TracePersistenceService.getInstance().getInMemoryTraces()[0];
    assert.equal(latest.schemaVersion, 2);
    assert.equal(latest.environment, "simulation");
    assert.equal(latest.traceId, ctx.traceId);
  });

  it("OTLP export is disabled by default and builds valid OTLP payload structure", () => {
    assert.equal(isOtlpExportEnabled({}), false);
    assert.equal(
      isOtlpExportEnabled({ LIFEOS_OTLP_EXPORT_ENABLED: "true", OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.local" }),
      true
    );
    const payload = buildOtlpPayload({
      traceId: "trc_1",
      executionId: "exec_1",
      environment: "test",
      surface: "aven_chat",
      status: "COMPLETED",
      startedAtMs: 1000,
      endedAtMs: 1050,
      steps: [
        {
          stepId: "s1",
          layer: "kernel",
          component: "Test",
          operation: "op",
          status: "COMPLETED",
          startedAtMs: 1000,
          durationMs: 50,
        },
      ],
    });
    assert.ok(Array.isArray(payload.resourceSpans));
    assert.equal(payload.resourceSpans[0].scopeSpans[0].spans.length, 1);
  });

  it("computeRealSystemHealth reports UNAVAILABLE honestly when disconnected (never fake 100/100)", async () => {
    const health = await computeRealSystemHealth(24);
    assert.ok(health.status === "UNAVAILABLE" || health.dbConnected === true);
    if (!health.dbConnected) {
      assert.equal(health.traces.errorRatePercent, null);
      assert.equal(health.traces.avgDurationMs, null);
    }
  });
});
