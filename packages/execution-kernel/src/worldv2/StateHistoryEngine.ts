/**
 * StateHistoryEngine.ts
 * Phase 4 — Canonical Hysteresis & StateHistory Compression Engine.
 *
 * Pure, deterministic state-transition stabilizer:
 * - Skips commit on InsufficientData (never fabricates transitions on missing telemetry)
 * - Enforces MIN_DAYS per state + DECISIVE_SCORE_MARGIN (0.08)
 * - Supports Acute Burnout Protection Bypass (score >= 0.82 && confidence >= 0.65)
 * - Enforces MAX_BLOCK_DAYS (45) cap
 */

import { LIFESTATE_HYSTERESIS_CONSTANTS } from "../pipeline/PipelineConstants";
import { LifeState } from "./LifeStateEngine";

export interface DailyStateEvaluationInput {
  date: string; // YYYY-MM-DD
  candidateState: LifeState;
  candidateScore: number;
  confidence: number;
  skipStateHistoryCommit?: boolean;
  contextMode?: string | null;
  capacityScore?: number | null;
  strainScore?: number | null;
  sleepRecoveryScore?: number | null;
  executionVelocity?: number | null;
  moodScore?: number | null;
  reason?: string;
}

export interface StateHistoryBlock {
  state: Exclude<LifeState, "InsufficientData">;
  startDate: string;
  endDate: string | null;
  durationDays: number;
  contextMode: string | null;
  confidence: number;
  avgCapacity: number | null;
  avgStrain: number | null;
  avgSleepRecovery: number | null;
  avgExecutionVelocity: number | null;
  avgMood: number | null;
  pendingCandidateState: LifeState | null;
  pendingDays: number;
  lastCommittedScore: number;
  reason: string;
}

function updateRunningAvg(
  prevAvg: number | null,
  prevCount: number,
  nextVal: number | null | undefined
): number | null {
  if (typeof nextVal !== "number" || !Number.isFinite(nextVal)) return prevAvg;
  if (prevAvg === null || prevCount <= 0) return Number(nextVal.toFixed(4));
  return Number(((prevAvg * prevCount + nextVal) / (prevCount + 1)).toFixed(4));
}

export class StateHistoryEngine {
  private static instance: StateHistoryEngine;

  static getInstance(): StateHistoryEngine {
    if (!StateHistoryEngine.instance) {
      StateHistoryEngine.instance = new StateHistoryEngine();
    }
    return StateHistoryEngine.instance;
  }

  /**
   * Evaluates one chronological day against the current active block.
   * Returns `{ committedState, closedBlock, activeBlock }`.
   */
  public step(
    prevBlock: StateHistoryBlock | null,
    day: DailyStateEvaluationInput
  ): {
    committedState: LifeState;
    closedBlock: StateHistoryBlock | null;
    activeBlock: StateHistoryBlock | null;
  } {
    if (day.skipStateHistoryCommit || day.candidateState === "InsufficientData") {
      return {
        committedState: prevBlock ? prevBlock.state : "InsufficientData",
        closedBlock: null,
        activeBlock: prevBlock,
      };
    }

    const candidate = day.candidateState as Exclude<LifeState, "InsufficientData">;

    if (!prevBlock) {
      const fresh: StateHistoryBlock = {
        state: candidate,
        startDate: day.date,
        endDate: null,
        durationDays: 1,
        contextMode: day.contextMode ?? null,
        confidence: day.confidence,
        avgCapacity: day.capacityScore ?? null,
        avgStrain: day.strainScore ?? null,
        avgSleepRecovery: day.sleepRecoveryScore ?? null,
        avgExecutionVelocity: day.executionVelocity ?? null,
        avgMood: day.moodScore ?? null,
        pendingCandidateState: null,
        pendingDays: 0,
        lastCommittedScore: day.candidateScore,
        reason: day.reason || `Initial ${candidate} state committed`,
      };
      return { committedState: candidate, closedBlock: null, activeBlock: fresh };
    }

    // Same state: extend or split at MAX_BLOCK_DAYS
    if (candidate === prevBlock.state) {
      if (prevBlock.durationDays >= LIFESTATE_HYSTERESIS_CONSTANTS.MAX_BLOCK_DAYS) {
        const closed: StateHistoryBlock = {
          ...prevBlock,
          endDate: prevBlock.endDate ?? day.date,
          pendingCandidateState: null,
          pendingDays: 0,
        };
        const nextBlock: StateHistoryBlock = {
          state: candidate,
          startDate: day.date,
          endDate: null,
          durationDays: 1,
          contextMode: day.contextMode ?? null,
          confidence: day.confidence,
          avgCapacity: day.capacityScore ?? null,
          avgStrain: day.strainScore ?? null,
          avgSleepRecovery: day.sleepRecoveryScore ?? null,
          avgExecutionVelocity: day.executionVelocity ?? null,
          avgMood: day.moodScore ?? null,
          pendingCandidateState: null,
          pendingDays: 0,
          lastCommittedScore: day.candidateScore,
          reason: `Max block length (${LIFESTATE_HYSTERESIS_CONSTANTS.MAX_BLOCK_DAYS}d) reached; continued ${candidate}`,
        };
        return { committedState: candidate, closedBlock: closed, activeBlock: nextBlock };
      }

      const n = prevBlock.durationDays;
      const extended: StateHistoryBlock = {
        ...prevBlock,
        endDate: null,
        durationDays: n + 1,
        contextMode: day.contextMode ?? prevBlock.contextMode,
        confidence: Number(((prevBlock.confidence * n + day.confidence) / (n + 1)).toFixed(4)),
        avgCapacity: updateRunningAvg(prevBlock.avgCapacity, n, day.capacityScore),
        avgStrain: updateRunningAvg(prevBlock.avgStrain, n, day.strainScore),
        avgSleepRecovery: updateRunningAvg(prevBlock.avgSleepRecovery, n, day.sleepRecoveryScore),
        avgExecutionVelocity: updateRunningAvg(prevBlock.avgExecutionVelocity, n, day.executionVelocity),
        avgMood: updateRunningAvg(prevBlock.avgMood, n, day.moodScore),
        pendingCandidateState: null,
        pendingDays: 0,
        lastCommittedScore: day.candidateScore,
      };
      return { committedState: prevBlock.state, closedBlock: null, activeBlock: extended };
    }

    // Different candidate state: evaluate Acute Burnout Bypass or Decisive Dominance
    const acuteBurnoutBypass =
      candidate === "Burnout" &&
      day.candidateScore >= LIFESTATE_HYSTERESIS_CONSTANTS.ACUTE_BURNOUT_SCORE &&
      day.confidence >= LIFESTATE_HYSTERESIS_CONSTANTS.ACUTE_BURNOUT_MIN_CONFIDENCE;

    const pendingDays =
      prevBlock.pendingCandidateState === candidate ? prevBlock.pendingDays + 1 : 1;
    const minDays =
      LIFESTATE_HYSTERESIS_CONSTANTS.MIN_DAYS[candidate] ?? 2;
    const margin = day.candidateScore - prevBlock.lastCommittedScore;

    const decisiveDominance =
      margin >= LIFESTATE_HYSTERESIS_CONSTANTS.DECISIVE_SCORE_MARGIN &&
      pendingDays >= minDays;

    if (acuteBurnoutBypass || decisiveDominance) {
      const closed: StateHistoryBlock = {
        ...prevBlock,
        endDate: day.date,
        pendingCandidateState: null,
        pendingDays: 0,
      };
      const nextBlock: StateHistoryBlock = {
        state: candidate,
        startDate: day.date,
        endDate: null,
        durationDays: 1,
        contextMode: day.contextMode ?? null,
        confidence: day.confidence,
        avgCapacity: day.capacityScore ?? null,
        avgStrain: day.strainScore ?? null,
        avgSleepRecovery: day.sleepRecoveryScore ?? null,
        avgExecutionVelocity: day.executionVelocity ?? null,
        avgMood: day.moodScore ?? null,
        pendingCandidateState: null,
        pendingDays: 0,
        lastCommittedScore: day.candidateScore,
        reason: acuteBurnoutBypass
          ? `Acute Burnout protection bypass triggered (score=${day.candidateScore.toFixed(2)})`
          : `Decisive transition from ${prevBlock.state} to ${candidate} after ${pendingDays}d`,
      };
      return { committedState: candidate, closedBlock: closed, activeBlock: nextBlock };
    }

    // Hold previous state while recording pending candidate streak
    const n = prevBlock.durationDays;
    const held: StateHistoryBlock = {
      ...prevBlock,
      durationDays: n + 1,
      confidence: Number(((prevBlock.confidence * n + day.confidence) / (n + 1)).toFixed(4)),
      avgCapacity: updateRunningAvg(prevBlock.avgCapacity, n, day.capacityScore),
      avgStrain: updateRunningAvg(prevBlock.avgStrain, n, day.strainScore),
      avgSleepRecovery: updateRunningAvg(prevBlock.avgSleepRecovery, n, day.sleepRecoveryScore),
      avgExecutionVelocity: updateRunningAvg(prevBlock.avgExecutionVelocity, n, day.executionVelocity),
      avgMood: updateRunningAvg(prevBlock.avgMood, n, day.moodScore),
      pendingCandidateState: candidate,
      pendingDays,
    };
    return { committedState: prevBlock.state, closedBlock: null, activeBlock: held };
  }

  /**
   * Replays an ordered list of daily evaluations deterministically into compressed blocks.
   */
  public compressSequence(days: DailyStateEvaluationInput[]): StateHistoryBlock[] {
    const blocks: StateHistoryBlock[] = [];
    let active: StateHistoryBlock | null = null;

    for (const day of days) {
      const { closedBlock, activeBlock } = this.step(active, day);
      if (closedBlock) {
        blocks.push(closedBlock);
      }
      active = activeBlock;
    }

    if (active) {
      blocks.push(active);
    }

    return blocks;
  }
}

export const stateHistoryEngine = StateHistoryEngine.getInstance();
