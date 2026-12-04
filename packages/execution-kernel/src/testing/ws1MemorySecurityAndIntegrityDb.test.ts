import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { PersonalMemory } from "../../../../apps/web/server/db/models/PersonalMemory";
import { ConversationShortTermMemory } from "../../../../apps/web/server/db/models/ConversationShortTermMemory";
import { LifeEraModel } from "../../../../apps/web/server/db/models/LifeEraModel";
import { BehavioralProfile } from "../../../../apps/web/server/db/models/BehavioralProfile";
import { MemoryRepository } from "../memory/MemoryRepository";
import { MemoryFormationPipeline } from "../memory/MemoryFormationPipeline";
import { ContradictionResolver } from "../memory/ContradictionResolver";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";
import { LearningService } from "../services/LearningService";
import { EraRepository } from "../repositories/EraRepository";
import { GoalIntelligenceEngine } from "../worldv2/GoalIntelligenceEngine";

describe("WS1 Gate 1: Memory Security, Tenant Isolation, Schema Integrity & Bug Fixes (MongoMemoryReplSet)", () => {
  const userA = new mongoose.Types.ObjectId().toString();
  const userB = new mongoose.Types.ObjectId().toString();

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws1-memory-gate1" });
    await Promise.all([
      PersonalMemory.syncIndexes(),
      ConversationShortTermMemory.syncIndexes(),
      LifeEraModel.syncIndexes(),
      BehavioralProfile.syncIndexes(),
    ]);
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      PersonalMemory.deleteMany({}),
      ConversationShortTermMemory.deleteMany({}),
      LifeEraModel.deleteMany({}),
      BehavioralProfile.deleteMany({}),
    ]);
  });

  it("1. PersonalMemory.provenance persists turnId, requestId, and observedAt in MongoDB", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const observedAt = Date.now() - 5000;
    const saved = await repo.createMemory({
      userId: userA,
      content: "User prefers morning deep work sessions before 11am",
      summary: "Morning deep work preference",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
      provenance: {
        conversationId: "conv_ws1_1",
        turnId: "turn_ws1_1",
        requestId: "req_ws1_1",
        observedAt,
        sourceContext: "chat",
      },
    });

    const rawDoc = (await PersonalMemory.findOne({ memoryId: saved.id }).lean()) as any;
    assert.ok(rawDoc, "Expected PersonalMemory document in MongoDB");
    assert.strictEqual(rawDoc.provenance?.conversationId, "conv_ws1_1");
    assert.strictEqual(rawDoc.provenance?.turnId, "turn_ws1_1");
    assert.strictEqual(rawDoc.provenance?.requestId, "req_ws1_1");
    assert.strictEqual(rawDoc.provenance?.observedAt, observedAt);

    // Also verify 384-dim vectors are NOT duplicated into legacy 1536-dim `embedding`
    assert.strictEqual(rawDoc.embedding384?.length, 384);
    assert.strictEqual(rawDoc.embedding?.length ?? 0, 0);
  });

  it("2. ConversationShortTermMemory.pendingOperation persists V2.3.1 HITL & capability fields", async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    await ConversationShortTermMemory.create({
      conversationId: "conv_stm_ws1",
      userId: userA,
      pendingOperation: {
        operationId: "op_1",
        turnId: "turn_1",
        actionType: "external_capability_action",
        domain: "productivity",
        partialPayload: { title: "Send summary" },
        missingRequirement: { kind: "CONFIRMATION_REQUIRED" },
        clarificationQuestion: "Confirm sending?",
        state: "CLAIMED",
        createdAt: new Date(),
        expiresAt,
        userId: userA,
        executionId: "exec_ws1",
        capabilityURN: "urn:lifeos:gmail:send",
        providerHint: "google",
        approvalSignature: "sig_hmac_abc",
        keyVersion: "v1",
        dispatchGeneration: 1,
        claimFencingToken: "fence_xyz",
        claimedAt: new Date(),
        leaseExpiresAt: expiresAt,
      },
    });

    const doc = (await ConversationShortTermMemory.findOne({ conversationId: "conv_stm_ws1" }).lean()) as any;
    assert.strictEqual(doc.pendingOperation?.capabilityURN, "urn:lifeos:gmail:send");
    assert.strictEqual(doc.pendingOperation?.providerHint, "google");
    assert.strictEqual(doc.pendingOperation?.approvalSignature, "sig_hmac_abc");
    assert.strictEqual(doc.pendingOperation?.claimFencingToken, "fence_xyz");
    assert.strictEqual(doc.pendingOperation?.executionId, "exec_ws1");
    assert.strictEqual(doc.pendingOperation?.dispatchGeneration, 1);
  });

  it("3. MemoryRepository cold-DB freshness: external MongoDB updates/archives are never shadowed by inMemoryStore", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const saved = await repo.createMemory({
      userId: userA,
      content: "User drinks black coffee in the morning",
      summary: "Black coffee preference",
      memoryType: "semantic_fact",
      domain: "health",
      source: "explicit_user_statement",
    });

    // Simulate a separate worker process updating & archiving the document directly in MongoDB
    await PersonalMemory.updateOne(
      { memoryId: saved.id },
      { $set: { isArchived: true, lifecycleStatus: "archived", content: "Archived by worker 2" } }
    );

    const fetched = await repo.getById(saved.id, userA);
    assert.ok(fetched, "Expected document to still be readable by ID");
    assert.strictEqual(fetched.isArchived, true, "getById must read fresh DB state, not stale RAM");
    assert.strictEqual(fetched.content, "Archived by worker 2");

    const activeSearch = await repo.search({ userId: userA, queryText: "black coffee", includeArchived: false });
    assert.strictEqual(activeSearch.length, 0, "search() must exclude DB-archived doc even if RAM cache had old copy");
  });

  it("4. MemoryRepository fixes queryMemories pagination hasMore, ln(2) 30d recency decay, and model compatibility", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 3600 * 1000;

    // Seed 3 records
    for (let i = 1; i <= 3; i++) {
      await repo.createMemory({
        userId: userA,
        content: `Deep focus ritual number ${i} for coding`,
        summary: `Focus ritual ${i}`,
        memoryType: "semantic_fact",
        domain: "productivity",
        source: "explicit_user_statement",
      });
    }

    // Pagination: limit 2 -> hasMore must be true!
    const page1 = await repo.queryMemories(userA, { query: "focus ritual", limit: 2, offset: 0 });
    assert.strictEqual(page1.returnedCount, 2);
    assert.strictEqual(page1.hasMore, true, "hasMore must be true when additional matching records exist");

    // 30-day recency decay: must be 0.50 (exp(-ln(2))) rather than 0.3679 (exp(-1))
    const aged = await repo.createMemory({
      userId: userA,
      content: "Thirty day old benchmark memory",
      summary: "30d memory",
      memoryType: "semantic_fact",
      domain: "general",
      source: "explicit_user_statement",
    });
    await PersonalMemory.updateOne(
      { memoryId: aged.id },
      {
        $set: {
          firstObservedAt: new Date(now - thirtyDaysMs),
          validFrom: new Date(now - thirtyDaysMs),
          lastReinforcedAt: new Date(now - thirtyDaysMs),
        },
      }
    );
    const agedRes = await repo.search({
      userId: userA,
      queryText: "Thirty day old benchmark",
      referenceTime: now,
      limit: 5,
    });
    const matchedAged = agedRes.find((r) => r.memory.id === aged.id);
    assert.ok(matchedAged);
    assert.ok(
      Math.abs(matchedAged.recencyScore - 0.5) < 0.01,
      `Expected 30d recencyScore ~0.50, got ${matchedAged.recencyScore}`
    );

    // Mismatched embeddingModel must NOT be dot-producted against current provider
    await PersonalMemory.create({
      userId: new mongoose.Types.ObjectId(userA),
      memoryId: "mem_incompatible_model",
      memoryType: "semantic_fact",
      domain: "general",
      content: "Unrelated incompatible vector entry",
      summary: "Incompatible vector",
      source: "explicit_user_statement",
      confidence: 0.9,
      importance: 0.8,
      evidenceCount: 1,
      firstObservedAt: new Date(now),
      lastReinforcedAt: new Date(now),
      embedding384: new Array(384).fill(0.05),
      embeddingModel: "some-other-incompatible-model-v9",
      embeddingVersion: 9,
      lifecycleStatus: "verified",
    });
    const compatSearch = await repo.search({
      userId: userA,
      queryText: "Unrelated incompatible vector",
      limit: 5,
    });
    const compatItem = compatSearch.find((r) => r.memory.id === "mem_incompatible_model");
    assert.ok(compatItem);
    assert.strictEqual(
      compatItem.vectorScore,
      undefined,
      "Incompatible embeddingModel must fall back to lexical score instead of invalid dot product"
    );
  });

  it("5. MemoryFormationPipeline honors injected ContradictionResolver classifier", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const resolver = new ContradictionResolver();
    resolver.setClassifier((cand, existing) => {
      if (cand.content.includes("pescatarian") && existing.content.includes("vegetarian")) {
        return "CONTRADICTS";
      }
      return "UNRELATED";
    });
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      resolver
    );

    await pipeline.processConversationTurn({
      userId: userA,
      userMessage: "I follow a strict vegetarian diet",
      explicitMemory: {
        content: "User follows a strict vegetarian diet",
        summary: "Vegetarian diet",
        domain: "health",
        memoryType: "semantic_fact",
      },
    });

    const updateRes = await pipeline.processConversationTurn({
      userId: userA,
      userMessage: "I am pescatarian now",
      explicitMemory: {
        content: "User is pescatarian now",
        summary: "Pescatarian diet",
        domain: "health",
        memoryType: "semantic_fact",
      },
    });

    assert.strictEqual(updateRes.supersededCount, 1, "Injected ContradictionResolver classifier must run");
  });

  it("6. LearningService.getLearningForUser isolates tenants and disables unscoped getLearning()", async () => {
    await BehavioralProfile.create({
      userId: userA,
      metrics: { taskCompletionRate: 0.91, procrastinationTendency: 0.12 },
    });
    await BehavioralProfile.create({
      userId: userB,
      metrics: { taskCompletionRate: 0.22, procrastinationTendency: 0.85 },
    });

    const svc = LearningService.getInstance();
    assert.throws(() => svc.getLearning(), /SECURITY_VIOLATION/);

    const dtoA = await svc.getLearningForUser(userA);
    const dtoB = await svc.getLearningForUser(userB);
    assert.strictEqual(dtoA.behavioralProfile.taskCompletionRate, 0.91);
    assert.strictEqual(dtoB.behavioralProfile.taskCompletionRate, 0.22);
  });

  it("7. EraRepository.findActiveEra resolves active LifeEraModel (toDate: null) and GoalIntelligenceEngine skips positive fact penalty", async () => {
    await LifeEraModel.create({
      userId: userA,
      eraId: "era_ws1_active",
      title: "Deep Builder Season",
      subtitle: "Focused Q4 execution",
      direction: "up",
      dominantState: "Flow",
      fromDate: "2026-11-01",
      toDate: null,
      summaryVector: {
        avgCapacity: 0.8,
        avgStrain: 0.3,
        avgSleepRecovery: 0.8,
        avgMood: 0.8,
        avgExecutionVelocity: 0.7,
      },
      theme: "Focused engineering",
      story: "Sustained flow",
    });

    const era = await EraRepository.getInstance().findActiveEra(userA);
    assert.ok(era, "Expected active LifeEra to be resolved");
    assert.strictEqual(era.name, "Deep Builder Season");
    assert.strictEqual(era.status, "active");

    const engine = new GoalIntelligenceEngine();
    const res = engine.evaluateGoals({
      graphSnapshot: {
        readyNodes: [
          {
            id: "goal_rust",
            entityType: "goal",
            title: "Learn Rust",
            status: "ready",
            metadata: {},
          } as any,
        ],
        blockedNodes: [],
        criticalPath: [],
      } as any,
      historicalMemories: [
        {
          id: "mem_pos",
          userId: userA,
          memoryType: "semantic_fact",
          domain: "identity",
          content: "User loves studying Learn Rust every weekend",
          summary: "Enjoys Learn Rust",
          source: "explicit_user_statement",
          confidence: 0.95,
          importance: 0.8,
          evidenceCount: 1,
          firstObservedAt: Date.now(),
          lastReinforcedAt: Date.now(),
          isArchived: false,
          provenance: {},
          relatedEntityIds: [],
          embedding: [],
          embeddingModel: "none",
          embeddingVersion: 1,
          updatedAt: Date.now(),
          lifecycleStatus: "verified",
        },
      ],
    });
    assert.strictEqual(res[0].axes.friction, 0, "Positive semantic_fact mentioning goal must NOT add +0.20 friction");

    const resWithFriction = engine.evaluateGoals({
      graphSnapshot: {
        readyNodes: [
          {
            id: "goal_rust",
            entityType: "goal",
            title: "Learn Rust",
            status: "ready",
            metadata: {},
          } as any,
        ],
        blockedNodes: [],
        criticalPath: [],
      } as any,
      historicalMemories: [
        {
          id: "mem_fric",
          userId: userA,
          memoryType: "goal_intelligence",
          domain: "productivity",
          content: "Repeated procrastination on Learn Rust",
          summary: "Learn Rust friction",
          source: "explicit_user_statement",
          confidence: 0.9,
          importance: 0.8,
          evidenceCount: 1,
          firstObservedAt: Date.now(),
          lastReinforcedAt: Date.now(),
          isArchived: false,
          provenance: {},
          relatedEntityIds: [],
          embedding: [],
          embeddingModel: "none",
          embeddingVersion: 1,
          updatedAt: Date.now(),
          lifecycleStatus: "verified",
        },
      ],
    });
    assert.strictEqual(resWithFriction[0].axes.friction, 0.2, "goal_intelligence memory mentioning goal must add +0.20 friction");
  });

  it("8. Memory API hardening: Zod PATCH schema rejects tampered metadata and sanitize strips vectors", async () => {
    const { PostMemorySchema, PatchMemorySchema, sanitizeMemoryForApi } = await import(
      "../../../../apps/web/app/api/memory/memoryApiHelpers"
    );
    assert.strictEqual(
      PatchMemorySchema.safeParse({ confidence: 1.0, source: "behavioral_telemetry" }).success,
      false,
      "PatchMemorySchema must reject tampered confidence/source"
    );
    assert.strictEqual(
      PatchMemorySchema.safeParse({ content: "Updated quiet workspace preference" }).success,
      true,
      "PatchMemorySchema must accept valid content update"
    );
    assert.strictEqual(
      PostMemorySchema.safeParse({ content: "Valid", domain: "invalid_domain" }).success,
      false,
      "PostMemorySchema must reject invalid domain"
    );

    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const saved = await repo.createMemory({
      userId: userA,
      content: "User likes quiet workspaces",
      summary: "Quiet workspace",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
    });

    const sanitized = sanitizeMemoryForApi(saved) as any;
    assert.strictEqual(sanitized.embedding, undefined, "API DTO must strip embedding");
    assert.strictEqual(sanitized.embedding384, undefined, "API DTO must strip embedding384");
    assert.strictEqual(sanitized.summary, "Quiet workspace");
  });
});
