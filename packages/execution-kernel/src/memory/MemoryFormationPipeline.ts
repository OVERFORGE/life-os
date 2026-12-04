import * as crypto from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import {
  PersonalMemoryRecord,
  MemoryDomain,
  MemoryType,
  MemoryInferenceEnvelope,
} from "./PersonalMemoryContracts";
import type { MemoryTurnSignals } from "../orchestration/contracts/SemanticTurnContracts";
import { scrubSecrets } from "./SecretScrubber";
import {
  EpistemicVerificationEngine,
  CandidateMemory,
  VerificationAssessment,
} from "./EpistemicVerificationEngine";
import {
  ContradictionResolver,
  ContradictionResolution,
  ContradictionDecision,
} from "./ContradictionResolver";
import { MemoryRepository } from "./MemoryRepository";
import { EmbeddingProviderRegistry, IEmbeddingProvider } from "./EmbeddingProvider";
import { cleanLLMResponse } from "../shared/groq";
import { resolveGroqModel, DEFAULT_GROQ_MODEL } from "../shared/modelRegistry";
import { generateId } from "../shared/ids";

export interface ConversationTurnInput {
  userId: string;
  userMessage: string;
  assistantResponse?: string;
  conversationId?: string;
  turnId?: string;
  requestId?: string;
  sourceJobId?: string;
  domainHint?: MemoryDomain;
  incognito?: boolean;
  occurredAt?: number;
  replayEnvelopes?: MemoryInferenceEnvelope[];
  semanticTurnMeta?: {
    primaryClassification?: string;
    operationsCount?: number;
    hasOperations?: boolean;
    memorySignals?: MemoryTurnSignals;
  };
  explicitMemory?: {
    content: string;
    summary?: string;
    domain?: MemoryDomain;
    memoryType?: MemoryType;
  };
}

export interface IMemorySemanticExtractor {
  extract(turn: ConversationTurnInput): Promise<CandidateMemory[]>;
  classifyContradiction?(
    candidate: CandidateMemory,
    existing: PersonalMemoryRecord
  ): Promise<ContradictionDecision>;
}

const ExtractedCandidateSchema = z.object({
  content: z.string().min(5).max(800),
  summary: z.string().min(3).max(200),
  memoryType: z.enum([
    "semantic_fact",
    "episodic_event",
    "behavioral_pattern",
    "goal_intelligence",
    "incident",
    "intervention",
  ]),
  domain: z.enum(["productivity", "health", "wellness", "identity", "general"]),
  source: z
    .enum([
      "explicit_user_statement",
      "behavioral_telemetry",
      "system_inference",
      "user_reflection",
    ])
    .default("explicit_user_statement"),
  confidence: z.number().min(0).max(1).nullish(),
  importance: z.number().min(0).max(1).nullish(),
  slotKey: z.string().min(2).max(80).nullish(),
  validFrom: z.string().nullish(),
  validTo: z.string().nullish(),
  epistemicKind: z
    .enum(["fact", "preference", "episode", "pattern", "decision", "constraint", "goal_context"])
    .nullish(),
  privacyTier: z.enum(["normal", "sensitive", "private_local_only"]).nullish(),
  occurredStart: z.string().nullish(),
  occurredEnd: z.string().nullish(),
  timePrecision: z
    .enum(["exact", "day", "month", "year", "approximate", "timeless"])
    .nullish(),
  sourceQuote: z.string().max(400).nullish(),
  topicTags: z.array(z.string().max(50)).max(12).nullish(),
  entities: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        kind: z.enum(["person", "project", "goal", "place", "topic", "skill", "org"]),
        relationLabel: z.string().max(120).nullish(),
        aliases: z.array(z.string().min(1).max(120)).max(8).nullish(),
      })
    )
    .max(20)
    .nullish(),
  relationships: z
    .array(
      z.object({
        from: z.string().min(1).max(120),
        to: z.string().min(1).max(120),
        label: z.string().min(1).max(120),
        relationType: z.string().max(60).nullish(),
      })
    )
    .max(30)
    .nullish(),
  isTransient: z.boolean().nullish(),
});

const SemanticEntityMergeSchema = z.object({
  sourceName: z.string().min(1).max(120),
  targetName: z.string().min(1).max(120),
});

const SemanticGraphLinkSchema = z.object({
  from: z.string().min(1).max(120),
  to: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  relationType: z.string().max(60).nullish(),
});

const ExtractedMemoryBatchSchema = z.object({
  candidates: z.array(ExtractedCandidateSchema).max(15),
  entityMerges: z.array(SemanticEntityMergeSchema).max(12).nullish(),
  graphLinks: z.array(SemanticGraphLinkSchema).max(20).nullish(),
});

interface SemanticGraphOps {
  entityMerges: Array<z.infer<typeof SemanticEntityMergeSchema>>;
  graphLinks: Array<z.infer<typeof SemanticGraphLinkSchema>>;
}

/**
 * Deterministically extracts and schema-validates the structured JSON batch
 * from an LLM memory-extraction response (handling <think> blocks, prose wrappers,
 * markdown fences, and trailing commas).
 */
export function parseExtractionJson(
  raw: string
): z.infer<typeof ExtractedMemoryBatchSchema> | null {
  const cleaned = cleanLLMResponse(String(raw || ""));
  if (!cleaned) return null;

  const firstBrace = cleaned.indexOf("{");
  if (firstBrace === -1) return null;

  // Walk balanced braces starting from each top-level '{' until valid schema match
  let start = firstBrace;
  while (start !== -1 && start < cleaned.length) {
    let depth = 0;
    let inString = false;
    let escape = false;
    let end = -1;

    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
    }

    if (end !== -1) {
      const slice = cleaned
        .slice(start, end + 1)
        .replace(/,\s*([}\]])/g, "$1");
      try {
        const parsedJson = JSON.parse(slice);
        return ExtractedMemoryBatchSchema.parse(parsedJson);
      } catch {
        // Try next '{' if this object was not the candidates envelope
      }
    }
    start = cleaned.indexOf("{", start + 1);
  }

  return null;
}

function sha256Content(text: string): string {
  return crypto
    .createHash("sha256")
    .update((text || "").trim().toLowerCase())
    .digest("hex");
}

function sha256Exact(text: string): string {
  return crypto.createHash("sha256").update(text || "").digest("hex");
}

export interface MemoryFormationResult {
  candidateCount: number;
  storedCount: number;
  reinforcedCount: number;
  supersededCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  suppressedCount: number;
  sourceRecordId?: string;
  inferenceLog: MemoryInferenceEnvelope[];
  auditTrail: Array<{
    candidate: CandidateMemory;
    assessment: VerificationAssessment;
    resolution?: ContradictionResolution;
    storedId?: string;
  }>;
}

export interface PinnedRetrievedMemory {
  id: string;
  memoryVersion: number;
  content: string;
  summary: string;
  domain: MemoryDomain;
  similarityScore: number;
  recencyScore: number;
  finalScore: number;
  score: number;
  ranking: number;
  embeddingModel: string;
  embeddingVersion: number;
}

export interface MemoryRetrievalSnapshot {
  snapshotId: string;
  userId: string;
  query: string;
  retrievedMemoryIds: string[];
  retrievedMemories: PinnedRetrievedMemory[];
  timestamp: number;
  policyVersion: string;
  projectionVersion: string;
  filterConfig?: {
    domain?: MemoryDomain;
    limit?: number;
    minConfidence?: number;
  };
}

/**
 * MemoryFormationPipeline
 * 
 * Central orchestration for transforming user interactions and system telemetry
 * into verified, long-term personal memories.
 * 
 * Enforces:
 * - Deterministic epistemic verification before any persistence.
 * - Noise rejection (Invariant 1).
 * - Deduplication and reinforcement (Invariant 2).
 * - Contradiction detection and temporal supersession (Invariant 3).
 * - Strict tenant isolation (Invariant 6).
 * - System inference non-sovereignty (Invariant 9).
 */
export class MemoryFormationPipeline {
  private static instance: MemoryFormationPipeline;
  private verificationEngine: EpistemicVerificationEngine;
  private contradictionResolver: ContradictionResolver;
  private repository: MemoryRepository;
  private embeddingProvider: IEmbeddingProvider;
  private semanticExtractor?: IMemorySemanticExtractor;

  // Snapshot cache for deterministic replay
  private pinnedSnapshots: Map<string, MemoryRetrievalSnapshot> = new Map();

  constructor(
    repository?: MemoryRepository,
    embeddingProvider?: IEmbeddingProvider,
    verificationEngine?: EpistemicVerificationEngine,
    contradictionResolver?: ContradictionResolver,
    semanticExtractor?: IMemorySemanticExtractor
  ) {
    this.repository = repository || MemoryRepository.getInstance();
    this.embeddingProvider =
      embeddingProvider || EmbeddingProviderRegistry.getInstance().getProvider();
    this.verificationEngine = verificationEngine || EpistemicVerificationEngine.getInstance();
    this.contradictionResolver = contradictionResolver || ContradictionResolver.getInstance();
    this.semanticExtractor = semanticExtractor;
  }

  static getInstance(): MemoryFormationPipeline {
    if (!MemoryFormationPipeline.instance) {
      MemoryFormationPipeline.instance = new MemoryFormationPipeline();
    }
    return MemoryFormationPipeline.instance;
  }

  setSemanticExtractor(extractor?: IMemorySemanticExtractor): void {
    this.semanticExtractor = extractor;
  }

  private evictUserWorldCache(userId: string): void {
    try {
      const { WorldModelBridge } = require("../worldv2/WorldModelBridge");
      WorldModelBridge.getInstance().evictUserCache(userId);
    } catch {
      // Non-blocking if WorldModelBridge is not initialized
    }
  }

  /**
   * Processes a complete conversation turn, extracting candidates semantically
   * and forming/reinforcing/superseding memories.
   */
  async processConversationTurn(turn: ConversationTurnInput): Promise<MemoryFormationResult> {
    const inferenceLog: MemoryInferenceEnvelope[] = [];
    const result: MemoryFormationResult = {
      candidateCount: 0,
      storedCount: 0,
      reinforcedCount: 0,
      supersededCount: 0,
      rejectedCount: 0,
      quarantinedCount: 0,
      suppressedCount: 0,
      inferenceLog,
      auditTrail: [],
    };

    if (turn.incognito === true) {
      return result;
    }

    const scrubbedTurn: ConversationTurnInput = {
      ...turn,
      userMessage: scrubSecrets(turn.userMessage).scrubbed,
      assistantResponse: turn.assistantResponse
        ? scrubSecrets(turn.assistantResponse).scrubbed
        : turn.assistantResponse,
      explicitMemory: turn.explicitMemory
        ? {
          ...turn.explicitMemory,
          content: scrubSecrets(turn.explicitMemory.content).scrubbed,
          summary: turn.explicitMemory.summary
            ? scrubSecrets(turn.explicitMemory.summary).scrubbed
            : undefined,
        }
        : undefined,
    };

    // Structured SemanticTurn metadata gating (zero regexes / keyword lists)
    if (!scrubbedTurn.explicitMemory) {
      const signals = scrubbedTurn.semanticTurnMeta?.memorySignals;
      if (signals) {
        if (signals.isTransientOnly && !signals.containsPersonalContext) {
          return result;
        }
      } else if (
        scrubbedTurn.semanticTurnMeta?.primaryClassification === "CASUAL_DIALOGUE" &&
        (scrubbedTurn.semanticTurnMeta.operationsCount ?? 0) === 0
      ) {
        return result;
      }
    }

    const graphOpsCollector: SemanticGraphOps = {
      entityMerges: [],
      graphLinks: [],
    };
    const candidates = await this.extractCandidates(
      scrubbedTurn,
      inferenceLog,
      graphOpsCollector
    );
    result.candidateCount = candidates.length;
    const hasGraphOps =
      graphOpsCollector.entityMerges.length > 0 ||
      graphOpsCollector.graphLinks.length > 0;
    if (candidates.length === 0 && !hasGraphOps) {
      return result;
    }

    const observedAt = Date.now();
    const occurredAtMs = scrubbedTurn.occurredAt ?? observedAt;
    const isDbConnected = Boolean(mongoose.connection && mongoose.connection.readyState === 1);

    // Archive immutable MemorySourceRecord when DB is connected
    let sourceRecordId: string | undefined;
    if (isDbConnected) {
      try {
        const { MemorySourceRecord } = await import("@/server/db/models/MemorySourceRecord");
        const sourceRefId =
          scrubbedTurn.turnId ||
          scrubbedTurn.requestId ||
          scrubbedTurn.sourceJobId ||
          generateId("src_ref");
        const tenantUserId = mongoose.Types.ObjectId.isValid(scrubbedTurn.userId)
          ? new mongoose.Types.ObjectId(scrubbedTurn.userId)
          : scrubbedTurn.userId;
        const excerpt = scrubbedTurn.explicitMemory
          ? scrubbedTurn.explicitMemory.content
          : scrubbedTurn.userMessage;
        const srcHash = sha256Content(excerpt);
        const existingSrc = await MemorySourceRecord.findOne({
          userId: tenantUserId,
          sourceKind: scrubbedTurn.explicitMemory ? "explicit_api" : "conversation_turn",
          sourceRefId,
          contentHash: srcHash,
        }).lean();

        if (existingSrc) {
          sourceRecordId = existingSrc.sourceRecordId;
        } else {
          const newSourceId = generateId("msrc");
          await MemorySourceRecord.create({
            sourceRecordId: newSourceId,
            userId: tenantUserId,
            sourceKind: scrubbedTurn.explicitMemory ? "explicit_api" : "conversation_turn",
            sourceRefId,
            conversationId: scrubbedTurn.conversationId,
            excerpt,
            occurredAt: new Date(occurredAtMs),
            learnedAt: new Date(observedAt),
            privacyTier:
              scrubbedTurn.semanticTurnMeta?.memorySignals?.suggestedSensitivity === "sensitive"
                ? "sensitive"
                : "normal",
            contentHash: srcHash,
          });
          sourceRecordId = newSourceId;
        }
        result.sourceRecordId = sourceRecordId;
      } catch (srcErr) {
        console.warn("[MEMORY_PIPELINE] MemorySourceRecord archival warning:", srcErr);
      }
    }

    let mutatedAny = false;

    for (const rawCandidate of candidates) {
      const candidate: CandidateMemory = {
        ...rawCandidate,
        content: scrubSecrets(rawCandidate.content).scrubbed,
        summary: scrubSecrets(rawCandidate.summary).scrubbed,
        sourceQuote: scrubSecrets(
          rawCandidate.sourceQuote || scrubbedTurn.userMessage.slice(0, 300)
        ).scrubbed,
        suggestedSensitivity:
          rawCandidate.suggestedSensitivity ||
          scrubbedTurn.semanticTurnMeta?.memorySignals?.suggestedSensitivity,
        provenance: {
          ...(rawCandidate.provenance || {}),
          conversationId: scrubbedTurn.conversationId,
          ...(scrubbedTurn.turnId ? { turnId: scrubbedTurn.turnId } : {}),
          ...(scrubbedTurn.requestId ? { requestId: scrubbedTurn.requestId } : {}),
          observedAt,
        },
      };

      const contentHash = sha256Content(candidate.content);

      // Anti-reformation check against MemorySuppressionTombstone
      if (isDbConnected) {
        try {
          const { MemorySuppressionTombstone } = await import(
            "@/server/db/models/MemorySuppressionTombstone"
          );
          const tenantUserId = mongoose.Types.ObjectId.isValid(candidate.userId)
            ? new mongoose.Types.ObjectId(candidate.userId)
            : candidate.userId;
          const suppressed = await MemorySuppressionTombstone.exists({
            userId: tenantUserId,
            contentHash,
          });
          if (suppressed) {
            result.suppressedCount++;
            result.rejectedCount++;
            result.auditTrail.push({
              candidate,
              assessment: {
                shouldStore: false,
                decision: "REJECT",
                confidence: 0,
                importance: 0,
                isTransient: false,
                rejectionReason: "Suppressed by user deletion tombstone",
              },
            });
            continue;
          }
        } catch (tombErr) {
          console.warn("[MEMORY_PIPELINE] Tombstone check warning:", tombErr);
        }
      }

      // 1. Epistemic Verification
      const assessment = this.verificationEngine.verifyCandidate(candidate);

      if (!assessment.shouldStore) {
        result.rejectedCount++;
        result.auditTrail.push({
          candidate,
          assessment,
        });
        continue;
      }

      // Quarantine path: DEFER_UNVERIFIED stores as quarantined and never supersedes verified memories
      if (assessment.decision === "DEFER_UNVERIFIED") {
        let qEmbed: number[] | undefined;
        if (process.env.LIFEOS_DISABLE_EMBEDDINGS !== "true") {
          try {
            qEmbed = await this.embeddingProvider.generateEmbedding(candidate.content);
          } catch {
            qEmbed = undefined;
          }
        }
        const quarantined = await this.repository.createMemory({
          userId: candidate.userId,
          content: candidate.content,
          summary: candidate.summary,
          memoryType: candidate.memoryType,
          domain: candidate.domain,
          source: candidate.source,
          confidence: candidate.confidence ?? assessment.confidence,
          importance: candidate.importance ?? assessment.importance,
          relatedEntityIds: candidate.relatedEntityIds,
          provenance: candidate.provenance,
          embedding: qEmbed,
          embeddingModel: this.embeddingProvider.modelName,
          embeddingVersion: this.embeddingProvider.modelVersion,
          validFrom: candidate.validFrom ?? occurredAtMs,
          validTo: candidate.validTo ?? null,
          lifecycleStatus: "quarantined",
          epistemicKind: candidate.epistemicKind ?? "fact",
          privacyTier:
            candidate.privacyTier ||
            (candidate.suggestedSensitivity === "sensitive" ? "sensitive" : "normal"),
          occurredStart: candidate.occurredStart ?? occurredAtMs,
          occurredEnd: candidate.occurredEnd ?? null,
          timePrecision: candidate.timePrecision ?? "exact",
          learnedAt: observedAt,
          txFrom: observedAt,
          txTo: null,
          sourceRecordId,
          sourceQuote: candidate.sourceQuote,
          sourceStatus: "intact",
          topicTags: candidate.topicTags ?? [],
          entityIds: candidate.entityIds ?? [],
          version: 1,
          schemaVersion: 2,
          sourceJobId: scrubbedTurn.sourceJobId,
          contentHash,
          slotKey: candidate.slotKey,
        });
        mutatedAny = true;
        result.quarantinedCount++;
        result.storedCount++;
        result.auditTrail.push({
          candidate,
          assessment,
          storedId: quarantined.id,
        });
        continue;
      }

      // 2. Generate Embedding non-blockingly (degrades cleanly to lexical matching if unavailable)
      let embedding: number[] | undefined = undefined;
      if (process.env.LIFEOS_DISABLE_EMBEDDINGS !== "true") {
        try {
          embedding = await this.embeddingProvider.generateEmbedding(candidate.content);
        } catch (embedErr: any) {
          console.warn("[MEMORY_PIPELINE] Embedding generation degraded to lexical search:", embedErr?.message || embedErr);
          embedding = undefined;
        }
      }

      // 3. Query existing related memories (vector + lexical hybrid fallback) for contradiction/duplicate check
      const nearest = embedding
        ? await this.repository.findVectorNearest(candidate.userId, embedding, 8, 0.20)
        : (
          await this.repository.search({
            userId: candidate.userId,
            queryText: candidate.content,
            limit: 8,
          })
        ).map((r) => ({ memory: r.memory, similarityScore: r.similarityScore }));

      // Resolve extracted people/projects/places into MemoryEntityModel + bitemporal MemoryEdgeModel
      let resolvedEdgeIds: string[] = [];
      if (
        (candidate.entities?.length || candidate.relationships?.length) &&
        mongoose.connection &&
        mongoose.connection.readyState === 1
      ) {
        const resolvedGraph = await this.resolveCandidateEntities(
          candidate,
          sourceRecordId,
          occurredAtMs
        );
        if (resolvedGraph.entityIds.length > 0) {
          candidate.entityIds = Array.from(
            new Set([...(candidate.entityIds || []), ...resolvedGraph.entityIds])
          );
        }
        resolvedEdgeIds = resolvedGraph.edgeIds;
      }

      // Evaluate semantic contradiction verdicts (replay envelope -> injected extractor -> production Groq classifier)
      const verdictMap = new Map<string, ContradictionDecision>();
      const hasGroqKey =
        Boolean(process.env.GROQ_API_KEY) && process.env.GROQ_API_KEY !== "mock_key_for_dev";
      const replayClassifyEnvelopes = (scrubbedTurn.replayEnvelopes || []).filter(
        (e) => e.operation === "classify_contradiction"
      );

      if (replayClassifyEnvelopes.length > 0) {
        for (const n of nearest) {
          const pairHash = sha256Exact(`${candidate.content}:::${n.memory.id}:::${n.memory.content}`);
          const matchedEnv = replayClassifyEnvelopes.find((e) => e.inputHash === pairHash);
          if (matchedEnv && matchedEnv.rawStructuredOutput && typeof matchedEnv.rawStructuredOutput === "object") {
            const verdict = (matchedEnv.rawStructuredOutput as any).verdict as ContradictionDecision;
            if (verdict) {
              verdictMap.set(n.memory.id, verdict);
              inferenceLog.push({ ...matchedEnv, status: "REPLAYED" });
            }
          }
        }
      } else if (this.semanticExtractor?.classifyContradiction) {
        for (const n of nearest) {
          const verdict = await this.semanticExtractor.classifyContradiction(candidate, n.memory);
          verdictMap.set(n.memory.id, verdict);
          inferenceLog.push({
            eventId: generateId("env"),
            operation: "classify_contradiction",
            provider: "custom_extractor",
            modelId: "injected",
            promptVersion: "v2",
            temperature: 0,
            schemaVersion: 2,
            inputHash: sha256Exact(`${candidate.content}:::${n.memory.id}:::${n.memory.content}`),
            rawStructuredOutput: { verdict },
            invokedAt: Date.now(),
            status: "COMPLETED",
          });
        }
      } else if (!this.contradictionResolver.hasCustomClassifier() && hasGroqKey && nearest.length > 0) {
        for (const n of nearest.slice(0, 5)) {
          if (n.similarityScore < 0.35) continue;
          const pairHash = sha256Exact(`${candidate.content}:::${n.memory.id}:::${n.memory.content}`);
          try {
            const { invokeLifeOSChat } = await import("../shared/langchain/LifeOSChatModel");
            const modelId = resolveGroqModel();
            const rawVerdict = await invokeLifeOSChat({
              messages: [
                {
                  role: "user",
                  content: `Compare these two personal memory statements for the same user and classify their relationship.
Existing memory: ${JSON.stringify(n.memory.content)}
New candidate: ${JSON.stringify(candidate.content)}
Return STRICT JSON ONLY: {"verdict": "CONTRADICTS" | "DISPUTED" | "CORROBORATES" | "UNRELATED", "reason": "short reason"}`,
                },
              ],
              model: modelId,
              temperature: 0.0,
              maxTokens: 160,
            });
            const cleaned = cleanLLMResponse(rawVerdict);
            const match = cleaned.match(/\{[\s\S]*\}/);
            if (match) {
              const parsed = JSON.parse(match[0]);
              const verdict = parsed.verdict;
              if (
                verdict === "CONTRADICTS" ||
                verdict === "DISPUTED" ||
                verdict === "CORROBORATES" ||
                verdict === "UNRELATED"
              ) {
                verdictMap.set(n.memory.id, verdict);
                inferenceLog.push({
                  eventId: generateId("env"),
                  operation: "classify_contradiction",
                  provider: "groq",
                  modelId,
                  promptVersion: "v2",
                  temperature: 0,
                  schemaVersion: 2,
                  inputHash: pairHash,
                  rawStructuredOutput: parsed,
                  invokedAt: Date.now(),
                  status: "COMPLETED",
                });
              }
            }
          } catch (classifyErr) {
            console.warn("[MEMORY_PIPELINE] Contradiction LLM classifier warning:", classifyErr);
          }
        }
      }

      const perCallClassifier =
        verdictMap.size > 0
          ? (_cand: CandidateMemory, existing: PersonalMemoryRecord) =>
            verdictMap.get(existing.id) ?? "UNRELATED"
          : undefined;

      // 4. Resolve Contradictions, Disputes & Duplicates (never mutates shared resolver state)
      const resolution = this.contradictionResolver.resolve(
        candidate,
        nearest.map((n: { memory: PersonalMemoryRecord; similarityScore: number }) => ({
          memory: n.memory,
          score: n.similarityScore,
        })),
        perCallClassifier
      );

      switch (resolution.action) {
        case "REINFORCED": {
          if (resolution.targetMemoryId) {
            await this.repository.reinforceMemory(
              candidate.userId,
              resolution.targetMemoryId,
              resolution.updatedConfidence
            );
            mutatedAny = true;
            result.reinforcedCount++;
            result.auditTrail.push({
              candidate,
              assessment,
              resolution,
              storedId: resolution.targetMemoryId,
            });
            await this.attachMemoryToEdges(
              candidate.userId,
              resolution.targetMemoryId,
              resolvedEdgeIds
            );
          }
          break;
        }

        case "SUPERSEDED": {
          const priorSuperseded = resolution.supersededMemoryIds?.length
            ? nearest.find((n) => resolution.supersededMemoryIds!.includes(n.memory.id))?.memory
            : undefined;
          const nextVersion = (priorSuperseded?.version ?? 1) + 1;
          const created = await this.repository.createMemory({
            userId: candidate.userId,
            content: candidate.content,
            summary: candidate.summary,
            memoryType: candidate.memoryType,
            domain: candidate.domain,
            source: candidate.source,
            confidence: candidate.confidence ?? assessment.confidence,
            importance: candidate.importance ?? assessment.importance,
            relatedEntityIds: candidate.relatedEntityIds,
            provenance: candidate.provenance,
            embedding,
            embeddingModel: this.embeddingProvider.modelName,
            embeddingVersion: this.embeddingProvider.modelVersion,
            validFrom: candidate.validFrom ?? occurredAtMs,
            validTo: candidate.validTo ?? null,
            epistemicKind: candidate.epistemicKind ?? "fact",
            privacyTier: candidate.privacyTier ?? "normal",
            occurredStart: candidate.occurredStart ?? occurredAtMs,
            occurredEnd: candidate.occurredEnd ?? null,
            timePrecision: candidate.timePrecision ?? "exact",
            learnedAt: observedAt,
            txFrom: observedAt,
            txTo: null,
            sourceRecordId,
            sourceQuote: candidate.sourceQuote,
            sourceStatus: "intact",
            topicTags: candidate.topicTags ?? [],
            entityIds: candidate.entityIds ?? [],
            version: nextVersion,
            schemaVersion: 2,
            sourceJobId: scrubbedTurn.sourceJobId,
            contentHash,
            slotKey: candidate.slotKey,
          });
          if (resolution.supersededMemoryIds) {
            for (const supId of resolution.supersededMemoryIds) {
              await this.repository.supersedeMemory(candidate.userId, supId, created.id, observedAt);
            }
          }
          mutatedAny = true;
          result.supersededCount++;
          result.storedCount++;
          result.auditTrail.push({
            candidate,
            assessment,
            resolution,
            storedId: created.id,
          });
          await this.attachMemoryToEdges(candidate.userId, created.id, resolvedEdgeIds);
          break;
        }

        case "DISPUTED": {
          const conflictIds = resolution.disputedMemoryIds || [];
          const created = await this.repository.createMemory({
            userId: candidate.userId,
            content: candidate.content,
            summary: candidate.summary,
            memoryType: candidate.memoryType,
            domain: candidate.domain,
            source: candidate.source,
            confidence: candidate.confidence ?? assessment.confidence,
            importance: candidate.importance ?? assessment.importance,
            relatedEntityIds: candidate.relatedEntityIds,
            provenance: candidate.provenance,
            embedding,
            embeddingModel: this.embeddingProvider.modelName,
            embeddingVersion: this.embeddingProvider.modelVersion,
            validFrom: candidate.validFrom ?? occurredAtMs,
            validTo: candidate.validTo ?? null,
            lifecycleStatus: "disputed",
            epistemicKind: candidate.epistemicKind ?? "fact",
            privacyTier: candidate.privacyTier ?? "normal",
            occurredStart: candidate.occurredStart ?? occurredAtMs,
            occurredEnd: candidate.occurredEnd ?? null,
            timePrecision: candidate.timePrecision ?? "exact",
            learnedAt: observedAt,
            txFrom: observedAt,
            txTo: null,
            sourceRecordId,
            sourceQuote: candidate.sourceQuote,
            sourceStatus: "intact",
            topicTags: candidate.topicTags ?? [],
            entityIds: candidate.entityIds ?? [],
            version: 1,
            schemaVersion: 2,
            sourceJobId: scrubbedTurn.sourceJobId,
            contentHash,
            slotKey: candidate.slotKey,
            disputedWithMemoryIds: conflictIds,
          });
          for (const cid of conflictIds) {
            await this.repository.markDisputed(candidate.userId, cid, [created.id]);
          }
          mutatedAny = true;
          result.storedCount++;
          result.auditTrail.push({
            candidate,
            assessment,
            resolution,
            storedId: created.id,
          });
          await this.attachMemoryToEdges(candidate.userId, created.id, resolvedEdgeIds);
          break;
        }

        case "REJECTED_CONTRADICTION": {
          result.rejectedCount++;
          result.auditTrail.push({
            candidate,
            assessment,
            resolution,
          });
          break;
        }

        case "NEW":
        default: {
          const created = await this.repository.createMemory({
            userId: candidate.userId,
            content: candidate.content,
            summary: candidate.summary,
            memoryType: candidate.memoryType,
            domain: candidate.domain,
            source: candidate.source,
            confidence: candidate.confidence ?? assessment.confidence,
            importance: candidate.importance ?? assessment.importance,
            relatedEntityIds: candidate.relatedEntityIds,
            provenance: candidate.provenance,
            embedding,
            embeddingModel: this.embeddingProvider.modelName,
            embeddingVersion: this.embeddingProvider.modelVersion,
            validFrom: candidate.validFrom ?? occurredAtMs,
            validTo: candidate.validTo ?? null,
            epistemicKind: candidate.epistemicKind ?? "fact",
            privacyTier: candidate.privacyTier ?? "normal",
            occurredStart: candidate.occurredStart ?? occurredAtMs,
            occurredEnd: candidate.occurredEnd ?? null,
            timePrecision: candidate.timePrecision ?? "exact",
            learnedAt: observedAt,
            txFrom: observedAt,
            txTo: null,
            sourceRecordId,
            sourceQuote: candidate.sourceQuote,
            sourceStatus: "intact",
            topicTags: candidate.topicTags ?? [],
            entityIds: candidate.entityIds ?? [],
            version: 1,
            schemaVersion: 2,
            sourceJobId: scrubbedTurn.sourceJobId,
            contentHash,
            slotKey: candidate.slotKey,
          });
          mutatedAny = true;
          result.storedCount++;
          result.auditTrail.push({
            candidate,
            assessment,
            resolution,
            storedId: created.id,
          });
          await this.attachMemoryToEdges(candidate.userId, created.id, resolvedEdgeIds);
          break;
        }
      }
    }

    if (hasGraphOps && isDbConnected) {
      const applied = await this.applySemanticGraphOps(
        scrubbedTurn.userId,
        graphOpsCollector,
        sourceRecordId,
        occurredAtMs
      );
      if (applied) {
        mutatedAny = true;
      }
    }

    if (mutatedAny) {
      this.evictUserWorldCache(scrubbedTurn.userId);
    }

    return result;
  }

  /**
   * Extracts structured personal memory candidates semantically via configured LLM extractor,
   * deterministic replay envelope, or explicit structured API input. Zero English regexes.
   */
  private async extractCandidates(
    turn: ConversationTurnInput,
    inferenceLog: MemoryInferenceEnvelope[],
    graphOpsCollector?: SemanticGraphOps
  ): Promise<CandidateMemory[]> {
    if (turn.explicitMemory && turn.explicitMemory.content.trim().length > 0) {
      const em = turn.explicitMemory;
      const content = em.content.trim();
      return [
        {
          userId: turn.userId,
          content,
          summary: em.summary?.trim() || (content.length > 80 ? `${content.slice(0, 77)}...` : content),
          source: "explicit_user_statement",
          domain: em.domain || turn.domainHint || "general",
          memoryType: em.memoryType || "semantic_fact",
          sourceQuote: content.slice(0, 300),
          provenance: { conversationId: turn.conversationId },
        },
      ];
    }

    const replayExtract = (turn.replayEnvelopes || []).find((e) => e.operation === "extract");
    if (replayExtract) {
      inferenceLog.push({ ...replayExtract, status: "REPLAYED" });
      const rawOutput = replayExtract.rawStructuredOutput as any;
      if (Array.isArray(rawOutput?.candidates)) {
        const parsed = ExtractedMemoryBatchSchema.parse(rawOutput);
        if (graphOpsCollector) {
          if (parsed.entityMerges?.length) graphOpsCollector.entityMerges.push(...parsed.entityMerges);
          if (parsed.graphLinks?.length) graphOpsCollector.graphLinks.push(...parsed.graphLinks);
        }
        return this.mapParsedCandidates(parsed.candidates, turn);
      }
      if (Array.isArray(rawOutput)) {
        return rawOutput as CandidateMemory[];
      }
      return [];
    }

    if (this.semanticExtractor) {
      const extracted = await this.semanticExtractor.extract(turn);
      inferenceLog.push({
        eventId: generateId("env"),
        operation: "extract",
        provider: "custom_extractor",
        modelId: "injected",
        promptVersion: "v2",
        temperature: 0,
        schemaVersion: 2,
        inputHash: sha256Exact(`${turn.userMessage}:::${turn.assistantResponse || ""}`),
        rawStructuredOutput: extracted,
        invokedAt: Date.now(),
        status: "COMPLETED",
      });
      return extracted;
    }

    const hasGroqKey =
      Boolean(process.env.GROQ_API_KEY) && process.env.GROQ_API_KEY !== "mock_key_for_dev";
    if (!hasGroqKey) {
      // Offline / no-key unit mode without an injected extractor: return no fabricated memories
      return [];
    }

    let existingEntitiesBlock = "(none yet)";
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      try {
        const { MemoryEntityModel } = await import(
          "../../../../apps/web/server/db/models/MemoryEntityModel"
        );
        const tenantUserId = mongoose.Types.ObjectId.isValid(turn.userId)
          ? new mongoose.Types.ObjectId(turn.userId)
          : turn.userId;
        const existingDocs = await MemoryEntityModel.find({
          userId: tenantUserId,
          redirectToEntityId: null,
        })
          .select("displayName kind aliases")
          .sort({ mentionCount: -1, lastSeenAt: -1 })
          .limit(50)
          .lean();
        if (existingDocs.length > 0) {
          existingEntitiesBlock = (existingDocs as any[])
            .map((e) => {
              const aliasStr =
                Array.isArray(e.aliases) && e.aliases.length > 0
                  ? ` (aliases: ${e.aliases.join(", ")})`
                  : "";
              return `- ${e.displayName} [${e.kind}]${aliasStr}`;
            })
            .join("\n");
        }
      } catch {
        // Non-blocking context lookup
      }
    }

    const systemPrompt =
      'You are a strict structured JSON memory extractor. Output ONLY a single valid JSON object matching {"candidates": [...], "entityMerges": [...], "graphLinks": [...]}. Never output conversational prose, explanations, thinking tags, or markdown fences.';

    const prompt = `Extract durable, non-transient personal memory facts, preferences, projects, relationships, constraints, corrections, or goals from this conversation turn.
Works in ANY language. If the turn is a trivial acknowledgment, greeting, or contains no lasting user-specific facts, return {"candidates": []}.
NEVER extract one-off petty tasks, chores, errands, or single-occurrence reminders (e.g., cooking or flipping food, doing a single homework task, single class reminders) as durable memories or kind: "project" entities — return {"candidates": []} or set isTransient: true.
For multiple facts in one turn, return separate candidate items with distinct semantic slotKey values (snake_case, e.g. "dietary_restriction", "current_project", "allergy_shellfish").
EXISTING GRAPH ENTITIES (reuse these EXACT names instead of creating near-duplicates):
${existingEntitiesBlock}

IMPORTANT ENTITY, CONSOLIDATION & RELATIONSHIP RULES:
- Reserve kind: "project" strictly for enduring, multi-week technical, creative, business, or personal initiatives (e.g. "LifeOS").
- Do NOT create standalone entities for generic role nouns (e.g. "Co-founder", "Friend") — capture those as relationship labels in "relationships" instead.
- Reuse the EXACT displayName from EXISTING GRAPH ENTITIES whenever referring to an already-known entity; NEVER create near-duplicate variations or singular/plural duplicates. Put abbreviations or alternate names in "aliases" (e.g. name: "Lovely Professional University", aliases: ["LPU"]).
- If the user names a specific entity that refines an existing generic placeholder node, or two existing nodes represent the exact same entity/concept, emit {"sourceName": "<old/generic>", "targetName": "<canonical>"} in top-level "entityMerges".
- If the user asks to connect, group, or associate existing memories or entities with another entity, emit pairwise links using exact existing entity names in top-level "graphLinks" (and do NOT fabricate duplicate memory candidates if the user is only asking to link/organize existing ones).
- Extract people, places, organizations, goals, skills, and topics with their accurate kind.
- Every non-"Me" entity referenced in "relationships" MUST ALSO appear in "entities" with its accurate kind ("person", "place", "project", "org", "goal", "skill", "topic").
- Populate "relationships" with pairwise links (including third-party person-to-person and person-to-place links) using "Me" for the user and natural human phrases with spaces (NEVER snake_case), e.g.:
  {"from": "Me", "to": "LifeOS", "label": "technical development"},
  {"from": "Ankur", "to": "LifeOS", "label": "marketing"},
  {"from": "Me", "to": "Patna", "label": "born and raised in"},
  {"from": "Arpit", "to": "Ankur", "label": "friend"},
  {"from": "Chilu", "to": "Patna", "label": "born in"},
  {"from": "Sara", "to": "Doha", "label": "lives in"}.

User Message: ${JSON.stringify(turn.userMessage)}
Assistant Response: ${JSON.stringify(turn.assistantResponse || "")}
Domain Hint: ${JSON.stringify(turn.domainHint || "none")}

Return STRICT JSON ONLY:
{
  "candidates": [
    {
      "content": "Concise canonical statement of the enduring user fact/preference/constraint",
      "summary": "Short label (3-12 words)",
      "memoryType": "semantic_fact" | "episodic_event" | "behavioral_pattern" | "goal_intelligence" | "incident" | "intervention",
      "epistemicKind": "fact" | "preference" | "episode" | "pattern" | "decision" | "constraint" | "goal_context",
      "domain": "productivity" | "health" | "wellness" | "identity" | "general",
      "source": "explicit_user_statement" | "user_reflection" | "behavioral_telemetry" | "system_inference",
      "confidence": 0.0-1.0,
      "importance": 0.0-1.0,
      "slotKey": "stable_semantic_slot_key",
      "validFrom": "ISO-8601 date/time if bounded, optional",
      "validTo": "ISO-8601 date/time or null",
      "occurredStart": "ISO-8601 date/time if event occurred at specific time, optional",
      "timePrecision": "exact" | "day" | "month" | "year" | "approximate" | "timeless",
      "sourceQuote": "Verbatim short quote from User Message",
      "topicTags": ["tag1"],
      "entities": [{"name": "Person, Place, or Project Name", "kind": "person" | "project" | "goal" | "place" | "topic" | "skill" | "org", "relationLabel": "optional human relationship", "aliases": ["optional alternate names"]}],
      "relationships": [{"from": "Me", "to": "Target Name", "label": "natural human phrase with spaces"}],
      "privacyTier": "normal" | "sensitive",
      "isTransient": false
    }
  ],
  "entityMerges": [{"sourceName": "Existing Placeholder Name", "targetName": "Canonical Name"}],
  "graphLinks": [{"from": "Existing Entity A", "to": "Existing Entity B", "label": "natural human phrase with spaces"}]
}`;

    const { invokeLifeOSChat } = await import("../shared/langchain/LifeOSChatModel");
    let modelId = resolveGroqModel();
    const raw = await invokeLifeOSChat({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt },
      ],
      model: modelId,
      temperature: 0.1,
      maxTokens: 2400,
    });

    let parsed = parseExtractionJson(raw);

    if (!parsed) {
      // Strict JSON retry using hidden-reasoning flagship model so thinking tokens never truncate JSON
      const retryModel = modelId === DEFAULT_GROQ_MODEL ? modelId : DEFAULT_GROQ_MODEL;
      const retryRaw = await invokeLifeOSChat({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: prompt },
          { role: "assistant", content: String(raw || "").slice(0, 300) },
          {
            role: "user",
            content:
              'FORMAT ERROR: Your previous reply was not valid JSON. Return ONLY one valid JSON object matching {"candidates": [...]}. No prose, no thinking, no markdown fences.',
          },
        ],
        model: retryModel,
        temperature: 0,
        maxTokens: 2400,
      });
      parsed = parseExtractionJson(retryRaw);
      if (parsed) {
        modelId = retryModel;
      }
    }

    if (!parsed) {
      throw new Error(`[MEMORY_EXTRACTION_PARSE_ERROR]: Extractor response did not contain valid JSON`);
    }

    inferenceLog.push({
      eventId: generateId("env"),
      operation: "extract",
      provider: "groq",
      modelId,
      promptVersion: "v3",
      temperature: 0.1,
      schemaVersion: 2,
      inputHash: sha256Exact(`${turn.userMessage}:::${turn.assistantResponse || ""}`),
      rawStructuredOutput: parsed,
      invokedAt: Date.now(),
      status: "COMPLETED",
    });

    if (graphOpsCollector) {
      if (parsed.entityMerges?.length) graphOpsCollector.entityMerges.push(...parsed.entityMerges);
      if (parsed.graphLinks?.length) graphOpsCollector.graphLinks.push(...parsed.graphLinks);
    }

    return this.mapParsedCandidates(parsed.candidates, turn);
  }

  private async resolveCandidateEntities(
    candidate: CandidateMemory,
    sourceRecordId: string | undefined,
    occurredAtMs: number
  ): Promise<{ entityIds: string[]; edgeIds: string[] }> {
    try {
      const { MemoryEntityResolverService } = await import("./MemoryEntityResolverService");
      const resolver = MemoryEntityResolverService.getInstance();
      const resolved: Array<{ entityId: string; name: string; kind: string; relationLabel?: string }> = [];
      const byNormName = new Map<string, string>();
      const edgeIds: string[] = [];

      const normalizeEntityAlias = (rawName: string): string => {
        const lower = rawName.trim().toLowerCase();
        if (["me", "i", "user", "the user", "self", "myself"].includes(lower)) {
          return "me";
        }
        return lower;
      };

      const ensureSelfEntity = async (): Promise<string | null> => {
        const existing = byNormName.get("me");
        if (existing) return existing;
        const selfOutcome = await resolver.resolveOrCreateEntity({
          userId: candidate.userId,
          name: "Me",
          kind: "person",
          summary: "You",
          privacyTier: "normal",
        });
        if (selfOutcome.status === "RESOLVED" || selfOutcome.status === "CREATED") {
          byNormName.set("me", selfOutcome.entity.entityId);
          return selfOutcome.entity.entityId;
        }
        return null;
      };

      for (const ent of candidate.entities || []) {
        if (!ent.name?.trim()) continue;
        const norm = normalizeEntityAlias(ent.name);
        if (norm === "me") {
          const selfId = await ensureSelfEntity();
          if (selfId) {
            resolved.push({
              entityId: selfId,
              name: "Me",
              kind: "person",
              relationLabel: ent.relationLabel,
            });
          }
          continue;
        }
        const outcome = await resolver.resolveOrCreateEntity({
          userId: candidate.userId,
          name: ent.name.trim(),
          kind: ent.kind,
          aliases: ent.aliases,
          summary: candidate.summary,
          privacyTier: candidate.privacyTier ?? "normal",
        });
        if (outcome.status === "RESOLVED" || outcome.status === "CREATED") {
          byNormName.set(norm, outcome.entity.entityId);
          byNormName.set(outcome.entity.normalizedName, outcome.entity.entityId);
          for (const alias of outcome.entity.aliases || []) {
            byNormName.set(alias.toLowerCase(), outcome.entity.entityId);
          }
          resolved.push({
            entityId: outcome.entity.entityId,
            name: outcome.entity.displayName,
            kind: outcome.entity.kind,
            relationLabel: ent.relationLabel,
          });
        }
      }

      if (Array.isArray(candidate.relationships) && candidate.relationships.length > 0) {
        const resolveRelationshipEndpoint = async (
          rawName: string,
          normName: string
        ): Promise<string | null> => {
          if (normName === "me") {
            return ensureSelfEntity();
          }
          const inBatch = byNormName.get(normName);
          if (inBatch) {
            return inBatch;
          }
          const existing = await resolver.findExistingEntityByName(
            candidate.userId,
            rawName.trim()
          );
          if (existing) {
            byNormName.set(normName, existing.entityId);
            resolved.push({
              entityId: existing.entityId,
              name: existing.displayName,
              kind: existing.kind,
            });
            return existing.entityId;
          }
          const out = await resolver.resolveOrCreateEntity({
            userId: candidate.userId,
            name: rawName.trim(),
            kind: "topic",
            summary: candidate.summary,
            privacyTier: candidate.privacyTier ?? "normal",
          });
          if (out.status === "RESOLVED" || out.status === "CREATED") {
            byNormName.set(normName, out.entity.entityId);
            resolved.push({
              entityId: out.entity.entityId,
              name: out.entity.displayName,
              kind: out.entity.kind,
            });
            return out.entity.entityId;
          }
          return null;
        };

        for (const rel of candidate.relationships) {
          if (!rel.from?.trim() || !rel.to?.trim() || !rel.label?.trim()) continue;
          const fromNorm = normalizeEntityAlias(rel.from);
          const toNorm = normalizeEntityAlias(rel.to);
          const fromId = await resolveRelationshipEndpoint(rel.from, fromNorm);
          const toId = await resolveRelationshipEndpoint(rel.to, toNorm);

          const normalizeEdgeLabel = (rawLabel: string) =>
            rawLabel.replace(/_/g, " ").replace(/\s+/g, " ").trim();

          if (fromId && toId && fromId !== toId) {
            const edge = await resolver.upsertBitemporalEdge({
              userId: candidate.userId,
              fromEntityId: fromId,
              toEntityId: toId,
              relationType: rel.relationType?.trim() || "relationship",
              label: normalizeEdgeLabel(rel.label),
              confidence: candidate.confidence ?? 0.85,
              validFrom: candidate.validFrom ?? occurredAtMs,
              sourceRecordId,
            });
            edgeIds.push(edge.edgeId);
          }
        }
      } else if (resolved.length >= 2) {
        for (let i = 1; i < resolved.length; i++) {
          const label = resolved[i].relationLabel || resolved[0].relationLabel;
          const edge = await resolver.upsertBitemporalEdge({
            userId: candidate.userId,
            fromEntityId: resolved[0].entityId,
            toEntityId: resolved[i].entityId,
            relationType: label ? "related_role" : "mentioned_with",
            label: label || candidate.summary,
            confidence: candidate.confidence ?? 0.85,
            validFrom: candidate.validFrom ?? occurredAtMs,
            sourceRecordId,
          });
          edgeIds.push(edge.edgeId);
        }
        // Also connect the user ("Me") to any entity carrying a relationLabel or place/project context
        const hasPersonalLink =
          candidate.source === "explicit_user_statement" ||
          candidate.domain === "identity" ||
          resolved.some((r) => Boolean(r.relationLabel));
        if (hasPersonalLink) {
          const selfId = await ensureSelfEntity();
          if (selfId) {
            for (const item of resolved) {
              if (item.entityId !== selfId && item.relationLabel) {
                const edge = await resolver.upsertBitemporalEdge({
                  userId: candidate.userId,
                  fromEntityId: selfId,
                  toEntityId: item.entityId,
                  relationType: "relationship",
                  label: item.relationLabel,
                  confidence: candidate.confidence ?? 0.85,
                  validFrom: candidate.validFrom ?? occurredAtMs,
                  sourceRecordId,
                });
                edgeIds.push(edge.edgeId);
              }
            }
          }
        }
      } else if (resolved.length === 1 && resolved[0].relationLabel) {
        const selfId = await ensureSelfEntity();
        if (selfId && selfId !== resolved[0].entityId) {
          const edge = await resolver.upsertBitemporalEdge({
            userId: candidate.userId,
            fromEntityId: selfId,
            toEntityId: resolved[0].entityId,
            relationType: "relationship",
            label: resolved[0].relationLabel,
            confidence: candidate.confidence ?? 0.85,
            validFrom: candidate.validFrom ?? occurredAtMs,
            sourceRecordId,
          });
          edgeIds.push(edge.edgeId);
        }
      }

      return {
        entityIds: Array.from(new Set(resolved.map((r) => r.entityId))),
        edgeIds: Array.from(new Set(edgeIds)),
      };
    } catch (err) {
      console.warn("[MEMORY_FORMATION] Entity resolution warning:", err);
      return { entityIds: [], edgeIds: [] };
    }
  }

  private async attachMemoryToEdges(
    userId: string,
    memoryId: string,
    edgeIds: string[]
  ): Promise<void> {
    if (!memoryId || edgeIds.length === 0) return;
    if (!mongoose.connection || mongoose.connection.readyState !== 1) return;
    try {
      const { MemoryEdgeModel } = await import(
        "../../../../apps/web/server/db/models/MemoryEdgeModel"
      );
      const tenantUserId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : userId;
      await MemoryEdgeModel.updateMany(
        { userId: tenantUserId, edgeId: { $in: edgeIds } },
        { $addToSet: { sourceMemoryIds: memoryId } }
      );
    } catch {
      // Non-blocking lineage attachment
    }
  }

  private async applySemanticGraphOps(
    userId: string,
    graphOps: SemanticGraphOps,
    sourceRecordId: string | undefined,
    occurredAtMs: number
  ): Promise<boolean> {
    let mutated = false;
    try {
      const { MemoryEntityResolverService } = await import("./MemoryEntityResolverService");
      const resolver = MemoryEntityResolverService.getInstance();
      const selfAliases = new Set(["me", "i", "user", "the user", "self", "myself"]);

      for (const merge of graphOps.entityMerges || []) {
        const srcNorm = merge.sourceName.trim().toLowerCase();
        const tgtNorm = merge.targetName.trim().toLowerCase();
        if (!srcNorm || !tgtNorm || selfAliases.has(srcNorm)) continue;
        const [source, target] = await Promise.all([
          resolver.findExistingEntityByName(userId, merge.sourceName),
          resolver.findExistingEntityByName(userId, merge.targetName),
        ]);
        if (source && target && source.entityId !== target.entityId) {
          const ok = await resolver.mergeEntities(userId, source.entityId, target.entityId);
          if (ok) mutated = true;
        }
      }

      const resolveEndpoint = async (rawName: string): Promise<string | null> => {
        const norm = rawName.trim().toLowerCase();
        if (!norm) return null;
        if (selfAliases.has(norm)) {
          const selfOut = await resolver.resolveOrCreateEntity({
            userId,
            name: "Me",
            kind: "person",
            summary: "You",
            privacyTier: "normal",
          });
          return selfOut.status === "RESOLVED" || selfOut.status === "CREATED"
            ? selfOut.entity.entityId
            : null;
        }
        const existing = await resolver.findExistingEntityByName(userId, rawName);
        return existing?.entityId || null;
      };

      for (const link of graphOps.graphLinks || []) {
        const cleanLabel = link.label.replace(/_/g, " ").replace(/\s+/g, " ").trim();
        if (!cleanLabel) continue;
        const [fromId, toId] = await Promise.all([
          resolveEndpoint(link.from),
          resolveEndpoint(link.to),
        ]);
        if (fromId && toId && fromId !== toId) {
          await resolver.upsertBitemporalEdge({
            userId,
            fromEntityId: fromId,
            toEntityId: toId,
            relationType: link.relationType?.trim() || "relationship",
            label: cleanLabel,
            confidence: 0.9,
            validFrom: occurredAtMs,
            sourceRecordId,
          });
          mutated = true;
        }
      }
    } catch (err) {
      console.warn("[MEMORY_FORMATION] Semantic graph ops warning:", err);
    }
    return mutated;
  }

  private mapParsedCandidates(
    candidates: Array<z.infer<typeof ExtractedCandidateSchema>>,
    turn: ConversationTurnInput
  ): CandidateMemory[] {
    return candidates.map((c) => ({
      userId: turn.userId,
      content: c.content.trim(),
      summary: c.summary.trim(),
      memoryType: c.memoryType,
      epistemicKind: c.epistemicKind ?? undefined,
      privacyTier: c.privacyTier ?? undefined,
      domain: turn.domainHint || c.domain,
      source: c.source,
      confidence: c.confidence ?? undefined,
      importance: c.importance ?? undefined,
      slotKey: c.slotKey ?? undefined,
      validFrom: c.validFrom ? Date.parse(c.validFrom) || undefined : undefined,
      validTo: c.validTo ? Date.parse(c.validTo) || null : null,
      occurredStart: c.occurredStart ? Date.parse(c.occurredStart) || undefined : undefined,
      occurredEnd: c.occurredEnd ? Date.parse(c.occurredEnd) || null : null,
      timePrecision: c.timePrecision ?? undefined,
      sourceQuote: c.sourceQuote?.trim() || turn.userMessage.slice(0, 300),
      topicTags: c.topicTags ?? undefined,
      entities: c.entities?.map((e) => ({
        name: e.name.trim(),
        kind: e.kind,
        relationLabel: e.relationLabel ?? undefined,
        aliases: e.aliases?.map((a) => a.trim()).filter(Boolean) ?? undefined,
      })),
      relationships: c.relationships?.map((r) => ({
        from: r.from.trim(),
        to: r.to.trim(),
        label: r.label.trim(),
        relationType: r.relationType ?? undefined,
      })),
      isTransient: c.isTransient ?? false,
      provenance: { conversationId: turn.conversationId },
    }));
  }

  /**
   * Pins a retrieval snapshot for deterministic execution and replay (Invariant 11).
   */
  pinRetrievalSnapshot(
    snapshotId: string,
    userId: string,
    query: string,
    memories: Array<{
      memory: PersonalMemoryRecord;
      finalScore: number;
      similarityScore?: number;
      recencyScore?: number;
    }>,
    options: {
      policyVersion?: string;
      projectionVersion?: string;
      filterConfig?: MemoryRetrievalSnapshot["filterConfig"];
    } = {}
  ): MemoryRetrievalSnapshot {
    const snapshot: MemoryRetrievalSnapshot = {
      snapshotId,
      userId,
      query,
      retrievedMemoryIds: memories.map((m) => m.memory.id),
      retrievedMemories: memories.map((m, idx) => ({
        id: m.memory.id,
        memoryVersion: (m.memory as any).version || 1,
        content: m.memory.content,
        summary: m.memory.summary,
        domain: m.memory.domain,
        similarityScore: m.similarityScore ?? 0.8,
        recencyScore: m.recencyScore ?? 0.8,
        finalScore: m.finalScore,
        score: m.finalScore,
        ranking: idx + 1,
        embeddingModel: m.memory.embeddingModel || "deterministic-mock-v1",
        embeddingVersion: m.memory.embeddingVersion || 1,
      })),
      timestamp: Date.now(),
      policyVersion: options.policyVersion || "v1.0",
      projectionVersion: options.projectionVersion || "v2.0",
      filterConfig: options.filterConfig,
    };
    this.pinnedSnapshots.set(snapshotId, snapshot);
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      import("@/server/db/models/MemoryRetrievalSnapshotModel")
        .then(({ MemoryRetrievalSnapshotModel }) =>
          MemoryRetrievalSnapshotModel.findOneAndUpdate(
            { snapshotId },
            { $set: snapshot },
            { upsert: true, new: true }
          )
        )
        .catch(() => {
          // Non-blocking background persistence
        });
    }
    return snapshot;
  }

  /**
   * Persists a retrieval snapshot synchronously to MongoDB for cross-restart replay.
   */
  async pinRetrievalSnapshotPersistent(
    snapshotId: string,
    userId: string,
    query: string,
    memories: Array<{
      memory: PersonalMemoryRecord;
      finalScore: number;
      similarityScore?: number;
      recencyScore?: number;
    }>,
    options: {
      policyVersion?: string;
      projectionVersion?: string;
      filterConfig?: MemoryRetrievalSnapshot["filterConfig"];
    } = {}
  ): Promise<MemoryRetrievalSnapshot> {
    const snapshot = this.pinRetrievalSnapshot(snapshotId, userId, query, memories, options);
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      const { MemoryRetrievalSnapshotModel } = await import(
        "@/server/db/models/MemoryRetrievalSnapshotModel"
      );
      await MemoryRetrievalSnapshotModel.findOneAndUpdate(
        { snapshotId },
        { $set: snapshot },
        { upsert: true, new: true }
      );
    }
    return snapshot;
  }

  /**
   * Retrieves a pinned snapshot for replay (hydrating from MongoDB after process restart).
   */
  getPinnedSnapshot(snapshotId: string): MemoryRetrievalSnapshot | undefined {
    return this.pinnedSnapshots.get(snapshotId);
  }

  async loadPinnedSnapshot(
    snapshotId: string,
    userId?: string
  ): Promise<MemoryRetrievalSnapshot | undefined> {
    const inMem = this.pinnedSnapshots.get(snapshotId);
    if (inMem) {
      if (userId && inMem.userId !== userId) return undefined;
      return inMem;
    }
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      const { MemoryRetrievalSnapshotModel } = await import(
        "@/server/db/models/MemoryRetrievalSnapshotModel"
      );
      const doc = await MemoryRetrievalSnapshotModel.findOne({
        snapshotId,
        ...(userId ? { userId } : {}),
      }).lean();
      if (doc) {
        const hydrated: MemoryRetrievalSnapshot = {
          snapshotId: doc.snapshotId,
          userId: doc.userId,
          query: doc.query,
          retrievedMemoryIds: doc.retrievedMemoryIds || [],
          retrievedMemories: doc.retrievedMemories || [],
          timestamp: doc.timestamp,
          policyVersion: doc.policyVersion || "v2.0",
          projectionVersion: doc.projectionVersion || "v2.0",
          filterConfig: doc.filterConfig,
        };
        this.pinnedSnapshots.set(snapshotId, hydrated);
        return hydrated;
      }
    }
    return undefined;
  }

  clearPinnedSnapshots(): void {
    this.pinnedSnapshots.clear();
  }
}
