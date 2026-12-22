import * as crypto from "node:crypto";
import mongoose from "mongoose";
import { ICanonicalConsumer } from "./ConsumerRegistry";
import {
  ICanonicalEventEnvelope,
  ConsumerExecutionStatus,
} from "../contracts/CanonicalEventContracts";
import { MemoryRepository } from "../../memory/MemoryRepository";
import { GoalPostMortemEngine } from "../../memory/GoalPostMortemEngine";
import { scrubSecrets } from "../../memory/SecretScrubber";
import { generateId } from "../../shared/ids";

function sha256Lower(text: string): string {
  return crypto
    .createHash("sha256")
    .update((text || "").trim().toLowerCase())
    .digest("hex");
}

export class MemoryEvidenceConsumer implements ICanonicalConsumer {
  public name = "MemoryEvidenceConsumer";
  public targetCategories = ["DOMAIN_EVENT" as const];
  public targetTypes = [
    "domain.daily_log.updated",
    "domain.goal.progress_updated",
    "domain.goal.completed",
    "domain.life_era.transitioned",
    "domain.chronicle.milestone",
  ];

  private repository: MemoryRepository;
  private sourceRecordModel?: mongoose.Model<any>;
  private personalMemoryModel?: mongoose.Model<any>;
  private entityModel?: mongoose.Model<any>;
  private edgeModel?: mongoose.Model<any>;

  constructor(
    repositoryOrOptions?:
      | MemoryRepository
      | {
          repository?: MemoryRepository;
          sourceRecordModel?: mongoose.Model<any>;
          personalMemoryModel?: mongoose.Model<any>;
          entityModel?: mongoose.Model<any>;
          edgeModel?: mongoose.Model<any>;
        }
  ) {
    if (
      repositoryOrOptions &&
      typeof (repositoryOrOptions as MemoryRepository).createMemory === "function"
    ) {
      this.repository = repositoryOrOptions as MemoryRepository;
    } else {
      const opts = (repositoryOrOptions || {}) as {
        repository?: MemoryRepository;
        sourceRecordModel?: mongoose.Model<any>;
        personalMemoryModel?: mongoose.Model<any>;
        entityModel?: mongoose.Model<any>;
        edgeModel?: mongoose.Model<any>;
      };
      this.repository = opts.repository || MemoryRepository.getInstance();
      this.sourceRecordModel = opts.sourceRecordModel;
      this.personalMemoryModel = opts.personalMemoryModel;
      this.entityModel = opts.entityModel;
      this.edgeModel = opts.edgeModel;
    }
  }

  public getInjectedModels(): {
    sourceRecordModel?: mongoose.Model<any>;
    personalMemoryModel?: mongoose.Model<any>;
    entityModel?: mongoose.Model<any>;
    edgeModel?: mongoose.Model<any>;
  } {
    return {
      sourceRecordModel: this.sourceRecordModel,
      personalMemoryModel: this.personalMemoryModel,
      entityModel: this.entityModel,
      edgeModel: this.edgeModel,
    };
  }

  private async archiveSourceRecord(params: {
    userId: string;
    sourceKind: "daily_log" | "life_era" | "goal_event" | "chronicle_event";
    sourceRefId: string;
    excerpt: string;
    occurredAtMs: number;
  }): Promise<string | undefined> {
    const model: any =
      this.sourceRecordModel ||
      (mongoose.connection && mongoose.connection.readyState === 1
        ? (await import("../../server/db/models/MemorySourceRecord")).MemorySourceRecord
        : undefined);
    if (!model) {
      return undefined;
    }
    if (!mongoose.Types.ObjectId.isValid(params.userId)) {
      return undefined;
    }
    try {
      const contentHash = sha256Lower(params.excerpt);
      const existing = await model.findOne({
        userId: new mongoose.Types.ObjectId(params.userId),
        sourceKind: params.sourceKind,
        sourceRefId: params.sourceRefId,
        contentHash,
      }).lean();
      if (existing) {
        return (existing as any).sourceRecordId;
      }
      const sourceRecordId = generateId("msrc");
      await model.create({
        sourceRecordId,
        userId: new mongoose.Types.ObjectId(params.userId),
        sourceKind: params.sourceKind,
        sourceRefId: params.sourceRefId,
        excerpt: params.excerpt,
        occurredAt: new Date(params.occurredAtMs),
        learnedAt: new Date(),
        privacyTier: "normal",
        contentHash,
      });
      return sourceRecordId;
    } catch {
      return undefined;
    }
  }

  public async process(
    envelope: ICanonicalEventEnvelope,
    _leaseGeneration: number
  ): Promise<{ status: ConsumerExecutionStatus; error?: string }> {
    try {
      const userId = String(envelope.userId || "").trim();
      if (!userId) {
        return { status: "FAILED_TERMINAL", error: "Missing userId on envelope" };
      }

      const payload = envelope.payload || {};
      const rawTs = (envelope as any).timestamp || envelope.occurredAt;
      const occurredAtMs = rawTs ? new Date(rawTs).getTime() || Date.now() : Date.now();
      const sourceJobId = `outbox_mem_${envelope.eventId}`;

      if (envelope.type === "domain.daily_log.updated") {
        const rawReflection =
          typeof payload.reflection === "string"
            ? payload.reflection
            : typeof payload.notes === "string"
              ? payload.notes
              : "";
        const cleaned = scrubSecrets(rawReflection).scrubbed.trim();
        if (cleaned.length < 8) {
          return { status: "SUCCEEDED" };
        }
        const sourceRefId = String(payload.date || envelope.aggregateId || envelope.eventId);
        const sourceRecordId = await this.archiveSourceRecord({
          userId,
          sourceKind: "daily_log",
          sourceRefId,
          excerpt: cleaned,
          occurredAtMs,
        });
        await this.repository.createMemory({
          userId,
          content: cleaned,
          summary: cleaned.length > 72 ? `${cleaned.slice(0, 69)}...` : cleaned,
          memoryType: "episodic_event",
          epistemicKind: "episode",
          domain: "wellness",
          source: "user_reflection",
          confidence: 0.85,
          importance: 0.72,
          occurredStart: occurredAtMs,
          validFrom: occurredAtMs,
          learnedAt: Date.now(),
          txFrom: Date.now(),
          sourceRecordId,
          sourceQuote: cleaned.slice(0, 300),
          sourceJobId,
          contentHash: sha256Lower(cleaned),
          provenance: {
            dailyLogDate: payload.date ? String(payload.date) : undefined,
            sourceActionId: envelope.eventId,
            sourceContext: "outbox_daily_log_reflection",
          },
        });
        return { status: "SUCCEEDED" };
      }

      if (
        envelope.type === "domain.goal.progress_updated" ||
        envelope.type === "domain.goal.completed"
      ) {
        const goalId = String(payload.goalId || envelope.aggregateId || "");
        const goalTitle = scrubSecrets(String(payload.title || payload.goalTitle || "Goal")).scrubbed;
        const status = String(payload.status || "").toLowerCase();
        const progressPercent =
          typeof payload.progressPercent === "number" ? payload.progressPercent : undefined;

        if (status === "stalled" || status === "failed") {
          const postMortem = new GoalPostMortemEngine(this.repository);
          await postMortem.recordGoalPostMortem({
            userId,
            goalId,
            goalTitle,
            progressPercent: progressPercent ?? 0,
            reason: scrubSecrets(String(payload.reason || "stalled_progress")).scrubbed,
            frictionFactors: Array.isArray(payload.frictionFactors)
              ? payload.frictionFactors.map((f: any) => scrubSecrets(String(f)).scrubbed)
              : ["capacity_mismatch"],
          });
          return { status: "SUCCEEDED" };
        }

        if (
          envelope.type === "domain.goal.completed" ||
          status === "completed" ||
          (progressPercent !== undefined && progressPercent >= 100)
        ) {
          const content = `Completed goal "${goalTitle}"`;
          const sourceRecordId = await this.archiveSourceRecord({
            userId,
            sourceKind: "goal_event",
            sourceRefId: goalId || envelope.eventId,
            excerpt: content,
            occurredAtMs,
          });
          await this.repository.createMemory({
            userId,
            content,
            summary: `Completed goal: ${goalTitle}`.slice(0, 80),
            memoryType: "episodic_event",
            epistemicKind: "episode",
            domain: "productivity",
            source: "behavioral_telemetry",
            confidence: 0.9,
            importance: 0.8,
            relatedEntityIds: goalId ? [goalId] : [],
            occurredStart: occurredAtMs,
            validFrom: occurredAtMs,
            learnedAt: Date.now(),
            txFrom: Date.now(),
            sourceRecordId,
            sourceQuote: content,
            sourceJobId,
            contentHash: sha256Lower(content),
            provenance: {
              sourceActionId: envelope.eventId,
              sourceContext: "outbox_goal_completed",
            },
          });
        }
        return { status: "SUCCEEDED" };
      }

      if (envelope.type === "domain.life_era.transitioned") {
        const eraTitle = scrubSecrets(String(payload.title || payload.eraTitle || "New Era")).scrubbed;
        const theme = scrubSecrets(String(payload.theme || "")).scrubbed;
        const content = theme
          ? `Entered life era "${eraTitle}": ${theme}`
          : `Entered life era "${eraTitle}"`;
        const sourceRefId = String(payload.eraId || envelope.aggregateId || envelope.eventId);
        const sourceRecordId = await this.archiveSourceRecord({
          userId,
          sourceKind: "life_era",
          sourceRefId,
          excerpt: content,
          occurredAtMs,
        });
        await this.repository.createMemory({
          userId,
          content,
          summary: `Life era: ${eraTitle}`.slice(0, 80),
          memoryType: "episodic_event",
          epistemicKind: "episode",
          domain: "identity",
          source: "behavioral_telemetry",
          confidence: 0.9,
          importance: 0.85,
          occurredStart: occurredAtMs,
          validFrom: occurredAtMs,
          learnedAt: Date.now(),
          txFrom: Date.now(),
          sourceRecordId,
          sourceQuote: content,
          sourceJobId,
          contentHash: sha256Lower(content),
          provenance: {
            sourceActionId: envelope.eventId,
            sourceContext: "outbox_life_era_transition",
          },
        });
        return { status: "SUCCEEDED" };
      }

      if (envelope.type === "domain.chronicle.milestone") {
        const summary = scrubSecrets(String(payload.summary || payload.title || "Milestone")).scrubbed;
        const content = scrubSecrets(String(payload.detail || payload.content || summary)).scrubbed;
        const sourceRefId = String(payload.milestoneId || envelope.aggregateId || envelope.eventId);
        const sourceRecordId = await this.archiveSourceRecord({
          userId,
          sourceKind: "chronicle_event",
          sourceRefId,
          excerpt: content,
          occurredAtMs,
        });
        await this.repository.createMemory({
          userId,
          content,
          summary: summary.slice(0, 80),
          memoryType: "episodic_event",
          epistemicKind: payload.kind === "decision" ? "decision" : "episode",
          domain: "productivity",
          source: "behavioral_telemetry",
          confidence: 0.85,
          importance: 0.78,
          occurredStart: occurredAtMs,
          validFrom: occurredAtMs,
          learnedAt: Date.now(),
          txFrom: Date.now(),
          sourceRecordId,
          sourceQuote: content.slice(0, 300),
          sourceJobId,
          contentHash: sha256Lower(content),
          provenance: {
            sourceActionId: envelope.eventId,
            sourceContext: "outbox_chronicle_milestone",
          },
        });
        return { status: "SUCCEEDED" };
      }

      return { status: "SUCCEEDED" };
    } catch (err: any) {
      return {
        status: "FAILED_RETRYABLE",
        error: err?.message || "MemoryEvidenceConsumer failed",
      };
    }
  }
}
