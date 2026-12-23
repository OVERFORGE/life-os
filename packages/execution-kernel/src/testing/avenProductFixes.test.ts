import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { QueryDailyLogsAdapter } from "../orchestration/kernel/InternalReadAdapters";
import { GroundedResponseGenerator } from "../orchestration/grounding/GroundedResponseGenerator";
import { DeleteTemporalSeriesAdapter } from "../temporal/adapters/TemporalActionAdapters";

describe("Aven Product Fixes Verification Suite", () => {
  it("QueryDailyLogsAdapter normalizes semantic section aliases (energy, stress, mood, mental_reflections)", async () => {
    const adapter = new QueryDailyLogsAdapter();
    const res = await adapter.validatePreconditions({
      id: "p_alias_1",
      domain: "productivity",
      actionType: "lifeos.daily_logs.query_range",
      payload: {
        startDate: "2026-12-19",
        endDate: "2026-12-19",
        sections: ["energy", "stress", "mood", "mental_reflections"],
      },
      rationale: "test semantic section alias normalization",
      confidence: 1,
      riskClass: "READ_ONLY",
      reversible: false,
      requiresApproval: false,
      idempotencyKey: "idem_alias_1",
      status: "PROPOSED",
    } as any);
    assert.equal(res.valid, true, `Expected valid preconditions, got: ${res.reason}`);
  });

  it("GroundedResponseGenerator produces warm, non-robotic copy for series/range deletions", () => {
    const gen = GroundedResponseGenerator.getInstance();

    const seriesText = gen.generateResponse(
      { id: "p1", actionType: "delete_temporal_series" } as any,
      [
        {
          actionId: "a1",
          actionType: "delete_temporal_series",
          status: "SUCCEEDED",
          success: true,
          targetEntity: { entityId: "ser_1", displayName: "University class", entityType: "schedule_block" },
          data: {
            title: "University class",
            effectiveFromDate: "2026-12-19",
            preservePastHistory: true,
            cancelledCount: 416,
          },
        } as any,
      ]
    );
    assert.ok(!seriesText.includes("416"), `Expected no raw count in reply: ${seriesText}`);
    assert.ok(seriesText.includes("University class"), `Expected title in reply: ${seriesText}`);

    const longRangeText = gen.generateResponse(
      { id: "p2", actionType: "cancel_schedule_range" } as any,
      [
        {
          actionId: "a2",
          actionType: "cancel_schedule_range",
          status: "SUCCEEDED",
          success: true,
          data: {
            title: "Gym",
            startDate: "2026-12-19",
            endDate: "2027-12-19",
            targetStatus: "CANCELLED",
            cancelledCount: 104,
          },
        } as any,
      ]
    );
    assert.ok(!longRangeText.includes("104"), `Expected no raw count in reply: ${longRangeText}`);
    assert.ok(longRangeText.toLowerCase().includes("going forward"), `Expected warm phrasing: ${longRangeText}`);
  });

  it("DeleteTemporalSeriesAdapter archives multiple seriesIds and compensates cleanly", async () => {
    const seriesDocs: Record<string, any> = {
      ser_a: { _id: "1", seriesId: "ser_a", userId: "u1", title: "Gym", status: "ACTIVE", version: 1, recurrence: {} },
      ser_b: { _id: "2", seriesId: "ser_b", userId: "u1", title: "Gym", status: "ACTIVE", version: 1, recurrence: {} },
    };
    const updatedManyCalls: any[] = [];
    const mockSeriesModel = {
      find: async ({ seriesId }: any) => {
        const ids: string[] = seriesId?.$in || [];
        return ids.map((id) => seriesDocs[id]).filter(Boolean);
      },
      updateMany: async (filter: any, update: any) => {
        updatedManyCalls.push({ filter, update });
        for (const id of filter.seriesId.$in) {
          if (seriesDocs[id]) seriesDocs[id].status = update.$set.status;
        }
      },
      updateOne: async (filter: any, update: any) => {
        const doc = seriesDocs[filter.seriesId];
        if (doc) doc.status = update.$set.status;
      },
    };
    const mockOccModel = {
      find: () => ({ lean: async () => [] }),
      updateMany: async () => {},
    };
    const mockOutbox = {
      persistWithStandaloneFencing: async ({ aggregateId, domainUpdates }: any) => {
        const doc = Object.values(seriesDocs).find((d) => d._id === aggregateId);
        if (doc) doc.status = domainUpdates.status;
      },
    };

    const adapter = new DeleteTemporalSeriesAdapter({
      seriesModel: mockSeriesModel,
      occurrenceModel: mockOccModel,
      outboxService: mockOutbox,
    });

    const execRes = await adapter.execute(
      {
        id: "p_bulk_1",
        domain: "productivity",
        actionType: "delete_temporal_series",
        payload: { seriesIds: ["ser_a", "ser_b"], title: "Gym", effectiveFromDate: "2026-12-20" },
      } as any,
      "u1"
    );

    assert.equal(execRes.archivedSeriesCount, 2);
    assert.equal(seriesDocs.ser_a.status, "ARCHIVED");
    assert.equal(seriesDocs.ser_b.status, "ARCHIVED");

    const compRes = await adapter.compensate(
      { payload: { seriesIds: ["ser_a", "ser_b"] } } as any,
      execRes,
      "u1"
    );
    assert.equal(compRes.compensated, true);
    assert.equal(seriesDocs.ser_a.status, "ACTIVE");
    assert.equal(seriesDocs.ser_b.status, "ACTIVE");
    assert.equal(updatedManyCalls.length, 1);
  });
});
