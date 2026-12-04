import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { PersonalMemory } from "../../../../apps/web/server/db/models/PersonalMemory";
import { MemorySourceRecord } from "../../../../apps/web/server/db/models/MemorySourceRecord";
import { MemoryEntityModel } from "../../../../apps/web/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "../../../../apps/web/server/db/models/MemoryEdgeModel";
import { CoreMemoryBlockModel } from "../../../../apps/web/server/db/models/CoreMemoryBlockModel";
import { LifeEraModel } from "../../../../apps/web/server/db/models/LifeEraModel";
import { DailyLog } from "../../../../apps/web/server/db/models/DailyLog";
import { Goal } from "../../../../apps/web/features/goals/models/Goal";
import { MemoryRepository } from "../memory/MemoryRepository";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";
import { MemoryEntityResolverService } from "../memory/MemoryEntityResolverService";
import { MemoryEvidenceConsumer } from "../events/consumers/MemoryEvidenceConsumer";
import { MemoryConsolidationEngine } from "../memory/MemoryConsolidationEngine";
import { MemoryGraphProjectionService } from "../memory/MemoryGraphProjectionService";
import { MemoryTimelineProjectionService } from "../memory/MemoryTimelineProjectionService";
import { IncidentService } from "../incidents/IncidentService";

describe("WS4 Gate 4: Entity/Relationship Resolution, Unified Life Evidence, Zero-Regex Consolidation & Projections", () => {
  let userA: string;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws4-memory-gate4" });
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      PersonalMemory.deleteMany({}),
      MemorySourceRecord.deleteMany({}),
      MemoryEntityModel.deleteMany({}),
      MemoryEdgeModel.deleteMany({}),
      CoreMemoryBlockModel.deleteMany({}),
      LifeEraModel.deleteMany({}),
      DailyLog.deleteMany({}),
      Goal.deleteMany({}),
    ]);
    MemoryRepository.getInstance().clearInMemoryStore();

    const uA = await User.create({ name: "WS4 User A", email: "ws4_a@test.local" });
    userA = String(uA._id);
  });

  it("1. Relationship evolution (colleague -> co_founder) supports point-in-time queries and closes superseded validTo/txTo", async () => {
    const resolver = MemoryEntityResolverService.getInstance();
    const userEnt = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "WS4 User A",
      kind: "person",
    });
    const alexEnt = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex Rivera",
      kind: "person",
      aliases: ["alex"],
      summary: "Engineering partner",
    });
    assert.ok(userEnt.status !== "AMBIGUOUS_PENDING_REVIEW" && alexEnt.status !== "AMBIGUOUS_PENDING_REVIEW");

    const t2024 = Date.parse("2024-06-01T00:00:00.000Z");
    const t2025Mid = Date.parse("2025-01-01T00:00:00.000Z");
    const t2026 = Date.parse("2026-06-01T00:00:00.000Z");

    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: userEnt.entity.entityId,
      toEntityId: alexEnt.entity.entityId,
      relationType: "colleague",
      label: "Colleague at Acme",
      validFrom: t2024,
    });

    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: userEnt.entity.entityId,
      toEntityId: alexEnt.entity.entityId,
      relationType: "co_founder",
      label: "Co-founder at LifeOS",
      validFrom: t2026,
      supersedesPreviousRelation: true,
    });

    const roleIn2025 = await resolver.getEntityRoleAtTime(
      userA,
      userEnt.entity.entityId,
      alexEnt.entity.entityId,
      t2025Mid
    );
    assert.strictEqual(roleIn2025?.relationType, "colleague");

    const currentRole = await resolver.getEntityRoleAtTime(
      userA,
      userEnt.entity.entityId,
      alexEnt.entity.entityId,
      t2026 + 1000
    );
    assert.strictEqual(currentRole?.relationType, "co_founder");

    const allEdges = await MemoryEdgeModel.find({
      userId: new mongoose.Types.ObjectId(userA),
    }).lean();
    assert.strictEqual(allEdges.length, 2);
    const oldEdge = allEdges.find((e) => e.relationType === "colleague")!;
    assert.strictEqual(oldEdge.lifecycleStatus, "superseded");
    assert.ok(oldEdge.validTo && oldEdge.txTo);
  });

  it("2. Ambiguous duplicate names ('Alex') return AMBIGUOUS_PENDING_REVIEW without silent merging", async () => {
    const resolver = MemoryEntityResolverService.getInstance();
    await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex Rivera",
      kind: "person",
      aliases: ["alex"],
      summary: "Co-founder",
    });
    await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex Chen",
      kind: "person",
      aliases: ["alex"],
      summary: "Brother in Toronto",
    });

    const ambiguous = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex",
      kind: "person",
    });
    assert.strictEqual(ambiguous.status, "AMBIGUOUS_PENDING_REVIEW");
    if (ambiguous.status === "AMBIGUOUS_PENDING_REVIEW") {
      assert.strictEqual(ambiguous.candidateEntityIds.length, 2);
    }

    const disambiguated = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex",
      kind: "person",
      disambiguationHint: "Rivera",
    });
    assert.strictEqual(disambiguated.status, "RESOLVED");
    if (disambiguated.status === "RESOLVED") {
      assert.strictEqual(disambiguated.entity.displayName, "Alex Rivera");
    }
  });

  it("3. MemoryEvidenceConsumer ingests DailyLog, Goal (stalled/completed), LifeEra, and Chronicle events without mutating authoritative state", async () => {
    const goalDoc = await Goal.create({
      userId: new mongoose.Types.ObjectId(userA),
      title: "Launch V2",
      cadence: "weekly",
      status: "active",
    });
    const logDoc = await DailyLog.create({
      userId: new mongoose.Types.ObjectId(userA),
      date: "2026-12-01",
      mental: {
        notes: "Focused morning sprint, avoided afternoon meetings",
      },
    });

    const consumer = new MemoryEvidenceConsumer(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384))
    );

    const events: any[] = [
      {
        eventId: "evt_dl_1",
        userId: userA,
        category: "DOMAIN_EVENT",
        type: "domain.daily_log.updated",
        aggregateType: "daily_log",
        aggregateId: String(logDoc._id),
        timestamp: new Date().toISOString(),
        payload: { date: "2026-12-01", reflection: "Focused morning sprint, avoided afternoon meetings" },
      },
      {
        eventId: "evt_goal_stall_1",
        userId: userA,
        category: "DOMAIN_EVENT",
        type: "domain.goal.progress_updated",
        aggregateType: "goal",
        aggregateId: String(goalDoc._id),
        timestamp: new Date().toISOString(),
        payload: { goalId: String(goalDoc._id), title: "Launch V2", status: "stalled", progressPercent: 40, reason: "scope creep" },
      },
      {
        eventId: "evt_goal_done_1",
        userId: userA,
        category: "DOMAIN_EVENT",
        type: "domain.goal.completed",
        aggregateType: "goal",
        aggregateId: String(goalDoc._id),
        timestamp: new Date().toISOString(),
        payload: { goalId: String(goalDoc._id), title: "Launch V2", status: "completed", progressPercent: 100 },
      },
      {
        eventId: "evt_era_1",
        userId: userA,
        category: "DOMAIN_EVENT",
        type: "domain.life_era.transitioned",
        aggregateType: "life_era",
        aggregateId: "era_q4",
        timestamp: new Date().toISOString(),
        payload: { eraId: "era_q4", title: "Builder Season", theme: "Deep product shipping" },
      },
      {
        eventId: "evt_chron_1",
        userId: userA,
        category: "DOMAIN_EVENT",
        type: "domain.chronicle.milestone",
        aggregateType: "chronicle",
        aggregateId: "ms_1",
        timestamp: new Date().toISOString(),
        payload: { milestoneId: "ms_1", kind: "decision", summary: "Chose TypeScript monorepo", detail: "Chose TypeScript monorepo for shared contracts" },
      },
    ];

    for (const ev of events) {
      const res = await consumer.process(ev, 1);
      assert.strictEqual(res.status, "SUCCEEDED");
    }

    const mems = await PersonalMemory.find({ userId: new mongoose.Types.ObjectId(userA) }).lean();
    assert.strictEqual(mems.length, 5, "All 5 life events must produce PersonalMemory records");
    assert.ok(mems.some((m) => m.memoryType === "goal_intelligence"));
    assert.ok(mems.some((m) => m.epistemicKind === "decision"));

    // Authoritative Goal and DailyLog remain untouched
    const reloadedGoal = await Goal.findById(goalDoc._id).lean();
    assert.strictEqual(reloadedGoal?.status, "active");
    const reloadedLog = (await DailyLog.findById(logDoc._id).lean()) as any;
    assert.strictEqual(reloadedLog?.mental?.notes, "Focused morning sprint, avoided afternoon meetings");
  });

  it("4. Zero-regex MemoryConsolidationEngine decays 90d stale items, synthesizes patterns, and curates CoreMemoryBlockModel", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const now = Date.now();
    const oldMs = now - 100 * 24 * 3600 * 1000;

    // 100-day old low-evidence memory -> must decay to stale
    const oldMem = await repo.createMemory({
      userId: userA,
      content: "User tried a standing desk once in August",
      summary: "Standing desk trial",
      memoryType: "semantic_fact",
      domain: "wellness",
      source: "explicit_user_statement",
    });
    await PersonalMemory.updateOne(
      { memoryId: oldMem.id },
      { $set: { lastReinforcedAt: new Date(oldMs), firstObservedAt: new Date(oldMs) } }
    );

    // 3 recent episodes in productivity for consolidation
    for (let i = 1; i <= 3; i++) {
      await repo.createMemory({
        userId: userA,
        content: `Completed deep focus block #${i} between 08:00 and 10:30`,
        summary: `Morning deep work #${i}`,
        memoryType: "episodic_event",
        domain: "productivity",
        source: "behavioral_telemetry",
      });
    }

    // Private local-only memory must NEVER enter CoreMemoryBlockModel
    await repo.createMemory({
      userId: userA,
      content: "Private local salary negotiation note",
      summary: "Private salary note",
      memoryType: "semantic_fact",
      domain: "identity",
      source: "explicit_user_statement",
      privacyTier: "private_local_only",
    });

    const engine = new MemoryConsolidationEngine(
      repo,
      IncidentService.getInstance(),
      new DeterministicMockEmbeddingProvider(384),
      DEFAULT_MEMORY_POLICY,
      {
        async synthesizePatterns(_uid, domain, episodes) {
          if (domain === "productivity" && episodes.length >= 3) {
            return [
              {
                content: "User consistently achieves deep focus between 08:00 and 10:30.",
                summary: "Consistent morning deep work block",
                topicTags: ["deep_work", "morning"],
                supportingIds: episodes.map((e) => e.id),
              },
            ];
          }
          return [];
        },
      }
    );

    const runAtMs = Date.now();
    const report = await engine.runConsolidation(userA, runAtMs);
    assert.strictEqual(report.decayedToStaleCount, 1);
    assert.strictEqual(report.consolidatedPatternsCount, 1);
    assert.ok(report.curatedBlocksCount >= 1);

    const blocks = await CoreMemoryBlockModel.find({
      userId: new mongoose.Types.ObjectId(userA),
    }).lean();
    assert.ok(blocks.length >= 1);
    assert.ok(
      !JSON.stringify(blocks).includes("salary negotiation"),
      "private_local_only must never be curated into CoreMemoryBlockModel"
    );
  });

  it("5. MemoryGraphProjectionService, MemoryTimelineProjectionService, and rebuildMemoryProjections are accurate and idempotent", async () => {
    const resolver = MemoryEntityResolverService.getInstance();
    const uEnt = await resolver.resolveOrCreateEntity({ userId: userA, name: "Daksh", kind: "person" });
    const pEnt = await resolver.resolveOrCreateEntity({ userId: userA, name: "LifeOS", kind: "project" });
    const sEnt = await resolver.resolveOrCreateEntity({ userId: userA, name: "Rust", kind: "skill" });
    assert.ok(
      uEnt.status !== "AMBIGUOUS_PENDING_REVIEW" &&
        pEnt.status !== "AMBIGUOUS_PENDING_REVIEW" &&
        sEnt.status !== "AMBIGUOUS_PENDING_REVIEW"
    );

    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: uEnt.entity.entityId,
      toEntityId: pEnt.entity.entityId,
      relationType: "builds",
    });
    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: pEnt.entity.entityId,
      toEntityId: sEnt.entity.entityId,
      relationType: "uses_skill",
    });

    const graphSvc = MemoryGraphProjectionService.getInstance();
    const hop1 = await graphSvc.getEgoGraph(userA, {
      focalEntityId: uEnt.entity.entityId,
      hops: 1,
    });
    assert.strictEqual(hop1.nodes.length, 2);
    assert.strictEqual(hop1.edges.length, 1);

    const hop2 = await graphSvc.getEgoGraph(userA, {
      focalEntityId: uEnt.entity.entityId,
      hops: 2,
    });
    assert.strictEqual(hop2.nodes.length, 3);
    assert.strictEqual(hop2.edges.length, 2);

    await LifeEraModel.create({
      userId: userA,
      eraId: "era_ws4_1",
      title: "Architecture Era",
      subtitle: "System hardening",
      direction: "up",
      dominantState: "Flow",
      fromDate: "2026-11-01",
      toDate: null,
      theme: "Memory Graph",
      story: "Building personal memory",
    });

    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    await repo.createMemory({
      userId: userA,
      content: "Chose bitemporal ledger for auditability",
      summary: "Chose bitemporal ledger",
      memoryType: "episodic_event",
      epistemicKind: "decision",
      domain: "productivity",
      source: "explicit_user_statement",
    });

    const timelineSvc = MemoryTimelineProjectionService.getInstance();
    const timeline = await timelineSvc.getUnifiedTimeline(userA, { limit: 20 });
    assert.ok(timeline.some((t) => t.kind === "life_era"));
    assert.ok(timeline.some((t) => t.kind === "relationship_transition"));
    assert.ok(timeline.some((t) => t.kind === "memory"));

    // Idempotent rebuild
    const r1 = await timelineSvc.rebuildMemoryProjections(userA);
    const r2 = await timelineSvc.rebuildMemoryProjections(userA);
    assert.deepStrictEqual(r1, r2);
  });

  it("6. Shared-origin relationships link Me <-> Person <-> Place without duplicate edges and format human timeline titles", async () => {
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const { MemoryEdgeModel } = await import("../../../../apps/web/server/db/models/MemoryEdgeModel");
    const { MemoryEntityModel } = await import("../../../../apps/web/server/db/models/MemoryEntityModel");

    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384)),
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        extract: async () => [
          {
            userId: userA,
            content: "Ankur is the user's co-founder and they grew up together in Patna.",
            summary: "Ankur co-founder & grew up in Patna",
            domain: "identity",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            source: "explicit_user_statement",
            confidence: 0.95,
            importance: 0.9,
            entities: [
              { name: "Ankur", kind: "person", relationLabel: "co-founder" },
              { name: "Patna", kind: "place", relationLabel: "hometown" },
            ],
            relationships: [
              { from: "Me", to: "Ankur", label: "co-founder", relationType: "relationship" },
              { from: "Me", to: "Patna", label: "grew up in", relationType: "relationship" },
              { from: "Ankur", to: "Patna", label: "grew up in", relationType: "related_role" },
            ],
          },
        ],
      }
    );

    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_rel",
      userMessage: "Ankur is my co-founder and we grew up together in Patna",
    });

    // Re-running identical turn must deduplicate edges cleanly
    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_rel_2",
      userMessage: "Ankur is my co-founder and we grew up together in Patna",
    });

    const entities = await MemoryEntityModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      redirectToEntityId: null,
    }).lean();
    const byName = new Map(entities.map((e: any) => [e.displayName, e.entityId]));
    assert.ok(byName.has("Me"), "Expected Me entity");
    assert.ok(byName.has("Ankur"), "Expected Ankur entity");
    assert.ok(byName.has("Patna"), "Expected Patna entity");

    const edges = await MemoryEdgeModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      lifecycleStatus: "active",
      validTo: null,
    }).lean();

    const hasPair = (a: string, b: string) =>
      edges.some(
        (e: any) =>
          (e.fromEntityId === a && e.toEntityId === b) ||
          (e.fromEntityId === b && e.toEntityId === a)
      );

    assert.ok(hasPair(byName.get("Me")!, byName.get("Ankur")!), "Me must connect to Ankur");
    assert.ok(hasPair(byName.get("Me")!, byName.get("Patna")!), "Me must connect to Patna");
    assert.ok(hasPair(byName.get("Ankur")!, byName.get("Patna")!), "Ankur must connect to Patna");
    assert.strictEqual(edges.length, 3, "Identical active edges must be deduplicated");

    const timeline = await MemoryTimelineProjectionService.getInstance().getUnifiedTimeline(userA, { limit: 20 });
    const transitions = timeline.filter((t) => t.kind === "relationship_transition");
    assert.ok(transitions.some((t) => t.title.includes("You & Ankur")));
    assert.ok(transitions.some((t) => t.title.includes("You & Patna")));
    assert.ok(!transitions.some((t) => t.title === "related_role" || t.title === "relationship"));
  });

  it("7. Multi-angle project extraction creates project entity, links Me & Ankur roles, and normalizes underscores", async () => {
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const { MemoryEntityModel } = await import("../../../../apps/web/server/db/models/MemoryEntityModel");
    const { MemoryEdgeModel } = await import("../../../../apps/web/server/db/models/MemoryEdgeModel");

    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384)),
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        extract: async () => [
          {
            userId: userA,
            content: "User is leading technical development of LifeOS while Ankur manages marketing.",
            summary: "LifeOS project roles",
            domain: "productivity",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            source: "explicit_user_statement",
            confidence: 0.95,
            importance: 0.9,
            entities: [
              { name: "LifeOS", kind: "project" },
              { name: "Ankur", kind: "person" },
            ],
            relationships: [
              { from: "Me", to: "LifeOS", label: "technical_development" },
              { from: "Ankur", to: "LifeOS", label: "marketing" },
            ],
          },
        ],
      }
    );

    const res = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_proj",
      userMessage:
        "the current project that i am working on is LifeOS where i am handling technical development and ankur is managing marketing",
    });
    assert.equal(res.storedCount, 1);

    const lifeos = await MemoryEntityModel.findOne({
      userId: new mongoose.Types.ObjectId(userA),
      normalizedName: "lifeos",
      kind: "project",
    }).lean();
    assert.ok(lifeos, "Expected LifeOS entity with kind='project'");

    const edges = await MemoryEdgeModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      toEntityId: (lifeos as any).entityId,
      lifecycleStatus: "active",
    }).lean();
    const labels = edges.map((e: any) => e.label);
    assert.ok(labels.includes("technical development"));
    assert.ok(labels.includes("marketing"));
  });

  it("8. Third-party friend links and 6+ multi-entity place extractions link existing entities without duplicate topic nodes", async () => {
    const { MemoryFormationPipeline, parseExtractionJson } = await import(
      "../memory/MemoryFormationPipeline"
    );
    const { MemoryEntityModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEntityModel"
    );
    const { MemoryEdgeModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEdgeModel"
    );

    const parsedBatch = parseExtractionJson(
      JSON.stringify({
        candidates: [
          {
            content: "Chilu, Yash, and Arpit were born in Patna, and Sara lives in Doha.",
            summary: "Friends birthplaces and residences",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            domain: "identity",
            source: "explicit_user_statement",
            confidence: 0.95,
            importance: 0.85,
            entities: [
              { name: "Me", kind: "person" },
              { name: "Chilu", kind: "person" },
              { name: "Yash", kind: "person" },
              { name: "Arpit", kind: "person" },
              { name: "Patna", kind: "place" },
              { name: "Sara", kind: "person" },
              { name: "Doha", kind: "place" },
            ],
            relationships: [
              { from: "Chilu", to: "Patna", label: "born in" },
              { from: "Yash", to: "Patna", label: "born in" },
              { from: "Arpit", to: "Patna", label: "born in" },
              { from: "Sara", to: "Doha", label: "lives in" },
            ],
          },
        ],
      })
    );
    assert.ok(parsedBatch, "parseExtractionJson must accept 7 entities in a single candidate");
    assert.strictEqual(parsedBatch.candidates[0].entities?.length, 7);

    const resolver = MemoryEntityResolverService.getInstance();
    for (const [name, kind] of [
      ["Ankur", "person"],
      ["Patna", "place"],
      ["Sara", "person"],
      ["Yash", "person"],
      ["Chilu", "person"],
      ["Arpit", "person"],
    ] as const) {
      await resolver.resolveOrCreateEntity({ userId: userA, name, kind });
    }

    let turnMode: "friends" | "places" = "friends";
    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384)),
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        extract: async () => {
          if (turnMode === "friends") {
            return [
              {
                userId: userA,
                content: "Arpit and Yash are also friends with Ankur.",
                summary: "Arpit and Yash are friends with Ankur",
                domain: "identity",
                memoryType: "semantic_fact",
                epistemicKind: "fact",
                source: "explicit_user_statement",
                confidence: 0.95,
                importance: 0.85,
                // Intentionally omit "Ankur" from entities to verify cross-kind canonical lookup
                entities: [
                  { name: "Arpit", kind: "person" },
                  { name: "Yash", kind: "person" },
                ],
                relationships: [
                  { from: "Arpit", to: "Ankur", label: "friend", relationType: "relationship" },
                  { from: "Yash", to: "Ankur", label: "friend", relationType: "relationship" },
                ],
              },
            ];
          }
          return [
            {
              userId: userA,
              content: "Chilu, Yash, and Arpit were born in Patna, and Sara lives in Doha.",
              summary: "Friends birthplaces and residences",
              domain: "identity",
              memoryType: "semantic_fact",
              epistemicKind: "fact",
              source: "explicit_user_statement",
              confidence: 0.95,
              importance: 0.85,
              entities: [
                { name: "Chilu", kind: "person" },
                { name: "Yash", kind: "person" },
                { name: "Arpit", kind: "person" },
                { name: "Patna", kind: "place" },
                { name: "Sara", kind: "person" },
                { name: "Doha", kind: "place" },
              ],
              relationships: [
                { from: "Chilu", to: "Patna", label: "born in", relationType: "relationship" },
                { from: "Yash", to: "Patna", label: "born in", relationType: "relationship" },
                { from: "Arpit", to: "Patna", label: "born in", relationType: "relationship" },
                { from: "Sara", to: "Doha", label: "lives in", relationType: "relationship" },
              ],
            },
          ];
        },
      }
    );

    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_friends_ankur",
      userMessage: "arpit and yash are friends with ankur as well",
    });

    turnMode = "places";
    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_places_doha",
      userMessage: "even chilu , yash , arpit got born in patna only but sara lives in doha",
    });

    const entities = await MemoryEntityModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      redirectToEntityId: null,
    }).lean();

    const ankurMatches = entities.filter((e: any) => e.normalizedName === "ankur");
    assert.strictEqual(ankurMatches.length, 1, "Must not create duplicate topic node for Ankur");
    assert.strictEqual(ankurMatches[0].kind, "person");

    const patnaMatches = entities.filter((e: any) => e.normalizedName === "patna");
    assert.strictEqual(patnaMatches.length, 1, "Must not create duplicate node for Patna");
    assert.strictEqual(patnaMatches[0].kind, "place");

    const doha = entities.find((e: any) => e.normalizedName === "doha");
    assert.ok(doha, "Expected Doha entity");
    assert.strictEqual(doha.kind, "place");

    const byName = new Map(entities.map((e: any) => [e.normalizedName, e.entityId]));
    const edges = await MemoryEdgeModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      lifecycleStatus: "active",
      validTo: null,
    }).lean();

    const hasPair = (a: string, b: string) =>
      edges.some(
        (e: any) =>
          (e.fromEntityId === a && e.toEntityId === b) ||
          (e.fromEntityId === b && e.toEntityId === a)
      );

    assert.ok(hasPair(byName.get("arpit")!, byName.get("ankur")!), "Arpit must connect to Ankur");
    assert.ok(hasPair(byName.get("yash")!, byName.get("ankur")!), "Yash must connect to Ankur");
    assert.ok(hasPair(byName.get("chilu")!, byName.get("patna")!), "Chilu must connect to Patna");
    assert.ok(hasPair(byName.get("yash")!, byName.get("patna")!), "Yash must connect to Patna");
    assert.ok(hasPair(byName.get("arpit")!, byName.get("patna")!), "Arpit must connect to Patna");
    assert.ok(hasPair(byName.get("sara")!, byName.get("doha")!), "Sara must connect to Doha");
  });

  it("9. Generic alias dedup, semantic entityMerges, and graphLinks consolidate placeholders without creating duplicate nodes", async () => {
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const { MemoryEntityModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEntityModel"
    );
    const { MemoryEdgeModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEdgeModel"
    );

    const resolver = MemoryEntityResolverService.getInstance();
    const genericUni = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "University",
      kind: "org",
    });
    const classesEnt = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "University classes",
      kind: "topic",
    });
    assert.ok(
      genericUni.status !== "AMBIGUOUS_PENDING_REVIEW" &&
        classesEnt.status !== "AMBIGUOUS_PENDING_REVIEW"
    );

    // Parenthetical abbreviation + cross-kind lookup must resolve to one canonical entity
    const lpu1 = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Lovely Professional University (LPU)",
      kind: "org",
      aliases: ["LPU"],
    });
    const lpu2 = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Lovely Professional University",
      kind: "place",
    });
    const lpu3 = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "LPU",
      kind: "org",
    });
    assert.ok(
      lpu1.status !== "AMBIGUOUS_PENDING_REVIEW" &&
        lpu2.status !== "AMBIGUOUS_PENDING_REVIEW" &&
        lpu3.status !== "AMBIGUOUS_PENDING_REVIEW"
    );
    assert.strictEqual(lpu1.entity.entityId, lpu2.entity.entityId);
    assert.strictEqual(lpu1.entity.entityId, lpu3.entity.entityId);
    assert.strictEqual(lpu1.entity.displayName, "Lovely Professional University");
    assert.ok(lpu1.entity.aliases.includes("lpu"));

    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384)),
      new DeterministicMockEmbeddingProvider(384)
    );

    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws4_consolidate",
      userMessage:
        "Connect all the university classes memories with my university Lovely Professional University.",
      replayEnvelopes: [
        {
          eventId: "env_ws4_consolidate_1",
          operation: "extract",
          provider: "groq",
          modelId: "replay",
          promptVersion: "v3",
          temperature: 0,
          schemaVersion: 2,
          inputHash: "h_ws4_consolidate",
          invokedAt: Date.now(),
          status: "COMPLETED",
          rawStructuredOutput: {
            candidates: [],
            entityMerges: [
              { sourceName: "University", targetName: "Lovely Professional University" },
            ],
            graphLinks: [{ from: "University classes", to: "LPU", label: "at" }],
          },
        },
      ],
    });

    const redirectedUni = await MemoryEntityModel.findOne({
      userId: new mongoose.Types.ObjectId(userA),
      entityId: genericUni.entity.entityId,
    }).lean();
    assert.strictEqual(
      (redirectedUni as any)?.redirectToEntityId,
      lpu1.entity.entityId,
      "Generic University node must redirect to Lovely Professional University"
    );

    const activeLpuNodes = await MemoryEntityModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      redirectToEntityId: null,
      normalizedName: "lovely professional university",
    }).lean();
    assert.strictEqual(activeLpuNodes.length, 1, "Must keep exactly 1 active LPU node");

    const linkEdge = await MemoryEdgeModel.findOne({
      userId: new mongoose.Types.ObjectId(userA),
      fromEntityId: classesEnt.entity.entityId,
      toEntityId: lpu1.entity.entityId,
      lifecycleStatus: "active",
    }).lean();
    assert.ok(linkEdge, "Expected active edge linking University classes to LPU");
    assert.strictEqual((linkEdge as any).label, "at");
  });
});
