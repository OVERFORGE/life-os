import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  FrozenSimulationClock,
  SeededPrng,
  RecordedLlmTransport,
  InMemoryDeliveryCaptureSink,
  SimulationRuntimeAdapter,
  SimulationIsolationViolationError,
  assertSimulationSideEffectAllowed,
} from "../simulation/SimulationRuntimeAdapter";
import { ExternalCapabilityRouter } from "../orchestration/external/ExternalCapabilityRouter";
import { MemoryEvidenceConsumer } from "../events/consumers/MemoryEvidenceConsumer";
import { ChaosFaultInjector as DirectChaosInjector } from "../simulation/ChaosFaultInjector";

async function run() {
  console.log("=== Phase 5 Simulation Parity & Isolation Verification ===");

  // 1. FrozenSimulationClock
  const baseMs = Date.parse("2026-01-15T08:00:00.000Z");
  const clock = new FrozenSimulationClock(baseMs);
  assert.equal(clock.now(), baseMs);
  clock.advanceDays(2);
  assert.equal(clock.now(), baseMs + 2 * 86_400_000);
  assert.throws(() => clock.advanceMs(-1), /cannot move backwards/);
  console.log("PASS 1: FrozenSimulationClock deterministic time control");

  // 2. SeededPrng determinism
  const rngA = new SeededPrng(42);
  const rngB = new SeededPrng(42);
  const rngC = new SeededPrng(99);
  const seqA = Array.from({ length: 5 }, () => rngA.next());
  const seqB = Array.from({ length: 5 }, () => rngB.next());
  const seqC = Array.from({ length: 5 }, () => rngC.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  console.log("PASS 2: SeededPrng reproducible sequences");

  // 3. RecordedLlmTransport (recorded_replay hit/miss, deterministic_fixture, live_llm guard)
  const sampleMessages = [{ role: "user", content: "Plan my morning" }];
  const hash = RecordedLlmTransport.hashPrompt(sampleMessages);
  const replayTransport = new RecordedLlmTransport("recorded_replay");
  replayTransport.record({
    promptHash: hash,
    model: "llama-3.3-70b-versatile",
    provider: "groq",
    response: "Focus block at 09:00.",
  });
  const hit = await replayTransport.complete("morning_plan", sampleMessages);
  assert.equal(hit.deterministic, true);
  assert.equal(hit.response, "Focus block at 09:00.");
  await assert.rejects(
    () => replayTransport.complete("missing_key", [{ role: "user", content: "Unknown prompt" }]),
    /RECORDED_LLM_MISS/
  );

  const fixtureTransport = new RecordedLlmTransport(
    "deterministic_fixture",
    async (key) => `fixture:${key}`
  );
  const fixRes = await fixtureTransport.complete("triage", sampleMessages);
  assert.equal(fixRes.response, "fixture:triage");
  assert.equal(fixRes.deterministic, true);

  const liveGuardTransport = new RecordedLlmTransport("live_llm");
  await assert.rejects(
    () => liveGuardTransport.complete("triage", sampleMessages),
    /SIM_LIVE_LLM_GUARD/
  );
  console.log("PASS 3: RecordedLlmTransport modes & fail-closed guards");

  // 4. SimulationRuntimeAdapter policy & InMemoryDeliveryCaptureSink
  const adapter = new SimulationRuntimeAdapter({
    initialTimeMs: baseMs,
    seed: 1234,
    hitlMode: "DENY_ALL",
  });
  assert.equal(adapter.policy.allowProductionDb, false);
  assert.equal(adapter.policy.allowExternalMutations, false);
  assert.equal(adapter.policy.allowRealDelivery, false);
  const simCtx = adapter.createContext({ userId: "sim_user_1" });
  assert.equal(simCtx.environment, "simulation");
  assert.equal(simCtx.referenceTimeMs, baseMs);
  adapter.deliverySink.capture("sse", "sim_user_1", { ok: true }, clock.now());
  assert.equal(adapter.deliverySink.items.length, 1);
  console.log("PASS 4: SimulationRuntimeAdapter context, policy & delivery capture sink");

  // 5. Fail-closed side-effect blocking in ExternalCapabilityRouter
  assert.throws(
    () => assertSimulationSideEffectAllowed("productivity.email.send_message"),
    SimulationIsolationViolationError
  );
  assert.throws(
    () =>
      ExternalCapabilityRouter.guardBeforeDispatch({
        capabilityURN: "productivity.calendar.create_event",
        environment: "simulation",
      }),
    SimulationIsolationViolationError
  );
  assert.throws(
    () =>
      ExternalCapabilityRouter.guardBeforeDispatch({
        capabilityURN: "productivity.email.search_messages",
        isReplay: true,
      }),
    SimulationIsolationViolationError
  );
  const allowed = ExternalCapabilityRouter.guardBeforeDispatch({
    capabilityURN: "productivity.email.search_messages",
    environment: "simulation",
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.domain, "communication");
  console.log("PASS 5: ExternalCapabilityRouter fail-closed simulation & replay guards");

  // 6. ChaosFaultInjector injects real failures
  const injector = new DirectChaosInjector();
  injector.inject({
    faultType: "PROVIDER_TIMEOUT",
    target: "gmail.send",
    remainingHits: 1,
  });
  let threwTimeout = false;
  try {
    await injector.wrap("PROVIDER_TIMEOUT", "gmail.send", async () => "ok");
  } catch (err: any) {
    threwTimeout = err.code === "PROVIDER_TIMEOUT" && err.isUncertainOutcome === true;
  }
  assert.equal(threwTimeout, true);
  assert.equal(injector.triggered.length, 1);
  // Second call succeeds because remainingHits decremented to 0
  const second = await injector.wrap("PROVIDER_TIMEOUT", "gmail.send", async () => "ok");
  assert.equal(second, "ok");
  console.log("PASS 6: ChaosFaultInjector real fault injection & tracking");

  // 7. MemoryEvidenceConsumer supports injected simulation models
  const fakeModel = {} as any;
  const memConsumer = new MemoryEvidenceConsumer({
    sourceRecordModel: fakeModel,
    personalMemoryModel: fakeModel,
  });
  assert.equal(memConsumer.name, "MemoryEvidenceConsumer");
  assert.equal(memConsumer.getInjectedModels().sourceRecordModel, fakeModel);

  // 8. Verify simOutboxDrain registers 9/9 consumers including MemoryEvidenceConsumer
  const simDrainPath = path.resolve(__dirname, "../../../../apps/web/simulation/runtime/simOutboxDrain.ts");
  const simDrainSrc = fs.readFileSync(simDrainPath, "utf8");
  const registerMatches = simDrainSrc.match(/consumerRegistry\.register\(/g) || [];
  assert.equal(registerMatches.length, 9, `Expected 9 registered consumers in simOutboxDrain.ts, got ${registerMatches.length}`);
  assert.ok(simDrainSrc.includes("new MemoryEvidenceConsumer("), "simOutboxDrain.ts must register MemoryEvidenceConsumer");
  console.log("PASS 7: MemoryEvidenceConsumer injection & 9/9 simOutboxDrain consumer parity");

  console.log("=== ALL PHASE 5 CHECKS PASSED (7/7) ===");
}

run().catch((err) => {
  console.error("Phase 5 test failed:", err);
  process.exit(1);
});
