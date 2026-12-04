import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { Conversation } from "../../../../apps/web/server/db/models/Conversation";
import { ConversationMessage } from "../../../../apps/web/server/db/models/ConversationMessage";
import { PersonalMemory } from "../../../../apps/web/server/db/models/PersonalMemory";
import { MemoryJob } from "../../../../apps/web/server/db/models/MemoryJob";
import { MemorySourceRecord } from "../../../../apps/web/server/db/models/MemorySourceRecord";
import { MemoryRetrievalSnapshotModel } from "../../../../apps/web/server/db/models/MemoryRetrievalSnapshotModel";
import { MorningBriefingModel } from "../../../../apps/web/server/db/models/MorningBriefingModel";
import { MemoryRepository } from "../memory/MemoryRepository";
import { MemoryFormationPipeline } from "../memory/MemoryFormationPipeline";
import { DurableMemoryJobQueue } from "../memory/DurableMemoryJobQueue";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";
import { SemanticIntentInterpreter } from "../orchestration/semantic/SemanticIntentInterpreter";
import { ConversationService } from "../services/ConversationService";
import { ContextProjectionSerializer } from "../worldv2/ContextProjectionSerializer";
import { WorldModelBridge } from "../worldv2/WorldModelBridge";
import { MorningBriefingEngine } from "../experience/morning/MorningBriefingEngine";
import { CapabilityRegistry } from "../orchestration/capabilities/CapabilityRegistry";
import { KernelCapabilityService } from "../orchestration/kernel/KernelCapabilityService";
import { ReActOrchestrator } from "../orchestration/react/ReActOrchestrator";
import { ExecutionWorkspace } from "../orchestration/workspace/ExecutionWorkspace";
import { buildExecutionEvidencePackage } from "../orchestration/grounding/EvidencePackageBuilder";
import { setMockGroqChat, setMockGroqTextStream } from "../shared/groq";

describe("WS3 Gate 3: Query-Aware Hybrid Retrieval, Conversation Continuity & Grounded Context Assembly", () => {
  let userA: string;
  const origGroqKey = process.env.GROQ_API_KEY;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws3-memory-gate3" });
  });

  after(async () => {
    if (origGroqKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = origGroqKey;
    }
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Conversation.deleteMany({}),
      ConversationMessage.deleteMany({}),
      PersonalMemory.deleteMany({}),
      MemoryJob.deleteMany({}),
      MemorySourceRecord.deleteMany({}),
      MemoryRetrievalSnapshotModel.deleteMany({}),
      MorningBriefingModel.deleteMany({}),
    ]);
    MemoryRepository.getInstance().clearInMemoryStore();
    DurableMemoryJobQueue.getInstance().clear();
    MemoryFormationPipeline.getInstance().setSemanticExtractor(undefined);
    MemoryFormationPipeline.getInstance().clearPinnedSnapshots();
    MorningBriefingEngine.getInstance().clearCache();
    WorldModelBridge.getInstance().evictUserCache(userA || "");

    const uA = await User.create({ name: "WS3 User A", email: "ws3_a@test.local" });
    userA = String(uA._id);
  });

  it("1. Conversation A -> Background Capture -> Conversation B indirect recall injects Rust memory into LLM prompt", async () => {
    process.env.GROQ_API_KEY = "test_mock_key_enabled";
    const interpreter = SemanticIntentInterpreter.getInstance();
    interpreter.setMockChat(async () =>
      JSON.stringify({
        primaryClassification: "CASUAL_DIALOGUE",
        ambiguityStatus: "UNAMBIGUOUS",
        conversationalSummary: "User shared weekend coding hobby.",
        memorySignals: {
          containsPersonalContext: true,
          isTransientOnly: false,
          suggestedSensitivity: "normal",
        },
        operations: [],
      })
    );

    const capturedPrompts: string[] = [];
    setMockGroqChat(async () => "Awesome!");
    setMockGroqTextStream(async ({ messages, onDelta }) => {
      const sys = messages.find((m) => m.role === "system")?.content || "";
      capturedPrompts.push(sys);
      const reply = "Try building a small CLI tool in Rust this weekend!";
      if (onDelta) await onDelta(reply);
      return reply;
    });

    MemoryFormationPipeline.getInstance().setSemanticExtractor({
      async extract(turn) {
        if (turn.userMessage.includes("Rust")) {
          return [
            {
              userId: turn.userId,
              content: "User is learning Rust on weekends for weekend coding projects",
              summary: "Learning Rust on weekends",
              source: "explicit_user_statement",
              domain: "productivity",
              memoryType: "semantic_fact",
              slotKey: "weekend_coding_language",
            },
          ];
        }
        return [];
      },
    });

    try {
      // Conversation A: share personal context
      const resA = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: "conv_ws3_a",
        message: "I'm learning Rust on weekends",
      });
      assert.strictEqual(resA.status, 200);
      await resA.text();

      await DurableMemoryJobQueue.getInstance().drainInFlight();
      await DurableMemoryJobQueue.getInstance().sweepAndProcessDueJobs({ maxJobs: 10 });
      for (let i = 0; i < 40; i++) {
        const count = await PersonalMemory.countDocuments({
          userId: new mongoose.Types.ObjectId(userA),
        });
        if (count > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }

      // Conversation B: brand-new conversation asks indirect question
      const resB = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: "conv_ws3_b",
        message: "Recommend a weekend coding project",
      });
      assert.strictEqual(resB.status, 200);
      await resB.text();

      const promptB = capturedPrompts[capturedPrompts.length - 1] || "";
      assert.ok(
        promptB.includes("RELEVANT PERSONAL MEMORIES") && promptB.includes("learning Rust"),
        "Conversation B LLM prompt must automatically include relevant Rust memory"
      );
    } finally {
      interpreter.setMockChat(undefined);
      setMockGroqChat(undefined);
      setMockGroqTextStream(undefined);
    }
  });

  it("2. >40-message continuity: Conversation.summary is injected into both SemanticIntentInterpreter and execute_conversational_llm", async () => {
    process.env.GROQ_API_KEY = "test_mock_key_enabled";
    const convId = "conv_ws3_long_44";
    await Conversation.create({
      conversationId: convId,
      userId: userA,
      title: "Long Thread",
      summary: "Earlier user decided to train for a half-marathon in October.",
      messageCount: 44,
    });

    const fillerMsgs: any[] = [];
    for (let i = 1; i <= 44; i++) {
      fillerMsgs.push({
        conversationId: convId,
        userId: userA,
        role: i % 2 === 1 ? "user" : "assistant",
        content: `Filler message #${i}`,
        createdAt: new Date(Date.now() - (50 - i) * 1000),
      });
    }
    await ConversationMessage.insertMany(fillerMsgs);

    let interpreterSawSummary = false;
    let llmSawSummary = false;

    const interpreter = SemanticIntentInterpreter.getInstance();
    interpreter.setMockChat(async (arg: any) => {
      const msgs = Array.isArray(arg) ? arg : arg?.messages || [];
      const joined = msgs.map((m: any) => m.content).join("\n");
      if (joined.includes("half-marathon in October")) {
        interpreterSawSummary = true;
      }
      return JSON.stringify({
        primaryClassification: "CASUAL_DIALOGUE",
        ambiguityStatus: "UNAMBIGUOUS",
        conversationalSummary: "Asking about running plan.",
        memorySignals: { containsPersonalContext: false, isTransientOnly: true },
        operations: [],
      });
    });

    setMockGroqChat(async () => "Let's plan your October half-marathon.");
    setMockGroqTextStream(async ({ messages, onDelta }) => {
      const sys = messages.find((m) => m.role === "system")?.content || "";
      if (sys.includes("half-marathon in October")) {
        llmSawSummary = true;
      }
      const reply = "Let's plan your October half-marathon.";
      if (onDelta) await onDelta(reply);
      return reply;
    });

    try {
      const res = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: convId,
        message: "How should I pace my training?",
      });
      assert.strictEqual(res.status, 200);
      await res.text();

      assert.strictEqual(interpreterSawSummary, true, "SemanticIntentInterpreter must receive Conversation.summary");
      assert.strictEqual(llmSawSummary, true, "execute_conversational_llm must receive Conversation.summary");
    } finally {
      interpreter.setMockChat(undefined);
      setMockGroqChat(undefined);
      setMockGroqTextStream(undefined);
    }
  });

  it("3. Cross-restart MemoryRetrievalSnapshotModel replay restores pinned snapshot after clearing RAM", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const saved = await repo.createMemory({
      userId: userA,
      content: "User prefers morning deep work between 7am and 10am",
      summary: "Morning deep work window",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
    });

    const pipeline = MemoryFormationPipeline.getInstance();
    const execId = "exec_ws3_restart_1";
    await pipeline.pinRetrievalSnapshotPersistent(execId, userA, "morning focus", [
      { memory: saved, finalScore: 0.92, similarityScore: 0.88, recencyScore: 0.99 },
    ]);

    // Simulate process restart by clearing RAM map
    pipeline.clearPinnedSnapshots();
    assert.strictEqual(pipeline.getPinnedSnapshot(execId), undefined);

    const hydrated = await pipeline.loadPinnedSnapshot(execId, userA);
    assert.ok(hydrated, "Snapshot must hydrate from MongoDB after RAM clear");
    assert.strictEqual(hydrated!.retrievedMemoryIds[0], saved.id);

    // Clear RAM again and verify ReActOrchestrator hydrates from MongoDB
    pipeline.clearPinnedSnapshots();
    const orchestrator = ReActOrchestrator.createDefault();
    const workspace = new ExecutionWorkspace({
      executionId: execId,
      userId: userA,
      userRequest: "Plan morning focus",
      goal: "Plan morning focus",
      objective: "Plan morning focus",
    } as any);
    const loopRes = await orchestrator.runLoop(
      execId,
      userA,
      "Plan morning focus",
      workspace,
      () => true
    );
    assert.strictEqual(loopRes.terminationReason, "GOAL_SATISFIED");
    assert.ok(pipeline.getPinnedSnapshot(execId), "ReActOrchestrator must re-hydrate snapshot from DB");
  });

  it("4. Entity-collision & RRF precision excludes superseded, quarantined, and private_local_only items", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));

    // Seed 15 unrelated distractors
    for (let i = 1; i <= 15; i++) {
      await repo.createMemory({
        userId: userA,
        content: `Distractor item number ${i} about gardening and pottery`,
        summary: `Gardening note ${i}`,
        memoryType: "semantic_fact",
        domain: "general",
        source: "explicit_user_statement",
      });
    }

    // Entity-collision targets: Alex (work colleague) vs Alex (brother)
    const alexWork = await repo.createMemory({
      userId: userA,
      content: "Alex Rivera is my co-founder and backend engineering lead",
      summary: "Alex Rivera co-founder",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
      importance: 0.95,
      confidence: 0.95,
    });
    await repo.createMemory({
      userId: userA,
      content: "Alex Chen is my younger brother who lives in Toronto",
      summary: "Alex Chen brother",
      memoryType: "semantic_fact",
      domain: "identity",
      source: "explicit_user_statement",
    });

    // Superseded, quarantined, and private_local_only items that mention co-founder
    const oldCoFounder = await repo.createMemory({
      userId: userA,
      content: "Alex Rivera was previously an external advisor",
      summary: "Old Alex advisor role",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
    });
    await repo.supersedeMemory(userA, oldCoFounder.id, alexWork.id);

    await repo.createMemory({
      userId: userA,
      content: "Alex Rivera might leave co-founder role soon",
      summary: "Unverified Alex rumor",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "system_inference",
      lifecycleStatus: "quarantined",
    });

    await repo.createMemory({
      userId: userA,
      content: "Private equity note with co-founder Alex Rivera",
      summary: "Private co-founder note",
      memoryType: "semantic_fact",
      domain: "productivity",
      source: "explicit_user_statement",
      privacyTier: "private_local_only",
    });

    const results = await repo.search({
      userId: userA,
      queryText: "co-founder Alex Rivera backend engineering",
      excludePrivateCloudEgress: true,
      limit: 5,
    });

    assert.ok(results.length >= 1);
    assert.strictEqual(results[0].memory.id, alexWork.id, "Active co-founder memory must rank #1 via hybrid RRF");
    assert.ok(!results.some((r) => r.memory.lifecycleStatus === "superseded"));
    assert.ok(!results.some((r) => r.memory.lifecycleStatus === "quarantined"));
    assert.ok(!results.some((r) => r.memory.privacyTier === "private_local_only"));
  });

  it("5. ContextProjectionSerializer preserves rememberedConstraints under tight budget & MorningBriefingEngine hydrates across restart", async () => {
    const serialized = ContextProjectionSerializer.selectContext(
      {
        userId: userA,
        projectionTimestamp: Date.now(),
        projectionVersion: 2,
        degradation: { isDegraded: false, missingFields: [], fallbackActive: false },
        cognitiveState: {
          state: "NORMAL",
          confidence: 0.85,
          provenance: "TELEMETRY",
          freshnessTimestamp: Date.now(),
          primaryDrivers: ["steady focus"],
          estimatedFatigue: 0.2,
          estimatedReadiness: 0.8,
          evidenceEvaluationStatus: "EVALUATED",
        },
        physicalReadiness: {
          readinessScore: 0.8,
          sleepDurationMinutes: 450,
          sleepQualityScore: 0.85,
          recoveryStatus: "OPTIMAL",
          freshnessTimestamp: Date.now(),
        },
        operationalSchedule: {
          calendarState: "FREE",
          hardCommitmentCount: 0,
          todayMeetingCount: 0,
          todayMeetingDurationMinutes: 0,
          freeFocusBlocksRemaining: 3,
          isScheduleTight: false,
        },
        goalPressures: [
          { goalId: "g1", title: "Ship V2", domain: "productivity", pressureScore: 0.85, isCritical: true },
        ],
        activeInterventions: [{ interventionId: "i1", strategy: "Protect morning block" } as any],
        behavioralProfile: {
          taskCompletionRate: 0.88,
          procrastinationTendency: 0.15,
          deepWorkConsistency: 0.82,
          confidenceTier: "HIGH",
          decayHalfLifeDays: 21,
        },
        activeMemoryConstraints: [
          {
            memoryId: "m1",
            summary: "Vegetarian diet; no meetings before 9am",
            domain: "health",
            confidence: 0.95,
            source: "explicit_user_statement",
            lastReinforcedAt: Date.now(),
          },
        ],
        quietHoursActive: false,
      } as any,
      "GENERAL",
      360
    );

    assert.ok(
      serialized.serializedContext.includes("Remembered Constraints"),
      "Elevated priority=4 must keep Remembered Constraints inside tight budget"
    );

    // MorningBriefingEngine persistence + restart hydration + <= 120 words
    const briefingEngine = MorningBriefingEngine.getInstance();
    const proj = await WorldModelBridge.getInstance().getProjection(userA, { forceRefresh: true });
    const b1 = await briefingEngine.generateBriefing(proj, "2026-12-01");
    assert.ok(b1.wordCount <= 120, "Morning briefing must remain <= 120 words");

    briefingEngine.clearCache(userA);
    const b2 = await briefingEngine.generateBriefing(proj, "2026-12-01");
    assert.strictEqual(b2.briefingId, b1.briefingId, "MorningBriefingEngine must hydrate existing briefing from MongoDB after restart");
  });

  it("6. lifeos.memory.save_explicit, lifeos.memory.correct, and EvidencePackageBuilder bucketing", async () => {
    const registry = CapabilityRegistry.getInstance();
    assert.ok(registry.getCapability("lifeos.memory.save_explicit"), "save_explicit must be registered");
    assert.ok(registry.getCapability("lifeos.memory.correct"), "correct must be registered");

    const kernel = KernelCapabilityService.getInstance();
    const saveRes = await kernel.executeAction(userA, {
      id: "prop_save_1",
      actionType: "lifeos.memory.save_explicit",
      capabilityURN: "lifeos.memory.save_explicit",
      domain: "context",
      riskClass: "LOW_REVERSIBLE",
      requiresConfirmation: false,
      payload: {
        content: "User drinks oat milk lattes",
        summary: "Prefers oat milk",
        domain: "wellness",
        memoryType: "semantic_fact",
      },
    } as any);
    assert.strictEqual(saveRes.success, true);
    const savedId = saveRes.data.memoryIds[0];
    assert.ok(savedId);

    const correctRes = await kernel.executeAction(userA, {
      id: "prop_correct_1",
      actionType: "lifeos.memory.correct",
      capabilityURN: "lifeos.memory.correct",
      domain: "context",
      riskClass: "LOW_REVERSIBLE",
      requiresConfirmation: false,
      payload: {
        memoryId: savedId,
        content: "User drinks black Americano instead of oat milk lattes",
        summary: "Prefers black Americano",
        reason: "User updated coffee preference",
      },
    } as any);
    assert.strictEqual(correctRes.success, true);
    assert.strictEqual(correctRes.data.version, 2);

    const oldMem = await MemoryRepository.getInstance().getById(savedId, userA);
    assert.strictEqual(oldMem?.lifecycleStatus, "superseded");
    assert.ok(oldMem?.validTo && oldMem?.txTo);

    // EvidencePackageBuilder bucketing
    const pkg = buildExecutionEvidencePackage({
      objective: "Recall coffee preference",
      temporalContext: { localDate: "2026-12-01", timezone: "UTC" },
      steps: [
        {
          stepId: "s1",
          capabilityURN: "lifeos.memory.search",
          actionType: "lifeos.memory.search",
          success: true,
          status: "SUCCESS",
          data: {
            retrievalMode: "hybrid",
            items: [
              { memoryId: "m_act", summary: "Active", lifecycleStatus: "verified", validTo: null },
              { memoryId: "m_hist", summary: "Old", lifecycleStatus: "superseded", validTo: "2026-11-01T00:00:00.000Z" },
              { memoryId: "m_quar", summary: "Quarantined", lifecycleStatus: "quarantined", validTo: null },
            ],
          },
        },
      ],
    });
    const summaryObj = pkg.items[0].allowlistedSummary;
    assert.strictEqual(summaryObj.activeFacts.length, 1);
    assert.strictEqual(summaryObj.historicalMemories.length, 1);
    assert.strictEqual(summaryObj.quarantinedMemories.length, 1);
  });
});
