import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { Conversation } from "../../../../apps/web/server/db/models/Conversation";
import { ConversationMessage } from "../../../../apps/web/server/db/models/ConversationMessage";
import { PersonalMemory } from "../../../../apps/web/server/db/models/PersonalMemory";
import { MemorySourceRecord } from "../../../../apps/web/server/db/models/MemorySourceRecord";
import { MemoryEntityModel } from "../../../../apps/web/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "../../../../apps/web/server/db/models/MemoryEdgeModel";
import { MemorySuppressionTombstone } from "../../../../apps/web/server/db/models/MemorySuppressionTombstone";
import { MemoryRetrievalSnapshotModel } from "../../../../apps/web/server/db/models/MemoryRetrievalSnapshotModel";
import { CoreMemoryBlockModel } from "../../../../apps/web/server/db/models/CoreMemoryBlockModel";
import { RelationshipModel } from "../../../../apps/web/server/db/models/RelationshipModel";
import { MemoryRepository } from "../memory/MemoryRepository";
import { MemoryOwnershipService } from "../memory/MemoryOwnershipService";
import { MemoryFormationPipeline } from "../memory/MemoryFormationPipeline";
import { MemoryEntityResolverService } from "../memory/MemoryEntityResolverService";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";
import { runPersonalMemoryV2Migration } from "../../../../scripts/migrate-personal-memory-v2";

describe("WS5 Gate 5: Data Ownership, Export, Cascading Hard Delete, V2 Migration & Legacy Retirement", () => {
  let userA: string;
  let userB: string;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws5-memory-gate5" });
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Conversation.deleteMany({}),
      ConversationMessage.deleteMany({}),
      PersonalMemory.deleteMany({}),
      MemorySourceRecord.deleteMany({}),
      MemoryEntityModel.deleteMany({}),
      MemoryEdgeModel.deleteMany({}),
      MemorySuppressionTombstone.deleteMany({}),
      MemoryRetrievalSnapshotModel.deleteMany({}),
      CoreMemoryBlockModel.deleteMany({}),
      RelationshipModel.deleteMany({}),
    ]);
    MemoryRepository.getInstance().clearInMemoryStore();
    MemoryFormationPipeline.getInstance().clearPinnedSnapshots();

    const [uA, uB] = await Promise.all([
      User.create({ name: "WS5 User A", email: "ws5_a@test.local" }),
      User.create({ name: "WS5 User B", email: "ws5_b@test.local" }),
    ]);
    userA = String(uA._id);
    userB = String(uB._id);
  });

  it("1. Dry-run & live idempotent V1 -> V2 migration upgrades V1 memories, RelationshipModel, and cleans vectors", async () => {
    const fakeVec = new Array(384).fill(0.05);
    await PersonalMemory.collection.insertOne({
      userId: new mongoose.Types.ObjectId(userA),
      memoryType: "semantic_fact",
      domain: "productivity",
      content: "Legacy V1 work preference",
      summary: "V1 work pref",
      source: "explicit_user_statement",
      confidence: 0.9,
      importance: 0.8,
      evidenceCount: 1,
      firstObservedAt: new Date("2026-01-01T00:00:00Z"),
      lastReinforcedAt: new Date("2026-01-01T00:00:00Z"),
      isArchived: false,
      embedding: fakeVec,
      embedding384: fakeVec,
      embeddingModel: "deterministic-mock-v1",
      embeddingVersion: 1,
      lifecycleStatus: "verified",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    });

    await RelationshipModel.create({
      userId: userA,
      entityId: "rel_samira_1",
      name: "Samira Patel",
      role: "Design Lead",
      notes: "Collaborates on UX",
    });

    // Dry run must NOT mutate MongoDB
    const dry = await runPersonalMemoryV2Migration({ dryRun: true, userId: userA });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual(dry.upgradedMemories, 1);
    assert.strictEqual(dry.relationshipsMigrated, 1);
    assert.strictEqual(await MemorySourceRecord.countDocuments({}), 0);

    // Live run upgrades everything
    const live = await runPersonalMemoryV2Migration({ dryRun: false, userId: userA });
    assert.strictEqual(live.upgradedMemories, 1);
    assert.strictEqual(live.sourceStubsCreated, 1);
    assert.strictEqual(live.vectorsCleaned, 1);
    assert.strictEqual(live.mockEmbeddingsFlagged, 1);
    assert.strictEqual(live.relationshipsMigrated, 1);

    const upgraded = await PersonalMemory.findOne({ userId: new mongoose.Types.ObjectId(userA) }).lean();
    assert.strictEqual(upgraded?.schemaVersion, 2);
    assert.ok(upgraded?.memoryId);
    assert.ok(upgraded?.sourceRecordId);
    assert.strictEqual(upgraded?.embedding?.length, 0);
    assert.strictEqual(upgraded?.embeddingStatus, "PENDING_EMBEDDING");

    // Second live run must be idempotent (0 additional upgrades)
    const second = await runPersonalMemoryV2Migration({ dryRun: false, userId: userA });
    assert.strictEqual(second.upgradedMemories, 0);
    assert.strictEqual(second.relationshipsMigrated, 0);
  });

  it("2. buildUserMemoryExport exports JSON, JSONL, and Markdown without vectors and isolates tenants", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    await repo.createMemory({
      userId: userA,
      content: "User A prefers green tea over coffee",
      summary: "Prefers green tea",
      memoryType: "semantic_fact",
      domain: "wellness",
      source: "explicit_user_statement",
    });
    await repo.createMemory({
      userId: userB,
      content: "User B secret memory",
      summary: "User B secret",
      memoryType: "semantic_fact",
      domain: "identity",
      source: "explicit_user_statement",
    });

    const ownership = MemoryOwnershipService.getInstance();
    const jsonExp = await ownership.buildUserMemoryExport(userA, "json");
    assert.ok(jsonExp.body.includes("Prefers green tea"));
    assert.ok(!jsonExp.body.includes("User B secret"));
    assert.ok(!jsonExp.body.includes("embedding384"));

    const jsonlExp = await ownership.buildUserMemoryExport(userA, "jsonl");
    assert.ok(jsonlExp.body.includes(`"_collection":"personal_memory"`));

    const mdExp = await ownership.buildUserMemoryExport(userA, "markdown");
    assert.ok(mdExp.body.includes("# Your Personal Memory Archive"));
    assert.ok(mdExp.body.includes("Prefers green tea"));
  });

  it("3. hardDeleteMemory cascades to edges, snapshots, blocks, writes tombstone, and preserves shared sources", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const sharedSrcId = "msrc_shared_1";
    await MemorySourceRecord.create({
      sourceRecordId: sharedSrcId,
      userId: new mongoose.Types.ObjectId(userA),
      sourceKind: "conversation_turn",
      sourceRefId: "turn_shared_1",
      excerpt: "I love hiking and I drink matcha",
      contentHash: "hash_shared_src",
    });

    const m1 = await repo.createMemory({
      userId: userA,
      content: "User loves hiking",
      summary: "Loves hiking",
      memoryType: "semantic_fact",
      domain: "wellness",
      source: "explicit_user_statement",
      sourceRecordId: sharedSrcId,
    });
    const m2 = await repo.createMemory({
      userId: userA,
      content: "User drinks matcha",
      summary: "Drinks matcha",
      memoryType: "semantic_fact",
      domain: "wellness",
      source: "explicit_user_statement",
      sourceRecordId: sharedSrcId,
    });

    const resolver = MemoryEntityResolverService.getInstance();
    const e1 = await resolver.resolveOrCreateEntity({ userId: userA, name: "Self", kind: "person" });
    const e2 = await resolver.resolveOrCreateEntity({ userId: userA, name: "Hiking", kind: "topic" });
    assert.ok(e1.status !== "AMBIGUOUS_PENDING_REVIEW" && e2.status !== "AMBIGUOUS_PENDING_REVIEW");
    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: e1.entity.entityId,
      toEntityId: e2.entity.entityId,
      relationType: "enjoys",
      sourceMemoryId: m1.id,
    });

    await MemoryFormationPipeline.getInstance().pinRetrievalSnapshotPersistent(
      "exec_ws5_del",
      userA,
      "hiking",
      [{ memory: m1, finalScore: 0.9 }]
    );

    const ownership = MemoryOwnershipService.getInstance();
    const res1 = await ownership.hardDeleteMemory(userA, m1.id);
    assert.strictEqual(res1.deleted, true);
    assert.strictEqual(res1.tombstoneWritten, true);
    assert.strictEqual(res1.orphanSourceRedacted, false, "Shared source cited by m2 must remain intact");
    assert.strictEqual(res1.removedEdges, 1);

    // Deleting m2 drops ref count to 0 -> shared source is now redacted
    const res2 = await ownership.hardDeleteMemory(userA, m2.id);
    assert.strictEqual(res2.orphanSourceRedacted, true);

    const srcAfter = await MemorySourceRecord.findOne({ sourceRecordId: sharedSrcId }).lean();
    assert.strictEqual(srcAfter?.isRedacted, true);

    const searchAfter = await repo.search({ userId: userA, queryText: "hiking matcha", limit: 10 });
    assert.strictEqual(searchAfter.length, 0);
  });

  it("4. deleteSourceEvidence redacts source, cascades sole-source memories, and detaches multi-source memories", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const srcId = "msrc_del_test";
    await MemorySourceRecord.create({
      sourceRecordId: srcId,
      userId: new mongoose.Types.ObjectId(userA),
      sourceKind: "conversation_turn",
      sourceRefId: "turn_src_del",
      excerpt: "Sole fact and reinforced fact",
      contentHash: "hash_del_test",
    });

    const soleMem = await repo.createMemory({
      userId: userA,
      content: "Sole-source fact",
      summary: "Sole fact",
      memoryType: "semantic_fact",
      domain: "general",
      source: "explicit_user_statement",
      sourceRecordId: srcId,
    });
    const reinforcedMem = await repo.createMemory({
      userId: userA,
      content: "Multi-source reinforced fact",
      summary: "Reinforced fact",
      memoryType: "semantic_fact",
      domain: "general",
      source: "explicit_user_statement",
      sourceRecordId: srcId,
    });
    await PersonalMemory.updateOne({ memoryId: reinforcedMem.id }, { $set: { evidenceCount: 2 } });

    const res = await MemoryOwnershipService.getInstance().deleteSourceEvidence(userA, srcId);
    assert.strictEqual(res.redacted, true);
    assert.strictEqual(res.deletedMemories, 1);
    assert.strictEqual(res.detachedMemories, 1);

    assert.strictEqual(await repo.getById(soleMem.id, userA), null);
    const detached = await repo.getById(reinforcedMem.id, userA);
    assert.strictEqual(detached?.sourceStatus, "user_deleted_source");
    assert.strictEqual(detached?.sourceRecordId, undefined);
  });

  it("5. purgeAllUserMemory deletes all user memory collections, preserves User B, and respects includeConversations", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    await repo.createMemory({
      userId: userA,
      content: "User A memory to purge",
      summary: "Purge me",
      memoryType: "semantic_fact",
      domain: "general",
      source: "explicit_user_statement",
    });
    await repo.createMemory({
      userId: userB,
      content: "User B memory must survive",
      summary: "Keep User B",
      memoryType: "semantic_fact",
      domain: "general",
      source: "explicit_user_statement",
    });
    await Conversation.create({ conversationId: "conv_ws5_a", userId: userA, title: "Chat A" });
    await ConversationMessage.create({
      conversationId: "conv_ws5_a",
      userId: userA,
      role: "user",
      content: "Hello",
    });

    const ownership = MemoryOwnershipService.getInstance();
    const purge1 = await ownership.purgeAllUserMemory(userA, { includeConversations: false });
    assert.strictEqual(purge1.purged, true);
    assert.strictEqual(purge1.conversationsIncluded, false);
    assert.strictEqual(await PersonalMemory.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }), 0);
    assert.strictEqual(await PersonalMemory.countDocuments({ userId: new mongoose.Types.ObjectId(userB) }), 1);
    assert.strictEqual(await ConversationMessage.countDocuments({ userId: userA }), 1);

    const purge2 = await ownership.purgeAllUserMemory(userA, { includeConversations: true });
    assert.strictEqual(purge2.conversationsIncluded, true);
    assert.strictEqual(await ConversationMessage.countDocuments({ userId: userA }), 0);
  });

  it("6. hardDeleteMemory deletes exclusive MemoryEdgeModel edges and prunes orphaned entities while keeping Me and shared entities", async () => {
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const { MemoryEntityModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEntityModel"
    );
    const { MemoryEdgeModel } = await import(
      "../../../../apps/web/server/db/models/MemoryEdgeModel"
    );

    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384)),
      new DeterministicMockEmbeddingProvider(384)
    );

    // Turn 1: shared entity (Ankur) + exclusive entity (TempErrand)
    const r1 = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws5_prune_1",
      userMessage: "Ankur and I tested TempErrand once.",
      replayEnvelopes: [
        {
          eventId: "env_ws5_prune_1",
          operation: "extract",
          provider: "groq",
          modelId: "replay",
          promptVersion: "v3",
          temperature: 0,
          schemaVersion: 2,
          inputHash: "h_prune_1",
          invokedAt: Date.now(),
          status: "COMPLETED",
          rawStructuredOutput: {
            candidates: [
              {
                content: "Ankur and user tested TempErrand once.",
                summary: "Tested TempErrand with Ankur",
                memoryType: "semantic_fact",
                epistemicKind: "fact",
                domain: "productivity",
                source: "explicit_user_statement",
                confidence: 0.95,
                importance: 0.7,
                entities: [
                  { name: "Ankur", kind: "person" },
                  { name: "TempErrand", kind: "project" },
                ],
                relationships: [
                  { from: "Me", to: "TempErrand", label: "tested" },
                  { from: "Ankur", to: "TempErrand", label: "tested" },
                ],
              },
            ],
          },
        },
      ],
    });
    const mem1Id = r1.auditTrail.find((a) => a.storedId)?.storedId;
    assert.ok(mem1Id, "Expected stored memory id for Turn 1");

    // Turn 2: second memory still referencing Ankur
    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws5_prune_2",
      userMessage: "Ankur is my co-founder.",
      replayEnvelopes: [
        {
          eventId: "env_ws5_prune_2",
          operation: "extract",
          provider: "groq",
          modelId: "replay",
          promptVersion: "v3",
          temperature: 0,
          schemaVersion: 2,
          inputHash: "h_prune_2",
          invokedAt: Date.now(),
          status: "COMPLETED",
          rawStructuredOutput: {
            candidates: [
              {
                content: "Ankur is the user's co-founder.",
                summary: "Ankur is co-founder",
                memoryType: "semantic_fact",
                epistemicKind: "fact",
                domain: "identity",
                source: "explicit_user_statement",
                confidence: 0.95,
                importance: 0.9,
                entities: [{ name: "Ankur", kind: "person" }],
                relationships: [{ from: "Me", to: "Ankur", label: "co-founder" }],
              },
            ],
          },
        },
      ],
    });

    const delRes = await MemoryOwnershipService.getInstance().hardDeleteMemory(
      userA,
      mem1Id!,
      { deleteOrphanSource: true }
    );
    assert.strictEqual(delRes.deleted, true);
    assert.ok(delRes.removedEdges >= 2, "Exclusive TempErrand edges must be deleted");

    const tenantObjId = new mongoose.Types.ObjectId(userA);
    const tempEntity = await MemoryEntityModel.findOne({
      userId: tenantObjId,
      normalizedName: "temperrand",
    }).lean();
    assert.strictEqual(tempEntity, null, "Orphaned TempErrand entity must be pruned");

    const meEntity = await MemoryEntityModel.findOne({
      userId: tenantObjId,
      normalizedName: "me",
    }).lean();
    const ankurEntity = await MemoryEntityModel.findOne({
      userId: tenantObjId,
      normalizedName: "ankur",
    }).lean();
    assert.ok(meEntity, "Me entity must survive");
    assert.ok(ankurEntity, "Shared Ankur entity must survive");

    const survivingEdge = await MemoryEdgeModel.findOne({
      userId: tenantObjId,
      fromEntityId: (meEntity as any).entityId,
      toEntityId: (ankurEntity as any).entityId,
      lifecycleStatus: "active",
    }).lean();
    assert.ok(survivingEdge, "Me <-> Ankur edge from Turn 2 must survive");
  });
});
