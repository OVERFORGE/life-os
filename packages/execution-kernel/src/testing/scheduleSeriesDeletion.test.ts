import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DOMAIN_CAPABILITIES,
  type ActionProposal,
} from "../orchestration/contracts/ActionProposalContracts";
import {
  CapabilityRegistry,
  resolveCanonicalCapabilityURN,
} from "../orchestration/capabilities/CapabilityRegistry";
import { evaluateOperationalRouting } from "../orchestration/supervisor/OperationalRoutingGate";
import {
  DeleteTemporalSeriesAdapter,
  CancelScheduleRangeAdapter,
} from "../temporal/adapters/TemporalActionAdapters";
import type { SemanticTurn } from "../orchestration/contracts/SemanticTurnContracts";

describe("Semantic Schedule Deletion & Capability Alias Normalization", () => {
  it("registers delete_temporal_series and cancel_schedule_range in DOMAIN_CAPABILITIES and CapabilityRegistry", () => {
    assert.ok(DOMAIN_CAPABILITIES.delete_temporal_series, "delete_temporal_series in DOMAIN_CAPABILITIES");
    assert.ok(DOMAIN_CAPABILITIES.cancel_schedule_range, "cancel_schedule_range in DOMAIN_CAPABILITIES");
    assert.equal(DOMAIN_CAPABILITIES.cancel_occurrence.targetEntityType, "schedule_block");

    const reg = CapabilityRegistry.getInstance();
    assert.ok(reg.hasCapability("cancel_occurrence"), "cancel_occurrence registered");
    assert.ok(reg.hasCapability("delete_temporal_series"), "delete_temporal_series registered");
    assert.ok(reg.hasCapability("cancel_schedule_range"), "cancel_schedule_range registered");
    assert.ok(reg.hasCapability("schedule_occurrence"), "schedule_occurrence registered");
    assert.ok(reg.hasCapability("create_temporal_series"), "create_temporal_series registered");
  });

  it("normalizes lifeos.schedule.* URN aliases without failing closed", () => {
    assert.equal(resolveCanonicalCapabilityURN("lifeos.schedule.cancel_occurrence"), "cancel_occurrence");
    assert.equal(resolveCanonicalCapabilityURN("lifeos.schedule.delete_series"), "delete_temporal_series");
    assert.equal(resolveCanonicalCapabilityURN("lifeos.schedule.cancel_range"), "cancel_schedule_range");

    const turn: SemanticTurn = {
      turnId: "turn_alias_test",
      rawInput: "remove all my university classes",
      primaryClassification: "ACTION_REQUEST",
      ambiguityStatus: "UNAMBIGUOUS",
      conversationalSummary: "Removing recurring university classes",
      operations: [
        {
          operationId: "op_1",
          domain: "productivity",
          actionType: "lifeos.schedule.delete_series" as any,
          capabilityURN: "lifeos.schedule.delete_series",
          payload: { title: "University", seriesId: "ser_uni_1" },
          targetReference: {
            referenceId: "ref_1",
            rawExpression: "university classes",
            kind: "DESCRIPTIVE",
            entityType: "schedule_block" as any,
            resolutionStrategy: "EXACT_TITLE",
            resolvedEntityId: "ser_uni_1",
          },
        },
      ],
    } as any;

    const routing = evaluateOperationalRouting(turn);
    assert.equal(routing.category, "SINGLE_ATOMIC_OPERATION");
    assert.equal(routing.eligibleForImmediateExecution, true);
    assert.equal(routing.proposals?.[0]?.actionType, "delete_temporal_series");
  });

  it("DeleteTemporalSeriesAdapter archives series, cancels future occurrences, preserves past history, and compensates", async () => {
    const seriesDocs: any[] = [
      {
        _id: "mongo_ser_1",
        seriesId: "ser_uni_1",
        userId: "u_1",
        title: "University",
        status: "ACTIVE",
        recurrence: { frequency: "WEEKLY", interval: 1, daysOfWeek: [1, 2, 3, 4, 5], effectiveStartDate: "2026-09-01" },
        baseStartTime: "09:00",
        baseDurationMinutes: 180,
        version: 1,
      },
    ];
    const occDocs: any[] = [
      { _id: "occ_past", occurrenceId: "occ_past", userId: "u_1", seriesId: "ser_uni_1", title: "University", dateOnly: "2026-12-10", status: "COMPLETED" },
      { _id: "occ_fut_1", occurrenceId: "occ_fut_1", userId: "u_1", seriesId: "ser_uni_1", title: "University", dateOnly: "2026-12-21", status: "SCHEDULED" },
      { _id: "occ_fut_2", occurrenceId: "occ_fut_2", userId: "u_1", seriesId: "ser_uni_1", title: "University", dateOnly: "2026-12-22", status: "SCHEDULED" },
    ];

    const fakeSeriesModel = {
      findOne: async (q: any) => seriesDocs.find((s) => !q.seriesId || s.seriesId === q.seriesId) || null,
      updateOne: async (q: any, u: any) => {
        const s = seriesDocs.find((d) => d.seriesId === q.seriesId);
        if (s && u.$set) {
          if (u.$set.status) s.status = u.$set.status;
          if ("recurrence.effectiveEndDate" in u.$set) s.recurrence.effectiveEndDate = u.$set["recurrence.effectiveEndDate"];
        }
      },
    };
    const fakeOccModel = {
      find: (q: any) => ({
        lean: async () =>
          occDocs.filter(
            (o) =>
              o.seriesId === q.seriesId &&
              o.status === q.status &&
              (!q.dateOnly?.$gte || o.dateOnly >= q.dateOnly.$gte)
          ),
      }),
      updateMany: async (q: any, u: any) => {
        const ids = q._id?.$in || q.occurrenceId?.$in || [];
        for (const o of occDocs) {
          if (ids.includes(o._id) || ids.includes(o.occurrenceId)) {
            if (u.$set?.status) o.status = u.$set.status;
          }
        }
      },
    };
    const fakeOutbox = {
      persistWithStandaloneFencing: async (args: any) => {
        const s = seriesDocs.find((d) => String(d._id) === String(args.aggregateId));
        if (s) {
          s.status = args.domainUpdates.status;
          s.recurrence.effectiveEndDate = args.domainUpdates["recurrence.effectiveEndDate"];
        }
      },
    };

    const adapter = new DeleteTemporalSeriesAdapter({
      seriesModel: fakeSeriesModel,
      occurrenceModel: fakeOccModel,
      outboxService: fakeOutbox,
    });

    const proposal: ActionProposal = {
      id: "prop_del_ser",
      domain: "productivity",
      actionType: "delete_temporal_series",
      rationale: "Semester ended",
      reversibility: "reversible_with_compensation",
      idempotencyKey: "idemp_del_ser_1",
      payload: { seriesId: "ser_uni_1", effectiveFromDate: "2026-12-19", preservePastHistory: true },
    };

    const valid = await adapter.validatePreconditions(proposal, "u_1");
    assert.equal(valid.valid, true);

    const res = await adapter.execute(proposal, "u_1");
    assert.equal(res.success, true);
    assert.equal(res.cancelledCount, 2);
    assert.equal(seriesDocs[0].status, "ARCHIVED");
    assert.equal(seriesDocs[0].recurrence.effectiveEndDate, "2026-12-18");
    assert.equal(occDocs[0].status, "COMPLETED"); // past preserved
    assert.equal(occDocs[1].status, "CANCELLED");
    assert.equal(occDocs[2].status, "CANCELLED");

    const comp = await adapter.compensate(proposal, res, "u_1");
    assert.equal(comp.compensated, true);
    assert.equal(seriesDocs[0].status, "ACTIVE");
    assert.equal(occDocs[1].status, "SCHEDULED");
    assert.equal(occDocs[2].status, "SCHEDULED");
  });

  it("CancelScheduleRangeAdapter cancels occurrences and materializes tombstones in range without archiving series", async () => {
    const seriesDocs: any[] = [
      {
        seriesId: "ser_uni_1",
        userId: "u_1",
        title: "University",
        kind: "HARD_EVENT",
        status: "ACTIVE",
        recurrence: { frequency: "WEEKLY", interval: 1, daysOfWeek: [1, 2], effectiveStartDate: "2026-09-01" },
        baseStartTime: "09:00",
        baseDurationMinutes: 120,
      },
    ];
    const occDocs: any[] = [
      { _id: "occ_mon", occurrenceId: "occ_ser_uni_1_2026-12-21", userId: "u_1", seriesId: "ser_uni_1", title: "University", dateOnly: "2026-12-21", status: "SCHEDULED" },
    ];

    const fakeSeriesModel = {
      find: () => ({ lean: async () => seriesDocs }),
    };
    const fakeOccModel = {
      find: (q: any) => ({
        lean: async () =>
          occDocs.filter(
            (o) =>
              o.status === q.status &&
              o.dateOnly >= q.dateOnly.$gte &&
              o.dateOnly <= q.dateOnly.$lte
          ),
      }),
      updateMany: async (q: any, u: any) => {
        const ids = q._id?.$in || [];
        for (const o of occDocs) {
          if (ids.includes(o._id)) o.status = u.$set.status;
        }
      },
      findOneAndUpdate: async (_q: any, doc: any) => {
        occDocs.push({ _id: doc.occurrenceId, ...doc });
      },
      deleteMany: async (q: any) => {
        const ids = q.occurrenceId?.$in || [];
        for (let i = occDocs.length - 1; i >= 0; i--) {
          if (ids.includes(occDocs[i].occurrenceId)) occDocs.splice(i, 1);
        }
      },
    };

    const adapter = new CancelScheduleRangeAdapter({
      seriesModel: fakeSeriesModel,
      occurrenceModel: fakeOccModel,
    });

    const proposal: ActionProposal = {
      id: "prop_range",
      domain: "productivity",
      actionType: "cancel_schedule_range",
      rationale: "Cancel university Monday and Tuesday",
      reversibility: "reversible_with_compensation",
      idempotencyKey: "idemp_range_1",
      payload: { startDate: "2026-12-21", endDate: "2026-12-22", title: "University" },
    };

    const res = await adapter.execute(proposal, "u_1");
    assert.equal(res.success, true);
    assert.equal(res.cancelledCount, 2); // 1 existing + 1 materialized tombstone for 2026-12-22 (Tuesday)
    assert.equal(seriesDocs[0].status, "ACTIVE"); // series stays active!
    assert.equal(occDocs.find((o) => o.dateOnly === "2026-12-21")?.status, "CANCELLED");
    assert.equal(occDocs.find((o) => o.dateOnly === "2026-12-22")?.status, "CANCELLED");
  });
});
