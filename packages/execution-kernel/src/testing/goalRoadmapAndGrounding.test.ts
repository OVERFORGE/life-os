import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildGroundedFiniteGoalRoadmap,
} from "../planning/GoalRoadmapBuilder";
import {
  assignSlotToDate,
  type CapacitySlotReport,
} from "../planning/CapacitySlotFinder";
import { sanitizeAssistantOutputText } from "../orchestration/grounding/UserSafeErrorTranslator";
import { GroundedResponseGenerator } from "../orchestration/grounding/GroundedResponseGenerator";
import { buildExecutionEvidencePackage } from "../orchestration/grounding/EvidencePackageBuilder";

function makeMockCapacityReport(startDate: string): CapacitySlotReport {
  return {
    startDate,
    endDate: "2027-01-10",
    sessionDurationMinutes: 60,
    telemetryStatus: "OBSERVED",
    peakHours: ["19:00", "20:00"],
    troughHours: ["14:00"],
    preferredWindows: ["evening"],
    activeGoalLoadPercent: 25,
    slots: [
      {
        date: startDate,
        dayLabel: "Mon, Dec 28",
        startTime: "19:00",
        endTime: "20:00",
        durationMinutes: 60,
        score: 0.92,
        estimatedEnergy: 8,
        energyBand: "peak",
        reason: "peak energy (8/10) · matches preferred window · schedule free",
      },
    ],
    recommendedWeeklyTemplate: {
      preferredTime: "19:00",
      durationMinutes: 60,
      preferredWeekdays: [1, 3, 5],
      reason: "Best open 60-minute window around 19:00 based on your schedule and recent energy",
    },
    freeWindows: [],
    coverageNote: "Ranked using 12 energy check-ins from the past 14 days.",
  };
}

describe("Option A Finite Goal Roadmap & Grounding Guarantees", () => {
  it("hydrates 4 properly spaced milestones with 3-4 dated/timed tasks each (never 1 week = 1 day)", async () => {
    const startDate = "2026-12-28";
    const capacityReport = makeMockCapacityReport(startDate);

    const roadmap = await buildGroundedFiniteGoalRoadmap({
      userId: "user_test_1",
      title: "Master AI Agent Engineering",
      horizon: "3 Months",
      startDate,
      capacityReport,
      rawMilestones: [
        // Simulate planner emitting 4 collapsed dates with 0 tasks
        { title: "Foundations & LLM APIs", targetDate: "2026-12-28" },
        { title: "Tool Use & Memory", targetDate: "2026-12-29" },
        { title: "Multi-Agent Systems", targetDate: "2026-12-30" },
        { title: "Deployment & Evals", targetDate: "2026-12-31" },
      ],
      researchEvidence: [
        {
          results: [
            { title: "AI Agent Engineering Roadmap 2026", snippet: "Prompting, tool calling, RAG, LangGraph, evals." },
          ],
        },
      ],
      // Skip live LLM call for deterministic unit test
      llmComplete: async () => "invalid non-json",
    });

    assert.equal(roadmap.milestones.length, 4);
    assert.equal(roadmap.horizon, "3 Months");
    assert.ok(roadmap.researchHighlights.includes("AI Agent Engineering Roadmap 2026"));

    // Verify monotonically spaced milestone target dates (each >= 14 days apart across 90d horizon)
    let prevMsTime = 0;
    let totalTasks = 0;
    for (const ms of roadmap.milestones) {
      assert.match(ms.targetDate || "", /^\d{4}-\d{2}-\d{2}$/);
      const msTime = new Date(`${ms.targetDate}T12:00:00Z`).getTime();
      if (prevMsTime > 0) {
        const gapDays = Math.round((msTime - prevMsTime) / 86_400_000);
        assert.ok(gapDays >= 14, `Expected milestone gap >= 14 days, got ${gapDays}`);
      }
      prevMsTime = msTime;

      assert.ok(ms.tasks.length >= 3, `Expected >= 3 tasks per milestone, got ${ms.tasks.length}`);
      for (const t of ms.tasks) {
        assert.match(t.dueDate || "", /^\d{4}-\d{2}-\d{2}$/);
        assert.equal(t.dueTime, "19:00");
        assert.equal(t.estimatedMinutes, 60);
        assert.ok(t.dueDate! <= ms.targetDate!, `Task dueDate ${t.dueDate} exceeds milestone targetDate ${ms.targetDate}`);
        totalTasks++;
      }
    }
    assert.ok(totalTasks >= 12, `Expected >= 12 total tasks, got ${totalTasks}`);
  });

  it("assignSlotToDate avoids double-booking the same date and time", () => {
    const report = makeMockCapacityReport("2026-12-28");
    const used = new Set<string>();
    const first = assignSlotToDate("2026-12-28", report, used);
    const second = assignSlotToDate("2026-12-28", report, used);
    assert.equal(first.dueTime, "19:00");
    assert.notEqual(second.dueTime, "19:00");
  });

  it("sanitizeAssistantOutputText strips 【step_...】, [step_...], and <br> tags", () => {
    const dirty =
      "You have 13 free slots 【step_3_find_capacity】 and roadmap sources [step_1_research_curriculum].\n| A | B |\n|---|---|\n| One<br>Two | **Bold** |";
    const clean = sanitizeAssistantOutputText(dirty);
    assert.ok(!clean.includes("step_3_find_capacity"));
    assert.ok(!clean.includes("step_1_research_curriculum"));
    assert.ok(!clean.includes("<br>"));
    assert.ok(clean.includes("One; Two"));
    assert.ok(clean.includes("| A | B |"));
  });

  it("synthesizeFromEvidence omits stepId/provenance/raw URNs from the LLM prompt", async () => {
    let capturedPrompt = "";
    const pkg = buildExecutionEvidencePackage({
      objective: "Summarize my week",
      steps: [
        {
          stepId: "step_3_find_capacity",
          capabilityURN: "lifeos.planning.find_capacity_slots",
          data: { slots: [{ date: "2026-12-28", startTime: "19:00" }] },
          status: "SUCCESS",
          success: true,
          auditId: "audit_secret_123",
          integrityHash: "hash_secret_456",
        },
      ],
    });

    await GroundedResponseGenerator.getInstance().synthesizeFromEvidence(pkg, {
      llmComplete: async (prompt) => {
        capturedPrompt = prompt;
        return "You have an open slot on Dec 28 at 19:00 for a focused session.";
      },
    });

    assert.ok(!capturedPrompt.includes("step_3_find_capacity"));
    assert.ok(!capturedPrompt.includes("audit_secret_123"));
    assert.ok(!capturedPrompt.includes("hash_secret_456"));
    assert.ok(capturedPrompt.includes("Available Time Slots"));
  });

  it("renders finite goal draft markdown with milestone table and scheduled tasks", () => {
    const md = GroundedResponseGenerator.getInstance().generateResponse(
      { primaryClassification: "ACTION_REQUEST", ambiguityStatus: "UNAMBIGUOUS", operations: [] } as any,
      [
        {
          actionId: "act_1",
          idempotencyKey: "k1",
          actionType: "propose_goal" as any,
          status: "SUCCEEDED",
          success: true,
          timestamp: Date.now(),
          data: {
            proposal: {
              title: "Master AI Agent Engineering",
              horizon: "3 Months",
              targetCompletionDate: "2027-03-28",
              nature: "finite_deliverable",
              milestones: [
                {
                  title: "Foundations",
                  targetDate: "2027-01-19",
                  tasks: [
                    { title: "Study LLM prompting", dueDate: "2026-12-28", dueTime: "19:00", estimatedMinutes: 60 },
                  ],
                },
              ],
            },
          },
        },
      ]
    );

    assert.ok(md.includes("### Goal Draft — Master AI Agent Engineering"));
    assert.ok(md.includes("| 1 | **Foundations** | 2027-01-19 | 1 scheduled |"));
    assert.ok(md.includes("**2026-12-28 · 19:00 (60m)** — Study LLM prompting"));
    assert.ok(md.includes("Timeline"));
  });
});
