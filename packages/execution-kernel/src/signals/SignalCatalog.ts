/**
 * SignalCatalog.ts
 * Canonical unified LifeOS Signal Catalog shared across Kernel, Aven, Web, and Mobile.
 * Supports built-in curated signals plus user-defined custom signals (`custom.<slug>`).
 */

export interface SignalDefinition {
  key: string;
  label: string;
  category: "Mind & Energy" | "Physical & Training" | "Deep Work & Study" | "Sleep & Recovery" | "Habits & Discipline";
  categoryKey: "mental" | "physical" | "work" | "sleep" | "habits";
  inputType: "number" | "boolean" | "rating" | "duration";
  defaultDirection: "higher_better" | "lower_better";
  defaultTargetDaysPerWeek: number;
  unit?: string;
}

export const CANONICAL_SIGNAL_CATALOG: SignalDefinition[] = [
  // Mind & Energy
  { key: "mental.energy", label: "Mental Energy", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "/10" },
  { key: "mental.focus", label: "Focus Quality", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "/10" },
  { key: "mental.mood", label: "Mood Rating", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "/10" },
  { key: "mental.stress", label: "Stress Level", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "lower_better", defaultTargetDaysPerWeek: 7, unit: "/10" },
  { key: "mental.anxiety", label: "Anxiety Resilience", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "lower_better", defaultTargetDaysPerWeek: 7, unit: "/10" },

  // Physical & Training
  { key: "physical.gym", label: "Gym & Resistance", category: "Physical & Training", categoryKey: "physical", inputType: "boolean", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 4 },
  { key: "physical.steps", label: "Daily Steps", category: "Physical & Training", categoryKey: "physical", inputType: "number", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 5, unit: "steps" },
  { key: "physical.calories", label: "Calories", category: "Physical & Training", categoryKey: "physical", inputType: "number", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "kcal" },
  { key: "physical.bodyFeeling", label: "Physical Readiness", category: "Physical & Training", categoryKey: "physical", inputType: "rating", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "/10" },

  // Deep Work & Study
  { key: "work.deepWorkHours", label: "Deep Work Hours", category: "Deep Work & Study", categoryKey: "work", inputType: "duration", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 5, unit: "h" },
  { key: "work.coded", label: "Coding Session", category: "Deep Work & Study", categoryKey: "work", inputType: "boolean", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 5 },
  { key: "work.studied", label: "Study Session", category: "Deep Work & Study", categoryKey: "work", inputType: "boolean", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 5 },
  { key: "intellect.reading", label: "Pages Read", category: "Deep Work & Study", categoryKey: "work", inputType: "number", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 5, unit: "pages" },

  // Sleep & Recovery
  { key: "sleep.hours", label: "Sleep Duration", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "duration", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "h" },
  { key: "sleep.quality", label: "Sleep Quality", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "rating", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "/10" },
  { key: "health.hydration", label: "Daily Hydration", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "number", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "L" },
  { key: "health.meditation", label: "Mindfulness Session", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "duration", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7, unit: "min" },

  // Habits & Discipline
  { key: "habits.noFap", label: "Clean Streak", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "higher_better", defaultTargetDaysPerWeek: 7 },
  { key: "habits.socialMediaOveruse", label: "Low Social Media", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "lower_better", defaultTargetDaysPerWeek: 7 },
  { key: "habits.junkFood.had", label: "Avoided Junk Food", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "lower_better", defaultTargetDaysPerWeek: 7 },
];

export const SIGNAL_CATALOG: Record<string, string[]> = {
  mental: ["mental.mood", "mental.energy", "mental.stress", "mental.anxiety", "mental.focus"],
  physical: ["physical.gym", "physical.steps", "physical.calories", "physical.bodyFeeling"],
  work: ["work.coded", "work.studied", "work.deepWorkHours", "intellect.reading"],
  sleep: ["sleep.hours", "sleep.quality", "health.hydration", "health.meditation"],
  habits: ["habits.noFap", "habits.socialMediaOveruse", "habits.junkFood.had"],
};

const SIGNAL_KEY_ALIASES: Record<string, string> = {
  gym: "physical.gym",
  fitness: "physical.gym",
  workout: "physical.gym",
  exercise: "physical.gym",
  "physical.workout": "physical.gym",
  steps: "physical.steps",
  step: "physical.steps",
  daily_step: "physical.steps",
  "daily.step": "physical.steps",
  daily_steps: "physical.steps",
  "daily.steps": "physical.steps",
  calories: "physical.calories",
  "body_feeling": "physical.bodyFeeling",
  sleep: "sleep.hours",
  "sleep.duration": "sleep.hours",
  sleep_hours: "sleep.hours",
  sleep_duration: "sleep.hours",
  sleep_quality: "sleep.quality",
  energy: "mental.energy",
  mental: "mental.energy",
  "mental.energy": "mental.energy",
  mental_energy: "mental.energy",
  mood: "mental.mood",
  stress: "mental.stress",
  anxiety: "mental.anxiety",
  focus: "mental.focus",
  hydration: "health.hydration",
  water: "health.hydration",
  meditation: "health.meditation",
  reading: "intellect.reading",
  deep_work: "work.deepWorkHours",
  deepworkhours: "work.deepWorkHours",
  coded: "work.coded",
  coding: "work.coded",
  studied: "work.studied",
  study: "work.studied",
};

export function getSignalDefinition(key: string): SignalDefinition | undefined {
  return CANONICAL_SIGNAL_CATALOG.find((s) => s.key === key);
}

export function getDefaultTargetDaysPerWeek(key: string): number {
  const canonical = resolveCanonicalSignalKey(key);
  return getSignalDefinition(canonical)?.defaultTargetDaysPerWeek ?? 7;
}

/**
 * Pure catalog-alias resolver (zero regex intent detection).
 * Resolves shortened/aliased keys like "gym", "steps", or "sleep.duration"
 * back to their canonical LifeOS catalog keys.
 */
export function resolveCanonicalSignalKey(
  rawKey: string,
  existingSignals?: Array<{ key?: string }>
): string {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return "";

  const exact = getSignalDefinition(trimmed);
  if (exact) return exact.key;

  const lower = trimmed.toLowerCase();
  const alias = SIGNAL_KEY_ALIASES[lower];
  if (alias) return alias;

  // Preserve exact key from existing draft/goal if matching leaf segment
  if (Array.isArray(existingSignals) && existingSignals.length > 0) {
    const existingExact = existingSignals.find((s) => s?.key === trimmed);
    if (existingExact?.key) return existingExact.key;
    const existingByLeaf = existingSignals.find(
      (s) => s?.key && s.key.toLowerCase().endsWith(`.${lower}`)
    );
    if (existingByLeaf?.key) return existingByLeaf.key;
  }

  return trimmed;
}

export function normalizeCustomSignalKey(raw: string): string {
  const cleaned = String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/^custom\./, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `custom.${cleaned || "signal"}`;
}

/**
 * Decimal-safe weight normalizer.
 * Accepts decimals (0.4, 0.1, 0.25, 0.25), raw weights (4, 1, 2.5, 2.5),
 * or integer percentages (40, 10, 25, 25) and ALWAYS returns integer % summing to 100.
 */
export function normalizeSignalWeights<T extends { weight?: number }>(
  signals: T[]
): Array<T & { weight: number }> {
  if (!Array.isArray(signals) || signals.length === 0) return [];
  const raw = signals.map((s) => {
    const num = Number(s.weight);
    return { ...s, weight: Number.isFinite(num) && num > 0 ? num : 1 };
  });
  const total = raw.reduce((acc, s) => acc + s.weight, 0);
  if (total <= 0) {
    const equal = Math.floor(100 / raw.length);
    return raw.map((s, idx) => ({
      ...s,
      weight: idx === raw.length - 1 ? 100 - equal * (raw.length - 1) : equal,
    }));
  }
  let assigned = 0;
  return raw.map((s, idx) => {
    if (idx === raw.length - 1) {
      return { ...s, weight: Math.max(1, 100 - assigned) };
    }
    const pct = Math.max(1, Math.round((s.weight / total) * 100));
    assigned += pct;
    return { ...s, weight: pct };
  });
}

export type CanonicalPressureBand = "BALANCED" | "ELEVATED" | "STRAINED" | "OVERLOADED";

export function normalizePressureScore100(rawScore: number | undefined | null, fallbackNormalized?: number | null): number {
  if (typeof fallbackNormalized === "number" && Number.isFinite(fallbackNormalized)) {
    return Math.min(100, Math.max(0, Math.round(fallbackNormalized * 100)));
  }
  if (typeof rawScore !== "number" || !Number.isFinite(rawScore)) return 0;
  if (rawScore > 0 && rawScore <= 1) {
    return Math.min(100, Math.max(0, Math.round(rawScore * 100)));
  }
  return Math.min(100, Math.max(0, Math.round(rawScore)));
}

export function classifyPressureBand100(score100: number): CanonicalPressureBand {
  const s = Math.min(100, Math.max(0, Number(score100) || 0));
  if (s >= 83) return "OVERLOADED";
  if (s >= 65) return "STRAINED";
  if (s >= 40) return "ELEVATED";
  return "BALANCED";
}
