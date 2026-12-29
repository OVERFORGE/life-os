import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SLEEP_CONSTANTS } from "../pipeline/PipelineConstants";
import { CognitiveStateEngine } from "../worldv2/CognitiveStateEngine";
import { LifeStateEngine } from "../worldv2/LifeStateEngine";
import { translateUnrealizableForAven } from "../orchestration/grounding/UserSafeErrorTranslator";
import { normalizeAndValidatePublicUrl } from "../services/UrlResearchService";
import { GroundedResponseGenerator } from "../orchestration/grounding/GroundedResponseGenerator";
import { CapabilityRegistry } from "../orchestration/capabilities/CapabilityRegistry";

describe("Unified Phases 1-4 Upgrade Guarantees", () => {
  it("Phase 2: Sleep optimal floor allows personal adaptation down to 5.5h with smoothed 2.5h floor", () => {
    assert.equal(SLEEP_CONSTANTS.OPTIMAL_MIN_HOURS, 5.5);
    assert.equal(SLEEP_CONSTANTS.SHORT_SLEEP_FLOOR_HOURS, 2.5);
  });

  it("Phase 2: CognitiveStateEngine fuses fresh micro-checkin energy even when canonical capacity is present", () => {
    const now = Date.now();
    const res = CognitiveStateEngine.getInstance().evaluate({
      userId: "u1",
      observations: [],
      currentTime: now,
      capacity: {
        acuteEnergy: { value: 0.4, status: "OBSERVED", provenance: "SYSTEM", confidence: 0.7, observedAtMs: now - 3 * 3600_000 },
        recovery: { value: 0.4, status: "OBSERVED", provenance: "SYSTEM", confidence: 0.7, observedAtMs: now - 3 * 3600_000 },
        strainReserve: { value: 0.8, status: "OBSERVED", provenance: "SYSTEM", confidence: 0.7, observedAtMs: now - 3 * 3600_000 },
        baselineOffset: 0,
        intraDayDrain: 0,
        rawCapacity: 0.4,
        safeDivisor: 0.4,
        effortBudgetPts: 5,
        status: "MODERATE",
        confidence: 0.7,
      },
      recentMicroCheckin: {
        userId: "u1",
        timestamp: now - 15 * 60_000,
        perceivedEnergy: 0.9,
        perceivedStress: 0.2,
      },
    });
    assert.ok(res.energy.estimate > 0.6, `Expected live micro-checkin to lift energy > 0.6, got ${res.energy.estimate}`);
    assert.ok(res.energy.primaryFactors.includes("User Micro-Checkin Calibration"));
  });

  it("Phase 2: LifeStateEngine removes free +0.40 inflation for FocusedExecution when velocity is zero", () => {
    const res = LifeStateEngine.getInstance().evaluate({
      observations: [
        { id: "o1", type: "TaskExecutionVelocity", normalizedValue: 0, rawValue: 0, timestamp: Date.now(), source: "system" } as any,
        { id: "o2", type: "EnergyDeficit", normalizedValue: 0.4, rawValue: 0.6, timestamp: Date.now(), source: "system" } as any,
      ],
    });
    assert.equal(res.diagnostics.candidateScores.FocusedExecution, 0);
  });

  it("Phase 3: translateUnrealizableForAven rewrites robotic 3rd-person reasons into Aven voice", () => {
    const out = translateUnrealizableForAven(
      "The user's request 'yes add the rest of them as well' is context-dependent and lacks the necessary information."
    );
    assert.ok(!/the user/i.test(out));
    assert.ok(!/context-dependent/i.test(out));
    assert.ok(out.length > 10);
  });

  it("Phase 3: UrlResearchService blocks private/SSRF targets and allows public GitHub URLs", () => {
    assert.equal(normalizeAndValidatePublicUrl("http://localhost:3000/api/health").valid, false);
    assert.equal(normalizeAndValidatePublicUrl("http://127.0.0.1/admin").valid, false);
    assert.equal(normalizeAndValidatePublicUrl("http://192.168.1.5/").valid, false);
    assert.equal(normalizeAndValidatePublicUrl("http://169.254.169.254/latest/meta-data").valid, false);
    const ok = normalizeAndValidatePublicUrl("github.com/OVERFORGE/life-os");
    assert.equal(ok.valid, true);
    assert.equal(ok.url?.protocol, "https:");
  });

  it("Phase 3 & 4: CapabilityRegistry registers fetch_url and TaskBatchProposal lifecycle", () => {
    const reg = CapabilityRegistry.getInstance();
    assert.ok(reg.hasCapability("lifeos.research.fetch_url"));
    assert.ok(reg.hasCapability("propose_task_batch"));
    assert.ok(reg.hasCapability("revise_task_batch"));
    assert.ok(reg.hasCapability("confirm_task_batch"));
    assert.ok(reg.hasCapability("discard_task_batch"));
  });

  it("Phase 4: GroundedResponseGenerator renders variable-duration TaskBatchProposal table", () => {
    const md = GroundedResponseGenerator.getInstance().generateResponse(
      { primaryClassification: "ACTION_REQUEST", ambiguityStatus: "UNAMBIGUOUS", operations: [] } as any,
      [
        {
          actionId: "b1",
          idempotencyKey: "kb1",
          actionType: "propose_task_batch" as any,
          status: "SUCCEEDED",
          success: true,
          timestamp: Date.now(),
          data: {
            batch: {
              title: "Structured Output Sprint",
              tasks: [
                { title: "Define JSON schema", dueDate: "2026-12-30", dueTime: "19:00", estimatedMinutes: 45 },
                { title: "Implement parser + retries", dueDate: "2026-12-31", dueTime: "19:00", estimatedMinutes: 120 },
              ],
            },
          },
        },
      ]
    );
    assert.ok(md.includes("### Action Plan — Structured Output Sprint"));
    assert.ok(md.includes("| 1 | 2026-12-30 · 19:00 | 45m | **Define JSON schema** |"));
    assert.ok(md.includes("| 2 | 2026-12-31 · 19:00 | 120m | **Implement parser + retries** |"));
  });
});

