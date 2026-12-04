import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { scrubSecrets } from "../memory/SecretScrubber";
import { EpistemicVerificationEngine } from "../memory/EpistemicVerificationEngine";
import { ContradictionResolver } from "../memory/ContradictionResolver";

function collectTsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe("Memory Core Tier 1-2 Unit & Contract Suite", () => {
  it("1. scrubSecrets deterministically redacts credentials, tokens, and PII", () => {
    const raw =
      "My Groq key is gsk_1234567890abcdefghijklmnop and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def";
    const result = scrubSecrets(raw);
    assert.ok(result.redactedCount >= 2);
    assert.ok(!result.scrubbed.includes("gsk_1234567890"));
    assert.ok(!result.scrubbed.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"));
    assert.ok(result.scrubbed.includes("[REDACTED"));
  });

  it("2. EpistemicVerificationEngine enforces ACCEPT, DEFER_UNVERIFIED, and REJECT gates", () => {
    const engine = EpistemicVerificationEngine.getInstance();

    const accepted = engine.verifyCandidate({
      userId: "u1",
      content: "I prefer working from 7am to 10am.",
      summary: "Morning deep work preference",
      source: "explicit_user_statement",
      domain: "productivity",
      memoryType: "semantic_fact",
      epistemicKind: "preference",
      confidence: 0.92,
      sourceQuote: "I prefer working from 7am to 10am.",
    });
    assert.equal(accepted.decision, "ACCEPT");

    const deferred = engine.verifyCandidate({
      userId: "u1",
      content: "Maybe likes jazz music in the evening",
      summary: "Possible jazz preference",
      source: "system_inference",
      domain: "general",
      memoryType: "semantic_fact",
      epistemicKind: "preference",
      confidence: 0.45,
      sourceQuote: "Yeah that track sounded nice",
    });
    assert.equal(deferred.decision, "DEFER_UNVERIFIED");

    const rejected = engine.verifyCandidate({
      userId: "u1",
      content: "hi",
      summary: "hi",
      source: "system_inference",
      domain: "general",
      memoryType: "episodic_event",
      confidence: 0.9,
      isTransient: true,
    });
    assert.equal(rejected.decision, "REJECT");
  });

  it("3. ContradictionResolver respects per-call classifier without mutating singleton state", () => {
    const resolver = new ContradictionResolver();
    assert.equal(resolver.hasCustomClassifier(), false);

    const res = resolver.resolve(
      {
        userId: "u1",
        content: "I live in London now.",
        summary: "Lives in London",
        source: "explicit_user_statement",
        domain: "identity",
        memoryType: "semantic_fact",
        slotKey: "home_city",
        epistemicKind: "fact",
        confidence: 0.95,
      },
      [
        {
          memory: {
            id: "mem_nyc",
            memoryId: "mem_nyc",
            userId: "u1",
            content: "I live in New York.",
            summary: "Lives in NYC",
            domain: "identity",
            memoryType: "semantic_fact",
            slotKey: "home_city",
            epistemicKind: "fact",
            source: "explicit_user_statement",
            epistemicSource: "explicit_user_statement",
            lifecycleStatus: "verified",
            confidence: 0.9,
            importance: 0.7,
            relatedEntityIds: [],
            validFrom: Date.now() - 86400_000,
            validTo: null,
            firstObservedAt: Date.now() - 86400_000,
            lastObservedAt: Date.now() - 86400_000,
            accessCount: 0,
            reinforcementCount: 0,
            isArchived: false,
            embeddingModel: "all-minilm-l6-v2",
          } as any,
          score: 0.9,
        },
      ],
      () => "CONTRADICTS"
    );

    assert.equal(res.action, "SUPERSEDED");
    assert.deepEqual(res.supersededMemoryIds, ["mem_nyc"]);
    assert.equal(resolver.hasCustomClassifier(), false);
  });

  it("4. Zero-Jargon Scan: Personal Memory Space UI contains no forbidden developer/ML jargon in user copy", () => {
    const repoRoot = path.resolve(__dirname, "../../../../");
    const uiFiles = [
      ...collectTsxFiles(path.join(repoRoot, "apps/web/app/memory")),
      ...collectTsxFiles(path.join(repoRoot, "apps/web/features/memory")),
    ];
    assert.ok(uiFiles.length >= 6, "Expected Personal Memory Space UI files to exist");

    const forbiddenTerms = [
      "embeddings",
      "vector database",
      "semantic index",
      "nodes and edges",
      "knowledge graph",
      "inference engine",
      "bitemporal",
      "slotkey",
      "quarantined",
      "defer_unverified",
      "sourceartifact",
      "personalmemory",
    ];

    for (const file of uiFiles) {
      const src = fs.readFileSync(file, "utf8");
      const textChunks = [
        ...(src.match(/>([^<>{}]+)</g) || []),
        ...(src.match(/placeholder="([^"]+)"/g) || []),
        ...(src.match(/aria-label="([^"]+)"/g) || []),
      ]
        .join(" ")
        .toLowerCase();

      for (const term of forbiddenTerms) {
        assert.ok(
          !textChunks.includes(term),
          `Forbidden developer jargon '${term}' found in user-visible UI text of ${path.relative(repoRoot, file)}`
        );
      }
    }
  });

  it("5. normalizeMemoryCapabilityParams normalizes uppercase domain & PREFERENCE memoryType for lifeos.memory.search", async () => {
    const { normalizeMemoryCapabilityParams } = await import(
      "../orchestration/kernel/InternalReadAdapters"
    );
    const { CapabilityRegistry } = await import(
      "../orchestration/capabilities/CapabilityRegistry"
    );

    const normalized = normalizeMemoryCapabilityParams("lifeos.memory.search", {
      query: "beverage preference",
      domain: "GENERAL",
      memoryType: "PREFERENCE",
      extraBogusField: "ignore_me",
    });

    assert.equal(normalized.query, "beverage preference");
    assert.equal(normalized.domain, "general");
    assert.equal(normalized.memoryType, undefined);
    assert.equal("extraBogusField" in normalized, false);

    const check = CapabilityRegistry.getInstance().validateParameters(
      "lifeos.memory.search",
      normalized
    );
    assert.equal(check.valid, true, check.reason);
  });

  it("6. GroundedResponseGenerator never leaks raw JSON-schema enum errors to end users", async () => {
    const { GroundedResponseGenerator } = await import(
      "../orchestration/grounding/GroundedResponseGenerator"
    );
    const gen = new GroundedResponseGenerator();
    const out = gen.generateResponse(
      {
        turnId: "t_1",
        schemaVersion: 2,
        userId: "u_1",
        conversationId: "c_1",
        timestamp: Date.now(),
        rawInput: "what is my beverage preference?",
        normalizedTimezone: "UTC",
        provenance: {} as any,
        primaryClassification: "INFORMATION_QUERY",
        ambiguityStatus: "UNAMBIGUOUS",
        operations: [],
        conversationalSummary: "Asking beverage preference",
      },
      [
        {
          actionId: "a_1",
          idempotencyKey: "k_1",
          actionType: "external_capability_action",
          status: "FAILED",
          success: false,
          timestamp: Date.now(),
          error:
            'Invalid value for "domain": "GENERAL" is not in allowed enum [productivity, health, wellness, identity, general]; Invalid value for "memoryType": "PREFERENCE" is not in allowed enum [semantic_fact, episodic_event]',
        },
      ]
    );

    assert.ok(!out.includes("allowed enum"));
    assert.ok(!out.includes("Invalid value for"));
    assert.ok(!out.includes("semantic_fact"));
  });

  it("7. Zero-Legacy-Red Scan: Memory UI and design tokens contain zero legacy crimson (#E8414A / #B42129)", () => {
    const repoRoot = path.resolve(__dirname, "../../../../");
    const targets = [
      ...collectTsxFiles(path.join(repoRoot, "apps/web/app/memory")),
      ...collectTsxFiles(path.join(repoRoot, "apps/web/features/memory")),
      path.join(repoRoot, "packages/design-system/tokens/colors.ts"),
    ];
    const forbiddenHex = ["#e8414a", "#b42129", "#d62c35", "232, 65, 74"];
    for (const file of targets) {
      const content = fs.readFileSync(file, "utf8").toLowerCase();
      for (const hex of forbiddenHex) {
        assert.ok(
          !content.includes(hex),
          `Legacy crimson '${hex}' found in ${path.relative(repoRoot, file)}`
        );
      }
    }
  });

  it("8. parseExtractionJson & cleanLLMResponse handle <think> blocks, unclosed <think>, prose wrappers, and trailing commas", async () => {
    const { parseExtractionJson } = await import("../memory/MemoryFormationPipeline");
    const { cleanLLMResponse } = await import("../shared/groq");

    assert.equal(cleanLLMResponse("<think>reasoning truncated without close"), "");

    const wrapped = `<think>thinking...</think>
Here is the JSON:
\`\`\`json
{
  "candidates": [
    {
      "content": "User is leading technical development of LifeOS.",
      "summary": "Leading LifeOS technical development",
      "memoryType": "semantic_fact",
      "domain": "productivity",
      "source": "explicit_user_statement",
      "entities": [{"name": "LifeOS", "kind": "project"}],
      "relationships": [{"from": "Me", "to": "LifeOS", "label": "technical development"}],
    },
  ]
}
\`\`\``;

    const parsed = parseExtractionJson(wrapped);
    assert.ok(parsed);
    assert.equal(parsed!.candidates.length, 1);
    assert.equal(parsed!.candidates[0].entities?.[0].kind, "project");
    assert.equal(parseExtractionJson("<think>truncated mid thought"), null);
  });

  it("9. normalizeMemoryCapabilityParams clamps limit/offset/minConfidence, coerces booleans, and strips invalid referenceTime", async () => {
    const { normalizeMemoryCapabilityParams } = await import(
      "../orchestration/kernel/InternalReadAdapters"
    );
    const { CapabilityRegistry } = await import(
      "../orchestration/capabilities/CapabilityRegistry"
    );

    const normalized = normalizeMemoryCapabilityParams("lifeos.memory.search", {
      limit: 99,
      offset: -5,
      minConfidence: 2.5,
      domain: "IDENTITY",
      includeStale: "true",
      referenceTime: "bad-date",
    });

    assert.equal(normalized.limit, 50);
    assert.equal(normalized.offset, 0);
    assert.equal(normalized.minConfidence, 1);
    assert.equal(normalized.domain, "identity");
    assert.equal(normalized.includeStale, true);
    assert.equal("referenceTime" in normalized, false);

    const check = CapabilityRegistry.getInstance().validateParameters(
      "lifeos.memory.search",
      normalized
    );
    assert.equal(check.valid, true, check.reason);

    const low = normalizeMemoryCapabilityParams("lifeos.memory.search", { limit: 0 });
    assert.equal(low.limit, 1);
    const strLimit = normalizeMemoryCapabilityParams("lifeos.memory.search", { limit: "50" });
    assert.equal(strLimit.limit, 50);
  });
});
