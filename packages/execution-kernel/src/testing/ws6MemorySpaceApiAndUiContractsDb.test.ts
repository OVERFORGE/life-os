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
import { MemoryJob } from "../../../../apps/web/server/db/models/MemoryJob";
import { MemoryRepository } from "../memory/MemoryRepository";
import { MemoryEntityResolverService } from "../memory/MemoryEntityResolverService";
import { MemoryGraphProjectionService } from "../memory/MemoryGraphProjectionService";
import { MemoryTimelineProjectionService } from "../memory/MemoryTimelineProjectionService";
import { MemoryOwnershipService } from "../memory/MemoryOwnershipService";
import { ConversationService } from "../services/ConversationService";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";

describe("WS6 Gate 6: Memory Space APIs, Ambiguity Resolution, Dossiers, Incognito & Scale", () => {
  let userA: string;
  let userB: string;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws6-memory-gate6" });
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
      MemoryJob.deleteMany({}),
    ]);

    const uA = await User.create({
      name: "WS6 User A",
      email: `ws6_a_${Date.now()}@test.local`,
      timezone: "UTC",
    });
    const uB = await User.create({
      name: "WS6 User B",
      email: `ws6_b_${Date.now()}@test.local`,
      timezone: "UTC",
    });
    userA = uA._id.toString();
    userB = uB._id.toString();
  });

  it("1. Ego graph (1-hop, 2-hop, asOf) and unified timeline projections scope strictly to userId", async () => {
    const resolver = MemoryEntityResolverService.getInstance();
    const alex = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex Chen",
      kind: "person",
      summary: "Collaborator",
    });
    const nova = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Project Nova",
      kind: "project",
      summary: "Personal OS project",
    });
    const rust = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Rust",
      kind: "skill",
    });

    assert.ok(alex.status !== "AMBIGUOUS_PENDING_REVIEW");
    assert.ok(nova.status !== "AMBIGUOUS_PENDING_REVIEW");
    assert.ok(rust.status !== "AMBIGUOUS_PENDING_REVIEW");

    const t2024 = Date.UTC(2024, 3, 1);
    const t2025 = Date.UTC(2025, 1, 1);

    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: alex.entity.entityId,
      toEntityId: nova.entity.entityId,
      relationType: "role",
      label: "Advisor",
      validFrom: t2024,
    });
    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: alex.entity.entityId,
      toEntityId: nova.entity.entityId,
      relationType: "role",
      label: "Co-founder",
      validFrom: t2025,
      supersedesPreviousRelation: true,
    });
    await resolver.upsertBitemporalEdge({
      userId: userA,
      fromEntityId: nova.entity.entityId,
      toEntityId: rust.entity.entityId,
      relationType: "uses_skill",
      label: "Built with Rust",
      validFrom: t2025,
    });

    const graphSvc = MemoryGraphProjectionService.getInstance();
    const hop1 = await graphSvc.getEgoGraph(userA, {
      focalEntityId: alex.entity.entityId,
      hops: 1,
      asOfMs: t2025 + 1000,
    });
    assert.equal(hop1.nodes.length, 2);
    assert.equal(hop1.edges.length, 1);
    assert.equal(hop1.edges[0].label, "Co-founder");

    const hop2 = await graphSvc.getEgoGraph(userA, {
      focalEntityId: alex.entity.entityId,
      hops: 2,
      asOfMs: t2025 + 1000,
    });
    assert.equal(hop2.nodes.length, 3);
    assert.equal(hop2.edges.length, 2);

    const pastSlice = await graphSvc.getEgoGraph(userA, {
      focalEntityId: alex.entity.entityId,
      hops: 1,
      asOfMs: t2024 + 86400_000,
    });
    assert.equal(pastSlice.edges.length, 1);
    assert.equal(pastSlice.edges[0].label, "Advisor");

    const userBGraph = await graphSvc.getEgoGraph(userB, {});
    assert.equal(userBGraph.nodes.length, 0);

    const timeline = await MemoryTimelineProjectionService.getInstance().getUnifiedTimeline(
      userA
    );
    assert.ok(timeline.length >= 1);
  });

  it("2. Ambiguous entity resolution supports both confirm_distinct and non-destructive merge_into", async () => {
    const resolver = MemoryEntityResolverService.getInstance();
    const primary = await resolver.resolveOrCreateEntity({
      userId: userA,
      name: "Alex Chen",
      kind: "person",
      summary: "Co-founder",
    });
    assert.ok(primary.status !== "AMBIGUOUS_PENDING_REVIEW");

    const duplicate = await MemoryEntityModel.create({
      userId: new mongoose.Types.ObjectId(userA),
      entityId: "ment_alex_dup",
      kind: "person",
      displayName: "Alex",
      normalizedName: "alex",
      aliases: [],
      summary: "Possible duplicate",
      redirectToEntityId: null,
      pendingReview: true,
      candidateMergeIds: [primary.entity.entityId],
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
      mentionCount: 2,
      privacyTier: "normal",
      schemaVersion: 2,
    });

    const distinctOther = await MemoryEntityModel.create({
      userId: new mongoose.Types.ObjectId(userA),
      entityId: "ment_alex_college",
      kind: "person",
      displayName: "Alex Rivera",
      normalizedName: "alex rivera",
      aliases: [],
      summary: "College friend",
      redirectToEntityId: null,
      pendingReview: true,
      candidateMergeIds: [primary.entity.entityId],
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
      mentionCount: 1,
      privacyTier: "normal",
      schemaVersion: 2,
    });

    const confirmed = await resolver.resolveAmbiguousEntity(userA, distinctOther.entityId, {
      decision: "confirm_distinct",
    });
    assert.equal(confirmed.resolved, true);
    assert.equal(confirmed.entity?.pendingReview, false);

    const merged = await resolver.resolveAmbiguousEntity(userA, duplicate.entityId, {
      decision: "merge_into",
      targetEntityId: primary.entity.entityId,
    });
    assert.equal(merged.resolved, true);
    assert.equal(merged.entity?.entityId, primary.entity.entityId);
    assert.ok(merged.entity?.aliases.includes("alex"));

    const oldDoc = await MemoryEntityModel.findOne({ entityId: duplicate.entityId }).lean();
    assert.equal(oldDoc?.redirectToEntityId, primary.entity.entityId);
    assert.equal(oldDoc?.pendingReview, false);
  });

  it("3. Review Inbox approval promotes quarantined memory to verified and dismiss hard-deletes", async () => {
    const repo = new MemoryRepository(
      DEFAULT_MEMORY_POLICY,
      new DeterministicMockEmbeddingProvider()
    );
    const mem1 = await repo.createMemory({
      userId: userA,
      content: "User might prefer late evening workouts.",
      summary: "Evening workout guess",
      domain: "health",
      memoryType: "behavioral_pattern",
      epistemicKind: "pattern",
      source: "system_inference",
      lifecycleStatus: "quarantined",
      confidence: 0.55,
      importance: 0.5,
      sourceQuote: "I went to the gym at 9pm once",
    });
    const mem2 = await repo.createMemory({
      userId: userA,
      content: "User dislikes cold brew.",
      summary: "Coffee guess",
      domain: "general",
      memoryType: "semantic_fact",
      epistemicKind: "preference",
      source: "system_inference",
      lifecycleStatus: "quarantined",
      confidence: 0.5,
      importance: 0.4,
    });

    const approved = await repo.update(mem1.id, userA, {
      lifecycleStatus: "verified",
      content: "User prefers evening workouts after 8pm.",
    });
    assert.equal(approved?.lifecycleStatus, "verified");
    assert.equal(approved?.content, "User prefers evening workouts after 8pm.");

    const dismissed = await MemoryOwnershipService.getInstance().hardDeleteMemory(
      userA,
      mem2.id
    );
    assert.equal(dismissed.deleted, true);
    assert.equal(await repo.getById(mem2.id, userA), null);
  });

  it("4. Incognito conversation turn creates 0 MemoryJob, MemorySourceRecord, or PersonalMemory records", async () => {
    const svc = ConversationService.getInstance();
    await (svc as any).triggerBackgroundPostCommitTasks(
      {
        userId: userA,
        conversationId: "conv_ws6_incognito",
        message: "My secret project is Apollo.",
        incognito: true,
      },
      "Understood, keeping this private.",
      "req_ws6_incognito",
      {
        primaryClassification: "CASUAL_DIALOGUE",
        memorySignals: {
          hasExplicitMemoryIntent: true,
          containsFactOrPreference: true,
          containsEmotionalEpisode: false,
          containsRelationshipOrEntity: false,
          containsGoalOrDecision: false,
          salienceHint: 0.9,
          candidateDomains: ["general"],
        },
      }
    );

    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await MemoryJob.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }), 0);
    assert.equal(
      await MemorySourceRecord.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }),
      0
    );
    assert.equal(
      await PersonalMemory.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }),
      0
    );
  });

  it("5. Large collection (110+ memories) searches and paginates deterministically without errors", async () => {
    const docs = Array.from({ length: 110 }, (_, idx) => ({
      memoryId: `mem_scale_${idx}`,
      userId: new mongoose.Types.ObjectId(userA),
      content: `Scale memory item ${idx}: ${idx % 10 === 0 ? "deep focus architecture" : "daily routine note"}`,
      summary: `Scale item ${idx}`,
      domain: "productivity",
      memoryType: "semantic_fact",
      epistemicKind: "fact",
      epistemicSource: "explicit_user_statement",
      lifecycleStatus: "verified",
      confidence: 0.9,
      importance: 0.6,
      firstObservedAt: new Date(Date.now() - idx * 60_000),
      lastObservedAt: new Date(Date.now() - idx * 60_000),
    }));
    await PersonalMemory.insertMany(docs);

    const repo = new MemoryRepository(
      DEFAULT_MEMORY_POLICY,
      new DeterministicMockEmbeddingProvider()
    );
    const started = Date.now();
    const results = await repo.search({
      userId: userA,
      queryText: "deep focus architecture",
      limit: 20,
    });
    const elapsedMs = Date.now() - started;

    assert.ok(results.length >= 5);
    assert.ok(elapsedMs < 5000, `Expected search to finish promptly, took ${elapsedMs}ms`);
  });

  it("6. Hallucinated lifeos.memory.record_fact routes to conversational_llm without blank confirmation card and still saves memory", async () => {
    const { setMockGroqChat, setMockGroqTextStream } = await import("../shared/groq");
    const { SemanticIntentInterpreter } = await import(
      "../orchestration/semantic/SemanticIntentInterpreter"
    );
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const { DurableMemoryJobQueue } = await import("../memory/DurableMemoryJobQueue");

    SemanticIntentInterpreter.getInstance().setMockChat(async () =>
      JSON.stringify({
        primaryClassification: "CASUAL_DIALOGUE",
        ambiguityStatus: "UNAMBIGUOUS",
        requiresRetrieval: false,
        relevanceDomains: ["GENERAL"],
        objectiveComplexity: "SIMPLE",
        memorySignals: {
          containsPersonalContext: true,
          isTransientOnly: false,
          suggestedSensitivity: "normal",
        },
        conversationalSummary: "User states Ankur is their friend and they grew up in Patna.",
        operations: [
          {
            operationId: "op_01",
            domain: "productivity",
            actionType: "lifeos.memory.record_fact",
            riskClass: "LOW_REVERSIBLE",
            requiresConfirmation: false,
            payload: { fact: "Ankur is Daksh's friend and they grew up in Patna." },
            dependencies: [],
            executionEligibility: "READY",
          },
        ],
      })
    );
    setMockGroqChat(async () => "Noted. Ankur is your friend from Patna.");
    setMockGroqTextStream(async ({ onDelta }: any) => {
      const text = "Noted. Ankur is your friend from Patna.";
      if (onDelta) await onDelta(text);
      return text;
    });

    MemoryFormationPipeline.getInstance().setSemanticExtractor({
      async extract(turn) {
        return [
          {
            userId: turn.userId,
            content: "Ankur is Daksh's friend and they grew up in Patna.",
            summary: "Ankur friend from Patna",
            source: "explicit_user_statement",
            domain: "identity",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            entities: [{ name: "Ankur", kind: "person", relationLabel: "friend" }],
          },
        ];
      },
    });

    try {
      const res = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: "conv_ws6_hallucinated_mem_op",
        message: "and ankur is my friend as well and we both grew up in patna",
      });
      assert.equal(res.status, 200);
      const bodyText = await res.text();
      assert.ok(!bodyText.includes("waiting_for_confirmation"), "Must never pause on blank confirmation card");
      assert.ok(!bodyText.includes("Confirm this action?"), "Must never emit generic Confirm this action?");

      await DurableMemoryJobQueue.getInstance().drainInFlight();
      await DurableMemoryJobQueue.getInstance().sweepAndProcessDueJobs({ maxJobs: 10 });

      const mems = await PersonalMemory.find({
        userId: new mongoose.Types.ObjectId(userA),
      }).lean();
      assert.equal(mems.length, 1);
      assert.ok(mems[0].content.includes("Ankur"));
    } finally {
      SemanticIntentInterpreter.getInstance().setMockChat(undefined as any);
      setMockGroqChat(undefined as any);
      setMockGroqTextStream(undefined as any);
      MemoryFormationPipeline.getInstance().setSemanticExtractor(undefined as any);
    }
  });

  it("7. shouldRunLocalMemoryFallback enables in-process memory jobs in local dev without Inngest keys", async () => {
    const { shouldRunLocalMemoryFallback } = await import(
      "../../../../apps/web/server/inngest/memoryHook"
    );
    assert.equal(shouldRunLocalMemoryFallback({ NODE_ENV: "development" }), true);
    assert.equal(
      shouldRunLocalMemoryFallback({ NODE_ENV: "development", INNGEST_EVENT_KEY: "real-key" }),
      false
    );
    assert.equal(
      shouldRunLocalMemoryFallback({ NODE_ENV: "development", INNGEST_DEV: "1" }),
      false
    );
    assert.equal(shouldRunLocalMemoryFallback({ NODE_ENV: "production" }), false);
    assert.equal(
      shouldRunLocalMemoryFallback({ NODE_ENV: "development", VERCEL: "1" }),
      false
    );
  });

  it("8. MemoryFormationPipeline resolves extracted entities and bitemporal edges into MemoryEntityModel", async () => {
    const { MemoryFormationPipeline } = await import("../memory/MemoryFormationPipeline");
    const pipeline = new MemoryFormationPipeline(
      new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider()),
      new DeterministicMockEmbeddingProvider()
    );
    pipeline.setSemanticExtractor({
      async extract(turn) {
        return [
          {
            userId: turn.userId,
            content: "Ankur is my co-founder.",
            summary: "Ankur is co-founder",
            source: "explicit_user_statement",
            domain: "identity",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            slotKey: "ankur_relationship",
            sourceQuote: "ankur is my co founder",
            entities: [{ name: "Ankur", kind: "person", relationLabel: "co-founder" }],
          },
        ];
      },
    });

    const res = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws6_entity_extract",
      userMessage: "ankur is my co founder",
      assistantResponse: "Noted. Ankur is your co-founder.",
    });

    assert.equal(res.storedCount, 1);
    const ankur = await MemoryEntityModel.findOne({
      userId: new mongoose.Types.ObjectId(userA),
      normalizedName: "ankur",
    }).lean();
    assert.ok(ankur, "Ankur MemoryEntityModel should be created automatically");

    const edges = await MemoryEdgeModel.find({
      userId: new mongoose.Types.ObjectId(userA),
      toEntityId: ankur!.entityId,
    }).lean();
    assert.equal(edges.length, 1);
    assert.equal(edges[0].label, "co-founder");
  });

  it("9. Approving and editing a job-extracted quarantined memory (with sourceJobId & contentHash) persists lifecycleStatus='verified' and updated contentHash", async () => {
    const nodeCrypto = await import("node:crypto");
    const repo = MemoryRepository.getInstance();
    const initialContent = "The user's name is Daksh.";
    const initialHash = nodeCrypto
      .createHash("sha256")
      .update(initialContent.trim().toLowerCase())
      .digest("hex");

    const created = await repo.createMemory({
      userId: userA,
      content: initialContent,
      summary: "User name",
      memoryType: "semantic_fact",
      domain: "identity",
      source: "explicit_user_statement",
      lifecycleStatus: "quarantined",
      sourceJobId: "job_mem_ws6_quarantine_approve_1",
      contentHash: initialHash,
    });

    assert.equal(created.lifecycleStatus, "quarantined");

    const approved = await repo.update(created.memoryId || created.id, userA, {
      lifecycleStatus: "verified",
    });
    assert.ok(approved, "Expected updated memory record");
    assert.equal(approved.lifecycleStatus, "verified");

    const reloaded = await repo.getById(created.memoryId || created.id, userA);
    assert.ok(reloaded);
    assert.equal(reloaded.lifecycleStatus, "verified");

    const editedContent = "The user's full name is Daksh Sharma.";
    const edited = await repo.update(created.memoryId || created.id, userA, {
      content: editedContent,
      lifecycleStatus: "verified",
    });
    assert.ok(edited);
    assert.equal(edited.content, editedContent);
    const expectedNewHash = nodeCrypto
      .createHash("sha256")
      .update(editedContent.trim().toLowerCase())
      .digest("hex");
    assert.equal(edited.contentHash, expectedNewHash);
  });
});
