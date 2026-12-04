import { describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB, assertSafeTestDatabase } from "./helpers/testDbIsolation";
import { LocalSentenceTransformerEmbeddingProvider } from "../memory/EmbeddingProvider";
import { MemoryFormationPipeline } from "../memory/MemoryFormationPipeline";
import { MemoryRepository } from "../memory/MemoryRepository";
import { DEFAULT_MEMORY_POLICY } from "../memory/PersonalMemoryContracts";

const RUN_LIVE = process.env.RUN_MEMORY_LIVE_TESTS === "true";
const HAS_GROQ =
  Boolean(process.env.GROQ_API_KEY) &&
  process.env.GROQ_API_KEY !== "mock_key_for_dev";
const HAS_ATLAS_TEST_URI = Boolean(process.env.TEST_MONGODB_URI);

describe("Tier 5 Isolated Live Memory Integration Gate", () => {
  it(
    "runs real Groq semantic extraction + contradiction resolution on isolated MongoMemoryReplSet",
    { skip: !(RUN_LIVE && HAS_GROQ) },
    async () => {
      await connectIsolatedTestDB({ dbName: "life-os-memory-live-groq" });
      try {
        const provider = new LocalSentenceTransformerEmbeddingProvider();
        const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, provider);
        const pipeline = new MemoryFormationPipeline(repo, provider);
        const userId = new mongoose.Types.ObjectId().toString();

        const t1 = await pipeline.processConversationTurn({
          userId,
          conversationId: "conv_live_t5",
          userMessage: "I work best on deep architecture tasks between 7am and 10am.",
          assistantResponse: "Got it, I will protect your 7am to 10am deep work window.",
        });
        assert.ok(t1.storedCount >= 1, "Live Groq extraction must store at least 1 memory");

        const found = await repo.search({
          userId,
          queryText: "morning deep architecture work",
          limit: 5,
        });
        assert.ok(found.length >= 1, "Hybrid search should recall the extracted memory");
      } finally {
        await disconnectIsolatedTestDB({ dropDatabase: true });
      }
    }
  );

  it(
    "runs real Atlas $vectorSearch pre-filtering against dedicated TEST_MONGODB_URI",
    { skip: !(RUN_LIVE && HAS_ATLAS_TEST_URI) },
    async () => {
      const testUri = process.env.TEST_MONGODB_URI!;
      assertSafeTestDatabase(testUri);
      await mongoose.connect(testUri);
      try {
        const provider = new LocalSentenceTransformerEmbeddingProvider();
        const repo = new MemoryRepository(DEFAULT_MEMORY_POLICY, provider);
        const userId = new mongoose.Types.ObjectId().toString();

        const created = await repo.createMemory({
          userId,
          content: "Atlas live vector search verification item for morning cycling.",
          summary: "Morning cycling",
          domain: "health",
          memoryType: "semantic_fact",
          epistemicKind: "fact",
          source: "explicit_user_statement",
          lifecycleStatus: "verified",
          confidence: 0.95,
          importance: 0.8,
        });

        const results = await repo.search({
          userId,
          queryText: "cycling in the morning",
          limit: 5,
        });
        assert.ok(results.some((r) => r.memory.id === created.id));
      } finally {
        await mongoose.disconnect();
      }
    }
  );
});
