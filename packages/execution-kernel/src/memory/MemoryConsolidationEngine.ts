import * as crypto from "node:crypto";
import mongoose from "mongoose";
import {
  PersonalMemoryRecord,
  MemoryType,
  MemoryDomain,
  MemoryLifecycleStatus,
  MemoryInferenceEnvelope,
  DEFAULT_MEMORY_POLICY,
  MemoryPolicyConfig,
} from "./PersonalMemoryContracts";
import { MemoryRepository } from "./MemoryRepository";
import { EmbeddingProviderRegistry, IEmbeddingProvider } from "./EmbeddingProvider";
import { IncidentService } from "../incidents/IncidentService";
import { cleanLLMResponse } from "../shared/groq";
import { resolveGroqModel } from "../shared/modelRegistry";
import { generateId } from "../shared/ids";

export interface SynthesizedConsolidationPattern {
  content: string;
  summary: string;
  topicTags?: string[];
  supportingIds: string[];
}

export interface ISleepTimeConsolidationSynthesizer {
  synthesizePatterns(
    userId: string,
    domain: MemoryDomain,
    episodes: PersonalMemoryRecord[]
  ): Promise<SynthesizedConsolidationPattern[]>;
}

export interface ConsolidationReport {
  userId: string;
  evaluatedMemoriesCount: number;
  decayedToStaleCount: number;
  consolidatedPatternsCount: number;
  curatedBlocksCount: number;
  reactivatedCount: number;
  resolvedIncidentsCount: number;
  createdConsolidatedMemories: PersonalMemoryRecord[];
  inferenceLog: MemoryInferenceEnvelope[];
}

/**
 * MemoryConsolidationEngine
 * 
 * SOLE OWNER of episodic -> semantic consolidation, long-term memory reinforcement,
 * temporal decay to stale (Invariant 13), and incident lifecycle consolidation.
 * 
 * Prevents memory bloating while distilling repeated concrete observations into
 * persistent behavioral wisdom.
 */
export class MemoryConsolidationEngine {
  private static instance: MemoryConsolidationEngine;
  private repository: MemoryRepository;
  private incidentService: IncidentService;
  private embeddingProvider: IEmbeddingProvider;
  private policy: MemoryPolicyConfig;
  private synthesizer?: ISleepTimeConsolidationSynthesizer;

  constructor(
    repository?: MemoryRepository,
    incidentService?: IncidentService,
    embeddingProvider?: IEmbeddingProvider,
    policy: MemoryPolicyConfig = DEFAULT_MEMORY_POLICY,
    synthesizer?: ISleepTimeConsolidationSynthesizer
  ) {
    this.repository = repository || MemoryRepository.getInstance();
    this.incidentService = incidentService || IncidentService.getInstance();
    this.embeddingProvider =
      embeddingProvider || EmbeddingProviderRegistry.getInstance().getProvider();
    this.policy = policy;
    this.synthesizer = synthesizer;
  }

  setSynthesizer(synthesizer?: ISleepTimeConsolidationSynthesizer): void {
    this.synthesizer = synthesizer;
  }

  static getInstance(): MemoryConsolidationEngine {
    if (!MemoryConsolidationEngine.instance) {
      MemoryConsolidationEngine.instance = new MemoryConsolidationEngine();
    }
    return MemoryConsolidationEngine.instance;
  }

  /**
   * Runs consolidation cycle for a user at a given reference point in time.
   */
  async runConsolidation(
    userId: string,
    referenceTime: number = Date.now()
  ): Promise<ConsolidationReport> {
    const inferenceLog: MemoryInferenceEnvelope[] = [];
    const report: ConsolidationReport = {
      userId,
      evaluatedMemoriesCount: 0,
      decayedToStaleCount: 0,
      consolidatedPatternsCount: 0,
      curatedBlocksCount: 0,
      reactivatedCount: 0,
      resolvedIncidentsCount: 0,
      createdConsolidatedMemories: [],
      inferenceLog,
    };

    // 1. Fetch all non-archived memories for user
    // 1. Fetch all non-archived, non-private memories for user
    const candidates = await this.repository.search({
      userId,
      includeArchived: false,
      excludePrivateCloudEgress: true,
      referenceTime,
      limit: 200,
    });

    report.evaluatedMemoriesCount = candidates.length;

    // 2. Deterministic Temporal Decay to Stale (90-day threshold)
    const staleThresholdMs = this.policy.temporalDecayHalfLifeDays * 3 * 24 * 3600 * 1000;

    for (const item of candidates) {
      const mem = item.memory;
      const ageMs = referenceTime - mem.lastReinforcedAt;

      // Invariant 13: Stale pattern transition if unreinforced over long time and low evidence
      if (ageMs > staleThresholdMs && mem.evidenceCount < 3 && mem.lifecycleStatus !== "stale") {
        await this.repository.update(mem.id, userId, {
          lifecycleStatus: "stale",
          confidence: Number((mem.confidence * 0.7).toFixed(2)),
        });
        report.decayedToStaleCount++;
      }
    }

    // 3. Episodic -> Semantic / Behavioral Pattern Consolidation
    // Group episodic and telemetry memories by domain
    // 3. Zero-Regex Episodic -> Behavioral Pattern Consolidation (LLM / Injected Synthesizer)
    const episodicByDomain: Map<MemoryDomain, PersonalMemoryRecord[]> = new Map();
    for (const item of candidates) {
      const mem = item.memory;
      if (mem.memoryType === "episodic_event" || mem.memoryType === "goal_intelligence") {
        const list = episodicByDomain.get(mem.domain) || [];
        list.push(mem);
        episodicByDomain.set(mem.domain, list);
      }
    }

    const hasGroqKey =
      Boolean(process.env.GROQ_API_KEY) && process.env.GROQ_API_KEY !== "mock_key_for_dev";

    for (const [domain, episodicList] of episodicByDomain.entries()) {
      if (episodicList.length < 3) continue;

      let synthesizedPatterns: SynthesizedConsolidationPattern[] = [];
      if (this.synthesizer) {
        synthesizedPatterns = await this.synthesizer.synthesizePatterns(
          userId,
          domain,
          episodicList
        );
      } else if (hasGroqKey) {
        try {
          const { invokeLifeOSChat } = await import("../shared/langchain/LifeOSChatModel");
          const modelId = resolveGroqModel();
          const episodeLines = episodicList
            .slice(0, 12)
            .map((e) => `- (${e.id}) ${e.content}`);
          const prompt = `Synthesize recurring behavioral patterns from these user episodes in domain "${domain}".
Only emit genuine recurring patterns supported by >= 2 episodes. If none, return {"patterns": []}.
Episodes:
${episodeLines.join("\n")}
Return STRICT JSON ONLY:
{"patterns": [{"content": "...", "summary": "...", "topicTags": ["tag"]}]}`;
          const raw = await invokeLifeOSChat({
            messages: [{ role: "user", content: prompt }],
            model: modelId,
            temperature: 0.1,
            maxTokens: 500,
          });
          const cleaned = cleanLLMResponse(raw);
          const match = cleaned.match(/\{[\s\S]*\}/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (Array.isArray(parsed.patterns)) {
              synthesizedPatterns = parsed.patterns
                .filter((p: any) => typeof p?.content === "string" && typeof p?.summary === "string")
                .map((p: any) => ({
                  content: p.content.trim(),
                  summary: p.summary.trim(),
                  topicTags: Array.isArray(p.topicTags) ? p.topicTags : [],
                  supportingIds: episodicList.map((e) => e.id),
                }));
            }
            inferenceLog.push({
              eventId: generateId("env"),
              operation: "consolidate",
              provider: "groq",
              modelId,
              promptVersion: "v2",
              temperature: 0.1,
              schemaVersion: 2,
              inputHash: crypto
                .createHash("sha256")
                .update(episodeLines.join("\n"))
                .digest("hex"),
              rawStructuredOutput: parsed,
              invokedAt: referenceTime,
              status: "COMPLETED",
            });
          }
        } catch (err) {
          console.warn("[MEMORY_CONSOLIDATION] LLM pattern synthesis warning:", err);
        }
      }

      for (const pattern of synthesizedPatterns) {
        if (!pattern.content || !pattern.summary) continue;
        let existingMatches: Array<{ memory: PersonalMemoryRecord; similarityScore: number }> = [];
        try {
          const vec = await this.embeddingProvider.generateEmbedding(pattern.content);
          existingMatches = await this.repository.findVectorNearest(userId, vec, 1, 0.85);
        } catch {
          existingMatches = [];
        }
        if (existingMatches.length === 0) {
          const consolidatedMem = await this.repository.createMemory({
            userId,
            content: pattern.content,
            summary: pattern.summary,
            domain,
            memoryType: "behavioral_pattern",
            epistemicKind: "pattern",
            source: "behavioral_telemetry",
            confidence: 0.88,
            importance: 0.85,
            relatedEntityIds: pattern.supportingIds,
            topicTags: pattern.topicTags ?? [],
            learnedAt: referenceTime,
            txFrom: referenceTime,
            schemaVersion: 2,
            provenance: {
              observationIds: pattern.supportingIds,
              sourceContext: "episodic_consolidation",
            },
          });
          report.consolidatedPatternsCount++;
          report.createdConsolidatedMemories.push(consolidatedMem);
        }
      }
    }

    // 4. Curate CoreMemoryBlockModel from verified, non-private active memories
    if (
      mongoose.connection &&
      mongoose.connection.readyState === 1 &&
      mongoose.Types.ObjectId.isValid(userId)
    ) {
      try {
        const { CoreMemoryBlockModel } = await import(
          "../../../../apps/web/server/db/models/CoreMemoryBlockModel"
        );
        const activeSafe = await this.repository.search({
          userId,
          includeArchived: false,
          includeStale: false,
          includeQuarantined: false,
          excludePrivateCloudEgress: true,
          minConfidence: 0.7,
          referenceTime,
          limit: 30,
        });

        const blocks: Array<{
          blockKey: string;
          title: string;
          items: PersonalMemoryRecord[];
        }> = [
            {
              blockKey: "working_preferences",
              title: "Working Preferences & Patterns",
              items: activeSafe
                .map((r) => r.memory)
                .filter((m) => m.domain === "productivity" || m.memoryType === "behavioral_pattern")
                .slice(0, 6),
            },
            {
              blockKey: "identity_overview",
              title: "Personal Context & Health",
              items: activeSafe
                .map((r) => r.memory)
                .filter((m) => m.domain === "identity" || m.domain === "health" || m.domain === "wellness")
                .slice(0, 6),
            },
          ];

        const tenantObjId = new mongoose.Types.ObjectId(userId);
        for (const blk of blocks) {
          if (blk.items.length === 0) continue;
          const content = blk.items.map((m) => `- ${m.summary}: ${m.content}`).join("\n");
          await CoreMemoryBlockModel.findOneAndUpdate(
            { userId: tenantObjId, blockKey: blk.blockKey },
            {
              $set: {
                title: blk.title,
                content,
                supportingMemoryIds: blk.items.map((m) => m.id),
                lastCuratedAt: new Date(referenceTime),
              },
              $inc: { version: 1 },
            },
            { upsert: true, new: true }
          );
          report.curatedBlocksCount++;
        }
      } catch (blkErr) {
        console.warn("[MEMORY_CONSOLIDATION] CoreMemoryBlock curation warning:", blkErr);
      }
    }

    // 4. Resolve Expired Incidents and archive active operational state (Invariant 11)
    // 5. Resolve Expired Incidents and archive active operational state
    const activeIncidents = await this.incidentService.getActiveIncidents(userId);
    for (const incident of activeIncidents) {
      const expirationMs = incident.startedAt + incident.expectedDurationHours * 3600 * 1000;
      if (expirationMs <= referenceTime) {
        await this.incidentService.resolveIncident(incident.id, userId);
        report.resolvedIncidentsCount++;

        // Store episodic memory of completed incident
        await this.repository.createMemory({
          userId,
          content: `Incident [${incident.title}] (${incident.domain}) was active and has resolved.`,
          summary: `Historical incident: ${incident.title} resolved`,
          domain: incident.domain === "health" ? "health" : "productivity",
          memoryType: "incident",
          epistemicKind: "episode",
          source: "behavioral_telemetry",
          confidence: 0.95,
          importance: 0.70,
          relatedEntityIds: [incident.id],
          learnedAt: referenceTime,
          txFrom: referenceTime,
          schemaVersion: 2,
        });
      }
    }

    return report;
  }
}
