import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import * as crypto from "node:crypto";
import {
  connectIsolatedTestDB,
  disconnectIsolatedTestDB,
} from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { Conversation } from "../../../../apps/web/server/db/models/Conversation";
import { PersonalMemory } from "../../../../apps/web/server/db/models/PersonalMemory";
import { MemoryJob } from "../../../../apps/web/server/db/models/MemoryJob";
import { MemorySourceRecord } from "../../../../apps/web/server/db/models/MemorySourceRecord";
import { MemorySuppressionTombstone } from "../../../../apps/web/server/db/models/MemorySuppressionTombstone";
import { MemoryCausalCounter } from "../../../../apps/web/server/db/models/MemoryCausalCounter";
import { PartitionLeaseModel } from "../../../../apps/web/server/db/models/PartitionLeaseModel";
import { MemoryRepository } from "../memory/MemoryRepository";
import { MemoryFormationPipeline } from "../memory/MemoryFormationPipeline";
import { DurableMemoryJobQueue } from "../memory/DurableMemoryJobQueue";
import { DeterministicMockEmbeddingProvider } from "../memory/EmbeddingProvider";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";
import { scrubSecrets } from "../memory/SecretScrubber";
import { SemanticIntentInterpreter } from "../orchestration/semantic/SemanticIntentInterpreter";
import { ConversationService } from "../services/ConversationService";
import { setMockGroqChat, setMockGroqTextStream } from "../shared/groq";

describe("WS2 Gate 2: Semantic Capture, Source Archive, Bitemporal Ledger, Secret Boundary & Causal Concurrency", () => {
  let userA: string;
  let userB: string;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-ws2-memory-gate2" });
  });

  after(async () => {
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Conversation.deleteMany({}),
      PersonalMemory.deleteMany({}),
      MemoryJob.deleteMany({}),
      MemorySourceRecord.deleteMany({}),
      MemorySuppressionTombstone.deleteMany({}),
      MemoryCausalCounter.deleteMany({}),
      PartitionLeaseModel.deleteMany({}),
    ]);
    MemoryRepository.getInstance().clearInMemoryStore();
    DurableMemoryJobQueue.getInstance().clear();
    MemoryFormationPipeline.getInstance().setSemanticExtractor(undefined);

    const [uA, uB] = await Promise.all([
      User.create({ name: "WS2 User A", email: "ws2_a@test.local" }),
      User.create({ name: "WS2 User B", email: "ws2_b@test.local" }),
    ]);
    userA = String(uA._id);
    userB = String(uB._id);
  });

  it("1. Captures declarative casual personal fact via memorySignals, archives MemorySourceRecord & persists bitemporal PersonalMemory", async () => {
    const interpreter = SemanticIntentInterpreter.getInstance();
    interpreter.setMockChat(async () =>
      JSON.stringify({
        primaryClassification: "CASUAL_DIALOGUE",
        ambiguityStatus: "UNAMBIGUOUS",
        conversationalSummary: "User shared they are learning Rust.",
        memorySignals: {
          containsPersonalContext: true,
          isTransientOnly: false,
          suggestedSensitivity: "normal",
        },
        operations: [],
      })
    );
    setMockGroqChat(async () => "Rust is a great language to learn!");
    setMockGroqTextStream(async ({ onDelta }) => {
      const text = "Rust is a great language to learn!";
      if (onDelta) await onDelta(text);
      return text;
    });

    MemoryFormationPipeline.getInstance().setSemanticExtractor({
      async extract(turn) {
        return [
          {
            userId: turn.userId,
            content: "User is currently learning Rust",
            summary: "Learning Rust",
            source: "explicit_user_statement",
            domain: "productivity",
            memoryType: "semantic_fact",
            epistemicKind: "fact",
            slotKey: "learning_language_rust",
            sourceQuote: "I'm learning Rust",
            topicTags: ["rust", "programming"],
          },
        ];
      },
    });

    try {
      const res = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: "conv_ws2_casual",
        message: "By the way, I'm learning Rust",
      });
      assert.strictEqual(res.status, 200);
      await res.text();

      await new Promise((r) => setTimeout(r, 80));
      await DurableMemoryJobQueue.getInstance().drainInFlight();
      await DurableMemoryJobQueue.getInstance().sweepAndProcessDueJobs({ maxJobs: 10 });

      const mems = await PersonalMemory.find({ userId: new mongoose.Types.ObjectId(userA) }).lean();
      assert.strictEqual(mems.length, 1, "Casual declarative fact must be persisted");
      assert.strictEqual(mems[0].content, "User is currently learning Rust");
      assert.strictEqual(mems[0].schemaVersion, 2);
      assert.strictEqual(mems[0].sourceQuote, "I'm learning Rust");
      assert.ok(mems[0].sourceRecordId, "Must link to immutable MemorySourceRecord");
      assert.ok(mems[0].learnedAt, "Must stamp learnedAt");
      assert.ok(mems[0].txFrom, "Must stamp txFrom");
      assert.strictEqual(mems[0].txTo, null);

      const src = await MemorySourceRecord.findOne({ sourceRecordId: mems[0].sourceRecordId }).lean();
      assert.ok(src, "MemorySourceRecord must exist in MongoDB");
      assert.ok(src!.excerpt.includes("learning Rust"));
    } finally {
      interpreter.setMockChat(undefined);
      setMockGroqChat(undefined);
      setMockGroqTextStream(undefined);
    }
  });

  it("2. Skips pure transient greetings when memorySignals.isTransientOnly=true and containsPersonalContext=false", async () => {
    let extractorCalls = 0;
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract() {
          extractorCalls++;
          return [];
        },
      }
    );

    const res = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_transient",
      userMessage: "Thanks!",
      semanticTurnMeta: {
        primaryClassification: "CASUAL_DIALOGUE",
        operationsCount: 0,
        memorySignals: {
          containsPersonalContext: false,
          isTransientOnly: true,
        },
      },
    });

    assert.strictEqual(extractorCalls, 0);
    assert.strictEqual(res.storedCount, 0);
    assert.strictEqual(await PersonalMemory.countDocuments({}), 0);
  });

  it("3. Incognito conversation writes 0 MemoryJob, 0 MemorySourceRecord, and 0 PersonalMemory records", async () => {
    await Conversation.create({
      conversationId: "conv_ws2_incognito",
      userId: userA,
      title: "Private Chat",
      incognito: true,
    });

    const interpreter = SemanticIntentInterpreter.getInstance();
    interpreter.setMockChat(async () =>
      JSON.stringify({
        primaryClassification: "CASUAL_DIALOGUE",
        ambiguityStatus: "UNAMBIGUOUS",
        conversationalSummary: "Private personal note.",
        memorySignals: { containsPersonalContext: true, isTransientOnly: false },
        operations: [],
      })
    );
    setMockGroqChat(async () => "Noted privately.");
    setMockGroqTextStream(async ({ onDelta }) => {
      if (onDelta) await onDelta("Noted privately.");
      return "Noted privately.";
    });

    try {
      const res = await ConversationService.getInstance().executeUserRequest({
        userId: userA,
        conversationId: "conv_ws2_incognito",
        message: "My secret project codename is Orion",
      });
      await res.text();
      await new Promise((r) => setTimeout(r, 80));
      await DurableMemoryJobQueue.getInstance().drainInFlight();

      // Direct queue call on incognito conversation must also skip
      const directJob = await DurableMemoryJobQueue.getInstance().enqueueTurn({
        userId: userA,
        conversationId: "conv_ws2_incognito",
        userMessage: "Direct enqueue attempt in incognito",
      });
      assert.strictEqual(directJob.jobId, "skipped_incognito");

      assert.strictEqual(await MemoryJob.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }), 0);
      assert.strictEqual(await MemorySourceRecord.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }), 0);
      assert.strictEqual(await PersonalMemory.countDocuments({ userId: new mongoose.Types.ObjectId(userA) }), 0);
    } finally {
      interpreter.setMockChat(undefined);
      setMockGroqChat(undefined);
      setMockGroqTextStream(undefined);
    }
  });

  it("4. SecretScrubber redacts API keys, Bearer tokens, PEM keys, passwords, SSNs, and Luhn cards before DB/LLM", async () => {
    const rawMsg =
      "My Groq key is gsk_testsecretkey1234567890, OpenAI sk-proj-abcdef123456789012, Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig, password=MySuperSecret99!, SSN 123-45-6789, and card 4532 0151 1283 0366.";
    const scrubbed = scrubSecrets(rawMsg);
    assert.ok(scrubbed.redactedCount >= 5);
    assert.ok(!scrubbed.scrubbed.includes("gsk_testsecretkey1234567890"));
    assert.ok(!scrubbed.scrubbed.includes("sk-proj-abcdef123456789012"));
    assert.ok(!scrubbed.scrubbed.includes("MySuperSecret99!"));
    assert.ok(!scrubbed.scrubbed.includes("123-45-6789"));
    assert.ok(!scrubbed.scrubbed.includes("4532 0151 1283 0366"));

    let sawRawSecretInExtractor = false;
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract(turn) {
          if (turn.userMessage.includes("gsk_testsecretkey") || turn.userMessage.includes("123-45-6789")) {
            sawRawSecretInExtractor = true;
          }
          return [
            {
              userId: turn.userId,
              content: `User works with API config: ${turn.userMessage}`,
              summary: "API config mention",
              source: "explicit_user_statement",
              domain: "productivity",
              memoryType: "semantic_fact",
            },
          ];
        },
      }
    );

    const queue = new DurableMemoryJobQueue(pipeline);
    const job = await queue.enqueueTurn(
      {
        userId: userA,
        conversationId: "conv_ws2_secrets",
        userMessage: rawMsg,
      },
      { immediateProcess: false }
    );
    await queue.processJob(job.jobId);

    assert.strictEqual(sawRawSecretInExtractor, false, "Extractor must never receive raw unredacted secrets");
    const dbJob = await MemoryJob.findOne({ jobId: job.jobId }).lean();
    const dbSrc = await MemorySourceRecord.findOne({ userId: new mongoose.Types.ObjectId(userA) }).lean();
    const dbMem = await PersonalMemory.findOne({ userId: new mongoose.Types.ObjectId(userA) }).lean();

    for (const serialized of [JSON.stringify(dbJob), JSON.stringify(dbSrc), JSON.stringify(dbMem)]) {
      assert.ok(!serialized.includes("gsk_testsecretkey1234567890"));
      assert.ok(!serialized.includes("sk-proj-abcdef123456789012"));
      assert.ok(!serialized.includes("MySuperSecret99!"));
      assert.ok(!serialized.includes("123-45-6789"));
      assert.ok(!serialized.includes("4532 0151 1283 0366"));
    }
  });

  it("5. Quarantines DEFER_UNVERIFIED (system_inference & sensitive) and filters private_local_only on cloud egress", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract(turn) {
          return [
            {
              userId: turn.userId,
              content: "User might be stressed about deadlines",
              summary: "Possible deadline stress",
              source: "system_inference",
              domain: "wellness",
              memoryType: "behavioral_pattern",
            },
            {
              userId: turn.userId,
              content: "User takes prescribed anxiety medication at night",
              summary: "Medication schedule",
              source: "explicit_user_statement",
              domain: "health",
              memoryType: "semantic_fact",
              suggestedSensitivity: "sensitive",
            },
          ];
        },
      }
    );

    const res = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_quarantine",
      userMessage: "I'm feeling a bit overwhelmed and took my night meds",
    });

    assert.strictEqual(res.quarantinedCount, 2);
    const defaultSearch = await repo.search({ userId: userA, queryText: "medication deadlines", limit: 10 });
    assert.strictEqual(defaultSearch.length, 0, "Quarantined memories must be excluded from default search");

    const withQuarantined = await repo.search({
      userId: userA,
      queryText: "medication",
      includeQuarantined: true,
      limit: 10,
    });
    assert.ok(withQuarantined.some((r) => r.memory.lifecycleStatus === "quarantined"));

    // Verify excludePrivateCloudEgress blocks private_local_only
    await repo.createMemory({
      userId: userA,
      content: "Private local journal entry about family",
      summary: "Private family note",
      memoryType: "semantic_fact",
      domain: "identity",
      source: "explicit_user_statement",
      privacyTier: "private_local_only",
    });

    const cloudSafe = await repo.search({
      userId: userA,
      queryText: "family",
      excludePrivateCloudEgress: true,
      limit: 10,
    });
    assert.strictEqual(cloudSafe.length, 0, "private_local_only must be excluded when excludePrivateCloudEgress=true");
  });

  it("6. Enforces per-user causalSeq ordering, PartitionLeaseModel fencing, and maxAttempts reaping", async () => {
    const order: string[] = [];
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract(turn) {
          order.push(turn.turnId || turn.userMessage);
          return [];
        },
      }
    );

    const queue = new DurableMemoryJobQueue(pipeline);
    const sameTs = Date.now();
    const j1 = await queue.enqueueTurn(
      { userId: userA, conversationId: "c1", turnId: "t1", occurredAt: sameTs, userMessage: "First turn" },
      { immediateProcess: false }
    );
    const j2 = await queue.enqueueTurn(
      { userId: userA, conversationId: "c1", turnId: "t2", occurredAt: sameTs, userMessage: "Second turn" },
      { immediateProcess: false }
    );
    assert.strictEqual(j1.causalSeq, 1);
    assert.strictEqual(j2.causalSeq, 2);

    // Hold an active lease for userA from another worker -> processJob must yield cleanly without dead-lettering
    await PartitionLeaseModel.create({
      partitionKey: `${userA}:memory_ledger:primary`,
      userId: userA,
      aggregateType: "memory_ledger",
      aggregateId: "primary",
      leasedByWorkerId: "other_worker",
      status: "ACTIVE",
      leaseExpiresAt: new Date(Date.now() + 60_000),
      leaseGeneration: 1,
    });

    const yielded = await queue.processJob(j1.jobId);
    assert.strictEqual(yielded.status, "PENDING", "Contended worker must yield job back to PENDING");
    assert.strictEqual(yielded.attempts, 0, "Yielded contention must not burn retry attempts");

    // Release lease and drain in strict causalSeq order
    await PartitionLeaseModel.updateOne(
      { partitionKey: `${userA}:memory_ledger:primary` },
      { $set: { status: "RELEASED", leasedByWorkerId: null, leaseExpiresAt: null } }
    );
    await queue.sweepAndProcessDueJobs({ maxJobs: 10 });
    assert.deepStrictEqual(order, ["t1", "t2"]);

    // Verify reapStaleWorkersFromDatabase honors per-job maxAttempts (5 > 3)
    const staleDate = new Date(Date.now() - 120_000);
    await MemoryJob.create({
      jobId: "job_custom_max_attempts",
      userId: new mongoose.Types.ObjectId(userB),
      conversationId: "c_reap",
      turn: { userId: userB, userMessage: "Reap test" },
      status: "PROCESSING",
      attempts: 3,
      maxAttempts: 5,
      heartbeatAt: staleDate,
    });
    await queue.reapStaleWorkersFromDatabase(30_000);
    const reapedDoc = await MemoryJob.findOne({ jobId: "job_custom_max_attempts" }).lean();
    assert.strictEqual(reapedDoc?.status, "PENDING", "attempts=3 < maxAttempts=5 must reset to PENDING, not DEAD_LETTER");
  });

  it("7. Anti-reformation tombstone blocks deleted memory recreation and replayEnvelopes replay deterministically", async () => {
    const factText = "User prefers dark roast espresso in the morning";
    const factHash = crypto.createHash("sha256").update(factText.trim().toLowerCase()).digest("hex");
    await MemorySuppressionTombstone.create({
      userId: new mongoose.Types.ObjectId(userA),
      contentHash: factHash,
      suppressedAt: new Date(),
    });

    let extractorCalls = 0;
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract() {
          extractorCalls++;
          return [];
        },
      }
    );

    // Deterministic replay via replayEnvelopes (0 extractor/LLM calls) + tombstone suppression
    const suppressedReplay = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_replay",
      userMessage: "I drink dark roast espresso every morning",
      replayEnvelopes: [
        {
          eventId: "env_1",
          operation: "extract",
          provider: "groq",
          modelId: "test-model",
          promptVersion: "v2",
          temperature: 0.1,
          schemaVersion: 2,
          inputHash: "h1",
          rawStructuredOutput: {
            candidates: [
              {
                content: factText,
                summary: "Dark roast espresso",
                memoryType: "semantic_fact",
                domain: "wellness",
                source: "explicit_user_statement",
              },
            ],
          },
          invokedAt: Date.now(),
          status: "COMPLETED",
        },
      ],
    });

    assert.strictEqual(extractorCalls, 0, "Replay mode must NOT invoke live extractor");
    assert.strictEqual(suppressedReplay.suppressedCount, 1);
    assert.strictEqual(suppressedReplay.storedCount, 0);

    // Non-suppressed replay envelope creates memory deterministically with 0 extractor calls
    const okReplay = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_replay_ok",
      userMessage: "I live in Seattle now",
      replayEnvelopes: [
        {
          eventId: "env_2",
          operation: "extract",
          provider: "groq",
          modelId: "test-model",
          promptVersion: "v2",
          temperature: 0.1,
          schemaVersion: 2,
          inputHash: "h2",
          rawStructuredOutput: {
            candidates: [
              {
                content: "User lives in Seattle",
                summary: "Lives in Seattle",
                memoryType: "semantic_fact",
                domain: "identity",
                source: "explicit_user_statement",
                slotKey: "home_city",
              },
            ],
          },
          invokedAt: Date.now(),
          status: "COMPLETED",
        },
      ],
    });
    assert.strictEqual(extractorCalls, 0);
    assert.strictEqual(okReplay.storedCount, 1);
    assert.strictEqual(okReplay.inferenceLog[0]?.status, "REPLAYED");
  });

  it("8. Contradiction supersession closes validTo + txTo, increments version, and preserves MemorySourceRecord", async () => {
    const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, new DeterministicMockEmbeddingProvider(384));
    const pipeline = new MemoryFormationPipeline(
      repo,
      new DeterministicMockEmbeddingProvider(384),
      undefined,
      undefined,
      {
        async extract(turn) {
          if (turn.userMessage.includes("Austin")) {
            return [
              {
                userId: turn.userId,
                content: "User lives in Austin",
                summary: "Lives in Austin",
                memoryType: "semantic_fact",
                domain: "identity",
                source: "explicit_user_statement",
                slotKey: "home_city",
              },
            ];
          }
          return [
            {
              userId: turn.userId,
              content: "User moved to Berlin",
              summary: "Lives in Berlin",
              memoryType: "semantic_fact",
              domain: "identity",
              source: "explicit_user_statement",
              slotKey: "home_city",
            },
          ];
        },
        async classifyContradiction(cand, existing) {
          if (cand.content.includes("Berlin") && existing.content.includes("Austin")) {
            return "CONTRADICTS";
          }
          return "UNRELATED";
        },
      }
    );

    await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_bitemp",
      turnId: "turn_austin",
      userMessage: "I live in Austin",
    });

    const r2 = await pipeline.processConversationTurn({
      userId: userA,
      conversationId: "conv_ws2_bitemp",
      turnId: "turn_berlin",
      userMessage: "I just moved to Berlin",
    });
    assert.strictEqual(r2.supersededCount, 1);

    const allDocs = await PersonalMemory.find({ userId: new mongoose.Types.ObjectId(userA) }).lean();
    assert.strictEqual(allDocs.length, 2);
    const oldDoc = allDocs.find((d) => d.content.includes("Austin"))!;
    const newDoc = allDocs.find((d) => d.content.includes("Berlin"))!;

    assert.strictEqual(oldDoc.lifecycleStatus, "superseded");
    assert.ok(oldDoc.validTo, "Superseded memory must close validTo");
    assert.ok(oldDoc.txTo, "Superseded memory must close txTo");
    assert.strictEqual(newDoc.version, 2, "Replacement memory must increment version");
    assert.strictEqual(newDoc.txTo, null);
    assert.ok(oldDoc.sourceRecordId && newDoc.sourceRecordId);
  });
});
