/**
 * StateHistoryConsumer.ts
 * Phase 4 — Canonical Outbox Consumer updating StateDailySnapshotModel, StateHistoryModel, and LifeEraModel.
 */

import { ICanonicalConsumer } from "./ConsumerRegistry";
import {
  ICanonicalEventEnvelope,
  ConsumerExecutionStatus,
} from "../contracts/CanonicalEventContracts";
import { TelemetryIngestionService } from "../../telemetry/TelemetryIngestionService";
import { WorldModelV2 } from "../../worldv2/WorldModelV2";
import { stateHistoryEngine, StateHistoryBlock } from "../../worldv2/StateHistoryEngine";
import { lifeEraEngine } from "../../worldv2/LifeEraEngine";
import { StateDailySnapshotModel } from "../../../../../apps/web/server/db/models/StateDailySnapshotModel";
import { StateHistoryModel } from "../../../../../apps/web/server/db/models/StateHistoryModel";
import { LifeEraModel } from "../../../../../apps/web/server/db/models/LifeEraModel";

export interface StateHistoryConsumerDependencies {
  dailySnapshotModel?: any;
  stateHistoryModel?: any;
  lifeEraModel?: any;
  telemetryIngestionService?: TelemetryIngestionService;
  worldModel?: WorldModelV2;
}

export class StateHistoryConsumer implements ICanonicalConsumer {
  public name = "StateHistoryConsumer";
  public targetCategories = ["DOMAIN_EVENT" as const];
  public targetTypes = [
    "domain.daily_log.updated",
    "domain.daily_session.woke",
    "domain.daily_session.slept",
    "domain.daily_session.auto_closed",
    "domain.energy_checkin.logged",
    "domain.state_history.committed",
  ];

  private dailySnapshotModel: any;
  private stateHistoryModel: any;
  private lifeEraModel: any;
  private telemetryIngestionService?: TelemetryIngestionService;
  private worldModel?: WorldModelV2;

  constructor(deps?: StateHistoryConsumerDependencies) {
    this.dailySnapshotModel = deps?.dailySnapshotModel || StateDailySnapshotModel;
    this.stateHistoryModel = deps?.stateHistoryModel || StateHistoryModel;
    this.lifeEraModel = deps?.lifeEraModel || LifeEraModel;
    this.telemetryIngestionService = deps?.telemetryIngestionService;
    this.worldModel = deps?.worldModel;
  }

  public async process(
    envelope: ICanonicalEventEnvelope,
    _leaseGeneration: number
  ): Promise<{ status: ConsumerExecutionStatus; error?: string }> {
    try {
      const userId = envelope.userId;
      if (!userId) return { status: "SUCCEEDED" };

      const ts = envelope.occurredAt ? new Date(envelope.occurredAt).getTime() : Date.now();
      const dateStr =
        typeof envelope.payload?.date === "string"
          ? envelope.payload.date
          : new Date(ts).toISOString().slice(0, 10);

      const telemetrySvc = this.telemetryIngestionService || TelemetryIngestionService.getInstance();
      const worldModel = this.worldModel || WorldModelV2.getInstance();
      const telemetry = await telemetrySvc.ingestTelemetry(userId, ts);
      const kernelSnapshot = worldModel.computeKernelSnapshot({
        userId,
        generationTimestamp: ts,
        quality: telemetry.telemetryQuality,
        observations: telemetry.observations,
        dailyLogs: telemetry.raw14DayLogs,
        tasks: telemetry.activeTasks,
        goals: telemetry.activeGoals,
        personalBaseline: telemetry.personalBaseline ?? null,
        sleepRecovery: telemetry.sleepRecovery ?? null,
      });

      const lifeState = kernelSnapshot.subsystems.lifeState;
      const topScore = lifeState.diagnostics?.candidateScores?.[lifeState.state] ?? 0;

      // Load current open StateHistoryBlock if any
      const openDoc = await this.stateHistoryModel
        .findOne({ userId, endDate: null })
        .sort({ startDate: -1 })
        .lean?.() ?? null;

      const sameDayAlreadyCommitted =
        Boolean(openDoc?.lastCommittedDate && openDoc.lastCommittedDate === dateStr);

      const prevBlock: StateHistoryBlock | null = openDoc
        ? {
            state: openDoc.state,
            startDate: openDoc.startDate,
            endDate: openDoc.endDate ?? null,
            durationDays: openDoc.durationDays ?? 1,
            contextMode: openDoc.contextMode ?? null,
            confidence: openDoc.confidence ?? 0.5,
            avgCapacity: openDoc.avgCapacity ?? null,
            avgStrain: openDoc.avgStrain ?? null,
            avgSleepRecovery: openDoc.avgSleepRecovery ?? null,
            avgExecutionVelocity: openDoc.avgExecutionVelocity ?? null,
            avgMood: openDoc.avgMood ?? null,
            pendingCandidateState: openDoc.pendingCandidateState ?? null,
            pendingDays: openDoc.pendingDays ?? 0,
            lastCommittedScore: openDoc.lastCommittedScore ?? 0,
            reason: openDoc.reason ?? "",
          }
        : null;

      const stepResult = sameDayAlreadyCommitted
        ? {
            committedState: prevBlock!.state,
            closedBlock: null,
            activeBlock: prevBlock,
          }
        : stateHistoryEngine.step(prevBlock, {
            date: dateStr,
            candidateState: lifeState.state,
            candidateScore: topScore,
            confidence: lifeState.confidence,
            skipStateHistoryCommit: lifeState.skipStateHistoryCommit,
            capacityScore: lifeState.mentalState?.energyLevel ?? null,
            strainScore: lifeState.mentalState?.stressLevel ?? null,
            sleepRecoveryScore: telemetry.sleepRecovery?.recoveryScore?.value ?? null,
            reason: lifeState.explanation,
          });

      // Upsert StateDailySnapshotModel
      await this.dailySnapshotModel.findOneAndUpdate(
        { userId, date: dateStr },
        {
          $set: {
            candidateState: lifeState.state,
            committedState: stepResult.committedState,
            candidateScore: topScore,
            confidence: lifeState.confidence,
            skipStateHistoryCommit: Boolean(lifeState.skipStateHistoryCommit),
            capacityScore: lifeState.mentalState?.energyLevel ?? null,
            sleepRecoveryScore: telemetry.sleepRecovery?.recoveryScore?.value ?? null,
            strainScore: lifeState.mentalState?.stressLevel ?? null,
            evidence: lifeState.evidence ?? [],
            lastEventId: envelope.eventId,
          },
        },
        { upsert: true, new: true }
      );

      // Persist closed / active StateHistoryBlock when not skipped
      if (!lifeState.skipStateHistoryCommit && !sameDayAlreadyCommitted) {
        if (stepResult.closedBlock && openDoc?._id) {
          await this.stateHistoryModel.updateOne(
            { _id: openDoc._id },
            { $set: { ...stepResult.closedBlock, lastCommittedDate: dateStr, lastEventId: envelope.eventId } }
          );
        }
        if (stepResult.activeBlock) {
          if (openDoc?._id && !stepResult.closedBlock) {
            await this.stateHistoryModel.updateOne(
              { _id: openDoc._id },
              { $set: { ...stepResult.activeBlock, lastCommittedDate: dateStr, lastEventId: envelope.eventId } }
            );
          } else {
            await this.stateHistoryModel.create({
              userId,
              ...stepResult.activeBlock,
              lastCommittedDate: dateStr,
              lastEventId: envelope.eventId,
            });
          }
        }

        // Recompute LifeEras from recent StateHistory blocks
        const allBlocks = await this.stateHistoryModel
          .find({ userId })
          .sort({ startDate: 1 })
          .lean?.();
        if (Array.isArray(allBlocks) && allBlocks.length > 0) {
          const eras = lifeEraEngine.segment(allBlocks);
          for (const era of eras) {
            await this.lifeEraModel.findOneAndUpdate(
              { userId, eraId: era.eraId },
              {
                $set: {
                  fromDate: era.fromDate,
                  toDate: era.toDate,
                  dominantState: era.dominantState,
                  direction: era.direction,
                  volatility: era.volatility,
                  stability: era.stability,
                  confidence: era.confidence,
                  title: era.narrative.title,
                  subtitle: era.narrative.subtitle,
                  theme: era.narrative.theme,
                  story: era.narrative.story,
                  risks: era.narrative.risks,
                  opportunities: era.narrative.opportunities,
                  summaryVector: era.summaryVector,
                  lastEventId: envelope.eventId,
                },
              },
              { upsert: true, new: true }
            );
          }
        }
      }

      return { status: "SUCCEEDED" };
    } catch (err: any) {
      return {
        status: "FAILED_RETRYABLE",
        error: err?.message || "StateHistoryConsumer execution failed",
      };
    }
  }
}
