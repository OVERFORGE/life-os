/**
 * BehavioralIntelligenceConsumer.ts
 * 
 * Milestone B — Phase B3: Work Package 4 / Loop 7
 * Canonical Behavioral Intelligence Consumer
 * 
 * Consumes:
 * - domain.task.completed, domain.task.created, domain.task.deferred
 * - domain.signal.logged
 * - domain.physical.workout_logged, domain.health.workout_logged
 * 
 * Strict Invariants:
 * 1. Option C Ingestion: Out-of-order retention guaranteed.
 * 2. Deterministic Observation Identity: obs_{aggregateType}_{aggregateId}_v{aggregateVersion}_{eventOrdinal}.
 * 3. Authoritative Journaling: Journal status updated to APPLIED strictly after profile incorporated.
 * 4. Eviction Safety: Redelivery after ring buffer eviction uses journal to skip metric duplication.
 */

import { ICanonicalConsumer } from "./ConsumerRegistry";
import {
  ICanonicalEventEnvelope,
  ConsumerExecutionStatus,
} from "../contracts/CanonicalEventContracts";
import {
  BehavioralProfileRepository,
  BehavioralObservationDraft,
} from "../../learning/BehavioralProfileRepository";
import { taskEnergyEstimator } from "../../worldv2/TaskEnergyEstimator";
import { LearnedArchetypeStats } from "../../pipeline/CanonicalPipelineContracts";

export interface BehavioralIntelligenceConsumerDependencies {
  profileRepository?: BehavioralProfileRepository;
  profileModel?: any;
}

export class BehavioralIntelligenceConsumer implements ICanonicalConsumer {
  public name = "BehavioralIntelligenceConsumer";
  public targetCategories = ["DOMAIN_EVENT" as const, "OBSERVATION_EVENT" as const];
  public targetTypes = [
    "domain.task.completed",
    "domain.task.created",
    "domain.task.deferred",
    "domain.task.energy_feedback",
    "domain.signal.logged",
    "domain.health.workout_logged",
    "domain.physical.workout_logged",
    "domain.daily_log.updated",
    "domain.nutrition.logged",
    "domain.weight.logged",
  ];

  private repository: BehavioralProfileRepository;
  private profileModel?: any;

  constructor(deps?: BehavioralIntelligenceConsumerDependencies) {
    this.repository = deps?.profileRepository || BehavioralProfileRepository.getInstance();
    this.profileModel = deps?.profileModel;
  }

  public async process(
    envelope: ICanonicalEventEnvelope,
    _leaseGeneration: number
  ): Promise<{ status: ConsumerExecutionStatus; error?: string }> {
    try {
      const payload = envelope.payload || {};
      const observationId = `obs_${envelope.aggregateType}_${envelope.aggregateId}_v${envelope.aggregateVersion}_${envelope.eventOrdinal}`;

      // Category derivation
      let category: BehavioralObservationDraft["category"] = "EXECUTION";
      if (envelope.type.startsWith("domain.task.")) {
        category = "EXECUTION";
      } else if (envelope.type.includes("workout") || envelope.type.includes("nutrition") || envelope.type.includes("weight")) {
        category = "PHYSICAL";
      } else if (envelope.type === "domain.daily_log.updated") {
        const sections = Array.isArray(payload.updatedSections) ? payload.updatedSections : [];
        if (sections.includes("mental") || sections.includes("work")) {
          category = "COGNITIVE";
        } else if (sections.includes("sleep")) {
          category = "ROUTINE";
        } else {
          category = "PHYSICAL";
        }
      } else if (envelope.type.includes("signal")) {
        const key = payload.key || "";
        if (["energy", "mood", "stress", "focus", "deepWorkHours", "anxiety"].includes(key)) {
          category = "COGNITIVE";
        } else if (["sleepHours", "sleepTime", "wakeTime"].includes(key)) {
          category = "ROUTINE";
        } else {
          category = "PHYSICAL";
        }
      }

      const draft: BehavioralObservationDraft = {
        observationId,
        userId: envelope.userId,
        source: envelope.aggregateType,
        category,
        type: envelope.type,
        causalSequence: envelope.causalSequence,
        observedAt: envelope.occurredAt ? new Date(envelope.occurredAt) : new Date(),
        data: {
          ...payload,
          aggregateId: envelope.aggregateId,
          causalSequence: envelope.causalSequence,
        },
      };

      const result = await this.repository.ingestObservation(draft);

      if (
        (result.status === "SUCCEEDED" || result.status === "SKIPPED_ALREADY_APPLIED") &&
        (envelope.type === "domain.task.energy_feedback" ||
          (envelope.type === "domain.task.completed" && payload.actualEnergyCost !== undefined))
      ) {
        await this.updateLearnedTaskArchetype(
          envelope.userId,
          payload,
          envelope.occurredAt ? new Date(envelope.occurredAt).getTime() : Date.now()
        );
      }

      if (result.status === "SUCCEEDED" || result.status === "SKIPPED_ALREADY_APPLIED") {
        return { status: "SUCCEEDED" };
      }

      if (result.status === "CONCURRENT_CONFLICT_RETRY") {
        return {
          status: "FAILED_RETRYABLE",
          error: "CAS projectionRevision conflict; retryable",
        };
      }

      return { status: "SUCCEEDED" };
    } catch (err: any) {
      return {
        status: "FAILED_RETRYABLE",
        error: err?.message || "BehavioralIntelligenceConsumer failed",
      };
    }
  }

  private async updateLearnedTaskArchetype(
    userId: string,
    payload: Record<string, any>,
    observedAtMs: number
  ): Promise<void> {
    const actualCost = payload.actualEnergyCost ?? payload.energyCost ?? payload.taskDifficulty;
    if (actualCost === undefined || actualCost === null) return;

    try {
      const BehavioralProfile =
        this.profileModel ||
        (await import("../../../../../apps/web/server/db/models/BehavioralProfile")).BehavioralProfile;
      const profile = (await BehavioralProfile.findOne({ userId })
        .select("learnedTaskArchetypes")
        .lean()) as { learnedTaskArchetypes?: LearnedArchetypeStats[] } | null;

      const duration =
        Number(payload.estimatedDuration ?? payload.actualDuration ?? payload.actualDurationMinutes ?? 30) || 30;
      const categoryKey = String(payload.categoryKey || payload.goalCategory || "general");
      const list = Array.isArray(profile?.learnedTaskArchetypes)
        ? [...profile!.learnedTaskArchetypes]
        : [];

      const est = taskEnergyEstimator.estimate({
        estimatedDuration: duration,
        categoryKey,
      });
      const idx = list.findIndex((a) => a.archetypeKey === est.archetypeKey);
      const updated = taskEnergyEstimator.updateArchetypeFromFeedback(
        idx >= 0 ? list[idx] : null,
        actualCost,
        categoryKey,
        duration,
        observedAtMs
      );
      if (!updated) return;

      if (idx >= 0) list[idx] = updated;
      else list.push(updated);

      await BehavioralProfile.findOneAndUpdate(
        { userId },
        { $set: { learnedTaskArchetypes: list, lastRecalculatedAt: new Date(observedAtMs) } },
        { upsert: true }
      );
    } catch {
      // Non-blocking when running in isolated mock repository tests
    }
  }
}

