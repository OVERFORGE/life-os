/**
 * SubsystemRNGManager — Stream-Isolated Deterministic PRNG Manager
 *
 * Derives independent, isolated PRNG streams from a master simulation seed.
 * Ensures randomness in one subsystem (e.g. notifications) never affects
 * the replay output of another subsystem (e.g. biometrics or task progress).
 */

import { createHash } from "crypto";
import { SeededRNG } from "./seededRng";

export interface DaySubsystemRNGs {
  sleepRng: SeededRNG;
  checkinRng: SeededRNG;
  taskRng: SeededRNG;
  feedbackRng: SeededRNG;
  habitRng: SeededRNG;
  workoutRng: SeededRNG;
  lifeEventRng: SeededRNG;
  energyRng: SeededRNG;
}

function deriveStreamSeed(masterSeed: number, dayIndex: number, streamName: string): number {
  const digest = createHash("sha256")
    .update(`${masterSeed}:${dayIndex}:${streamName}`, "utf8")
    .digest();
  return digest.readUInt32BE(0) || 1;
}

export function deriveDeterministicId(namespace: string, ...parts: Array<string | number>): string {
  const input = [namespace, ...parts.map((p) => String(p))].join(":");
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 24);
}

export class SubsystemRNGManager {
  public readonly energyRng: SeededRNG;
  public readonly taskRng: SeededRNG;
  public readonly environmentRng: SeededRNG;
  public readonly notificationRng: SeededRNG;
  public readonly relationshipRng: SeededRNG;

  constructor(masterSeed: number) {
    const master = new SeededRNG(masterSeed);
    // Fork independent streams with fixed salt offsets
    this.energyRng = master.fork(1001);
    this.taskRng = master.fork(2002);
    this.environmentRng = master.fork(3003);
    this.notificationRng = master.fork(4004);
    this.relationshipRng = master.fork(5005);
  }

  /**
   * Pure stateless per-day stream derivation (Section E / Pause-Resume Determinism).
   * Never mutates cross-day state: forDay(seed, d) returns identical streams whether
   * executed continuously or after pause/resume at day d - 1.
   */
  public static forDay(masterSeed: number, dayIndex: number): DaySubsystemRNGs {
    return {
      sleepRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "sleep")),
      checkinRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "checkin")),
      taskRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "task")),
      feedbackRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "feedback")),
      habitRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "habit")),
      workoutRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "workout")),
      lifeEventRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "lifeEvent")),
      energyRng: new SeededRNG(deriveStreamSeed(masterSeed, dayIndex, "energy")),
    };
  }

  /**
   * Derive a fresh PRNG for a specific tick step if needed.
   */
  public forTick(tick: number): SubsystemRNGManager {
    return new SubsystemRNGManager(this.energyRng.nextInt(1, 1000000) + tick);
  }
}
