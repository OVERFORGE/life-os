/**
 * LifeEraEngine.ts
 * Phase 4 — Canonical LifeEra Segmentation & Narrative Engine.
 *
 * Consumes committed StateHistoryBlock[] and segments them into macro LifeEra chapters.
 * Adapts [1..10] MAD volatility denominator (3.5) cleanly to normalized [0..1] MAD (0.39).
 */

import { StateHistoryBlock } from "./StateHistoryEngine";
import { clamp01 } from "../pipeline/CanonicalPipelineContracts";

export type LifeDirection = "up" | "down" | "flat" | "chaotic";

export interface EraNarrative {
  title: string;
  subtitle: string;
  theme: string;
  story: string;
  risks: string[];
  opportunities: string[];
}

export interface CanonicalLifeEra {
  eraId: string;
  fromDate: string;
  toDate: string | null;
  blocks: StateHistoryBlock[];
  dominantState: StateHistoryBlock["state"];
  direction: LifeDirection;
  volatility: number;
  stability: number;
  confidence: number;
  summaryVector: {
    avgCapacity: number | null;
    avgStrain: number | null;
    avgSleepRecovery: number | null;
    avgMood: number | null;
    avgExecutionVelocity: number | null;
  };
  narrative: EraNarrative;
}

function avgNullable(vals: Array<number | null | undefined>): number | null {
  const valid = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (valid.length === 0) return null;
  return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(4));
}

function computeMAD(vals: number[]): number {
  if (vals.length === 0) return 0;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  return vals.reduce((sum, v) => sum + Math.abs(v - mean), 0) / vals.length;
}

export class LifeEraEngine {
  private static instance: LifeEraEngine;
  private static readonly NORMALIZED_MAD_DENOMINATOR = 0.39;

  static getInstance(): LifeEraEngine {
    if (!LifeEraEngine.instance) {
      LifeEraEngine.instance = new LifeEraEngine();
    }
    return LifeEraEngine.instance;
  }

  public segment(blocks: StateHistoryBlock[]): CanonicalLifeEra[] {
    if (!blocks || blocks.length === 0) return [];

    const eras: CanonicalLifeEra[] = [];
    let buffer: StateHistoryBlock[] = [];

    const flush = () => {
      if (buffer.length === 0) return;
      const dominantState = this.dominantState(buffer);
      const volatility = this.computeVolatility(buffer);
      const stability = Number(clamp01(1 - volatility).toFixed(4));
      const direction = this.computeDirection(buffer, volatility);
      const summaryVector = {
        avgCapacity: avgNullable(buffer.map((b) => b.avgCapacity)),
        avgStrain: avgNullable(buffer.map((b) => b.avgStrain)),
        avgSleepRecovery: avgNullable(buffer.map((b) => b.avgSleepRecovery)),
        avgMood: avgNullable(buffer.map((b) => b.avgMood)),
        avgExecutionVelocity: avgNullable(buffer.map((b) => b.avgExecutionVelocity)),
      };
      const confidence = Number(
        (buffer.reduce((sum, b) => sum + b.confidence, 0) / buffer.length).toFixed(4)
      );
      const eraId = `${buffer[0].startDate}_${buffer[buffer.length - 1].endDate ?? "now"}`;

      const draft: Omit<CanonicalLifeEra, "narrative"> = {
        eraId,
        fromDate: buffer[0].startDate,
        toDate: buffer[buffer.length - 1].endDate ?? null,
        blocks: [...buffer],
        dominantState,
        direction,
        volatility,
        stability,
        confidence,
        summaryVector,
      };

      eras.push({
        ...draft,
        narrative: this.nameEra(draft),
      });
      buffer = [];
    };

    for (const block of blocks) {
      if (buffer.length === 0) {
        buffer.push(block);
        continue;
      }
      const prev = buffer[buffer.length - 1];
      if (this.shouldBreakEra(prev, block, buffer)) {
        flush();
      }
      buffer.push(block);
    }

    flush();
    return eras;
  }

  private shouldBreakEra(
    prev: StateHistoryBlock,
    next: StateHistoryBlock,
    buffer: StateHistoryBlock[]
  ): boolean {
    if (
      (prev.state === "FocusedExecution" || prev.state === "HighMomentum") &&
      next.state === "Burnout"
    ) {
      return true;
    }
    if (prev.state === "Stable" && (next.state === "Stagnant" || next.state === "Burnout")) {
      return true;
    }
    if (prev.state === "Recovery" && next.state === "Stable") {
      return true;
    }
    if (prev.confidence - next.confidence > 0.30) {
      return true;
    }
    if (next.durationDays > 45 && (next.state === "Stagnant" || next.state === "Burnout")) {
      return true;
    }
    const eraStartMs = new Date(buffer[0].startDate).getTime();
    const nextStartMs = new Date(next.startDate).getTime();
    if (Number.isFinite(eraStartMs) && Number.isFinite(nextStartMs)) {
      const days = (nextStartMs - eraStartMs) / 86_400_000;
      if (days > 120) return true;
    }
    if (buffer.length >= 4) {
      const last4 = buffer.slice(-4).map((b) => b.state).join(",");
      if (
        last4.includes("Stable") &&
        last4.includes("Stagnant") &&
        last4.includes("Recovery")
      ) {
        return true;
      }
    }
    return false;
  }

  private computeVolatility(blocks: StateHistoryBlock[]): number {
    const moods = blocks.map((b) => b.avgMood ?? 0.55);
    const caps = blocks.map((b) => b.avgCapacity ?? 0.55);
    const madSum = computeMAD(moods) + computeMAD(caps);
    return Number(clamp01(madSum / LifeEraEngine.NORMALIZED_MAD_DENOMINATOR).toFixed(4));
  }

  private computeDirection(blocks: StateHistoryBlock[], volatility: number): LifeDirection {
    if (blocks.length < 2) return "flat";
    const first = blocks[0];
    const last = blocks[blocks.length - 1];
    const moodDelta = (last.avgMood ?? 0.55) - (first.avgMood ?? 0.55);
    const capDelta = (last.avgCapacity ?? 0.55) - (first.avgCapacity ?? 0.55);
    const delta = moodDelta + capDelta;
    if (delta > 0.12) return "up";
    if (delta < -0.12) return "down";
    if (volatility > 0.50) return "chaotic";
    return "flat";
  }

  private dominantState(blocks: StateHistoryBlock[]): StateHistoryBlock["state"] {
    const counts: Record<string, number> = {};
    for (const b of blocks) {
      counts[b.state] = (counts[b.state] || 0) + b.durationDays;
    }
    let winner = blocks[0].state;
    let maxDays = -1;
    for (const [state, days] of Object.entries(counts)) {
      if (days > maxDays) {
        maxDays = days;
        winner = state as StateHistoryBlock["state"];
      }
    }
    return winner;
  }

  public nameEra(era: Omit<CanonicalLifeEra, "narrative">): EraNarrative {
    const { dominantState, direction, volatility, stability, blocks } = era;
    const duration = blocks.reduce((sum, b) => sum + b.durationDays, 0);
    const isLong = duration > 90;
    const isChaotic = volatility > 0.6;
    const isStagnantHeavy =
      blocks.filter((b) => b.state === "Stagnant").length > blocks.length * 0.3;

    if (blocks.some((b) => b.contextMode === "sprint")) {
      return {
        title: "The Crucible",
        subtitle: "Intentional high-velocity focus under protected constraints",
        theme: "Sprint & Conquest",
        story:
          "You entered an intentional sprint season, trading transient comfort for breakthrough velocity while guarding sleep and recovery floors.",
        risks: ["Over-extending beyond the sprint window", "Post-sprint rebound fatigue"],
        opportunities: ["Consolidate major milestone breakthroughs", "Transition into recovery"],
      };
    }

    if (blocks.some((b) => b.contextMode === "sanctuary")) {
      return {
        title: "The Sanctuary",
        subtitle: "Sacred pause and nervous system restoration",
        theme: "Sanctuary & Healing",
        story:
          "An intentional retreat from urgency to allow autonomic restoration and deep grounding.",
        risks: ["Prematurely reintroducing heavy demands"],
        opportunities: ["Deep biological and psychological rejuvenation"],
      };
    }

    if (blocks.some((b) => b.contextMode === "sabbatical")) {
      return {
        title: "The Sabbatical",
        subtitle: "Strategic pause for perspective, exploration, and renewal",
        theme: "Perspective & Renewal",
        story:
          "Execution metrics and habit decay were frozen to make room for exploration and genuine rest.",
        risks: ["Difficulty establishing reentry trajectory"],
        opportunities: ["Synthesizing long-term vision", "Returning with renewed clarity"],
      };
    }

    if (dominantState === "Burnout") {
      return {
        title: "The Burnout Cycle",
        subtitle: "Output exceeded recovery for too long",
        theme: "Overextension",
        story:
          "This period reflects sustained strain outpacing recovery capacity until a slowdown became necessary.",
        risks: ["Chronic exhaustion", "Long recovery debt"],
        opportunities: ["Redesign workload", "Rebuild sustainable routines"],
      };
    }

    if (dominantState === "Stagnant") {
      return {
        title: "The Low Tide",
        subtitle: "Low output and low internal drive",
        theme: "Contraction",
        story:
          "Reduced energy, mood, and execution momentum characterized this chapter.",
        risks: ["Avoidance loops", "Confidence erosion"],
        opportunities: ["Small consistent wins", "Lower activation energy for action"],
      };
    }

    if (
      (dominantState === "HighMomentum" || dominantState === "Stable") &&
      direction === "up" &&
      stability > 0.75 &&
      !isStagnantHeavy
    ) {
      return {
        title: "The Harvest",
        subtitle: "Compounding returns and peak flow",
        theme: "Realization",
        story:
          "Your systems, capacity, and execution are compounding simultaneously at high stability.",
        risks: ["Neglecting restorative boundaries"],
        opportunities: ["Codify what works into permanent habits"],
      };
    }

    if (direction === "up" && stability > 0.45 && !isStagnantHeavy) {
      return {
        title: "The Ascent",
        subtitle: "Momentum is compounding",
        theme: "Growth",
        story: "Clear upward trajectory in capacity, mood, and execution consistency.",
        risks: ["Overextension during rapid acceleration"],
        opportunities: ["Lock in systems", "Protect restorative boundaries"],
      };
    }

    if (dominantState === "Stable" && isLong && direction === "flat") {
      return {
        title: "The Long Plateau",
        subtitle: "Stable, but not meaningfully progressing",
        theme: "Stagnation",
        story: "Maintaining steady routines without compounding upward momentum.",
        risks: ["Invisible stagnation", "Slow decay of ambition"],
        opportunities: ["Introduce deliberate challenges"],
      };
    }

    if (isStagnantHeavy || (dominantState === "Stable" && isChaotic && direction !== "up")) {
      return {
        title: "The Drift",
        subtitle: "Structure exists, direction does not",
        theme: "Entropy",
        story: "Inconsistency and scattered focus diluted strategic momentum.",
        risks: ["Time leakage", "False productivity"],
        opportunities: ["Re-clarify priorities", "Reduce cognitive load"],
      };
    }

    if (dominantState === "Recovery") {
      return {
        title: "The Rebuild",
        subtitle: "Stability is being reconstructed",
        theme: "Restoration",
        story: "Deliberate downshifting and repair to rebuild capacity.",
        risks: ["Returning to overload too fast"],
        opportunities: ["Build antifragile routines"],
      };
    }

    return {
      title: "The Holding Pattern",
      subtitle: "Neither collapsing nor compounding",
      theme: "Neutral",
      story: "A transitional chapter with steady baseline operation.",
      risks: ["Drifting without noticing"],
      opportunities: ["Introduce intentionality"],
    };
  }
}

export const lifeEraEngine = LifeEraEngine.getInstance();
