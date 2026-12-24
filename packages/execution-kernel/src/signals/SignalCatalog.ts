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
  unit?: string;
}

export const CANONICAL_SIGNAL_CATALOG: SignalDefinition[] = [
  // Mind & Energy
  { key: "mental.energy", label: "Mental Energy", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", unit: "/10" },
  { key: "mental.focus", label: "Focus Quality", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", unit: "/10" },
  { key: "mental.mood", label: "Mood Rating", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "higher_better", unit: "/10" },
  { key: "mental.stress", label: "Stress Level", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "lower_better", unit: "/10" },
  { key: "mental.anxiety", label: "Anxiety Resilience", category: "Mind & Energy", categoryKey: "mental", inputType: "rating", defaultDirection: "lower_better", unit: "/10" },

  // Physical & Training
  { key: "physical.gym", label: "Gym & Resistance", category: "Physical & Training", categoryKey: "physical", inputType: "boolean", defaultDirection: "higher_better" },
  { key: "physical.steps", label: "Daily Steps", category: "Physical & Training", categoryKey: "physical", inputType: "number", defaultDirection: "higher_better", unit: "steps" },
  { key: "physical.calories", label: "Calories", category: "Physical & Training", categoryKey: "physical", inputType: "number", defaultDirection: "higher_better", unit: "kcal" },
  { key: "physical.bodyFeeling", label: "Physical Readiness", category: "Physical & Training", categoryKey: "physical", inputType: "rating", defaultDirection: "higher_better", unit: "/10" },

  // Deep Work & Study
  { key: "work.deepWorkHours", label: "Deep Work Hours", category: "Deep Work & Study", categoryKey: "work", inputType: "duration", defaultDirection: "higher_better", unit: "h" },
  { key: "work.coded", label: "Coding Session", category: "Deep Work & Study", categoryKey: "work", inputType: "boolean", defaultDirection: "higher_better" },
  { key: "work.studied", label: "Study Session", category: "Deep Work & Study", categoryKey: "work", inputType: "boolean", defaultDirection: "higher_better" },
  { key: "intellect.reading", label: "Pages Read", category: "Deep Work & Study", categoryKey: "work", inputType: "number", defaultDirection: "higher_better", unit: "pages" },

  // Sleep & Recovery
  { key: "sleep.hours", label: "Sleep Duration", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "duration", defaultDirection: "higher_better", unit: "h" },
  { key: "sleep.quality", label: "Sleep Quality", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "rating", defaultDirection: "higher_better", unit: "/10" },
  { key: "health.hydration", label: "Daily Hydration", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "number", defaultDirection: "higher_better", unit: "L" },
  { key: "health.meditation", label: "Mindfulness Session", category: "Sleep & Recovery", categoryKey: "sleep", inputType: "duration", defaultDirection: "higher_better", unit: "min" },

  // Habits & Discipline
  { key: "habits.noFap", label: "Clean Streak", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "higher_better" },
  { key: "habits.socialMediaOveruse", label: "Low Social Media", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "lower_better" },
  { key: "habits.junkFood.had", label: "Avoided Junk Food", category: "Habits & Discipline", categoryKey: "habits", inputType: "boolean", defaultDirection: "lower_better" },
];

export const SIGNAL_CATALOG: Record<string, string[]> = {
  mental: ["mental.mood", "mental.energy", "mental.stress", "mental.anxiety", "mental.focus"],
  physical: ["physical.gym", "physical.steps", "physical.calories", "physical.bodyFeeling"],
  work: ["work.coded", "work.studied", "work.deepWorkHours", "intellect.reading"],
  sleep: ["sleep.hours", "sleep.quality", "health.hydration", "health.meditation"],
  habits: ["habits.noFap", "habits.socialMediaOveruse", "habits.junkFood.had"],
};

export function getSignalDefinition(key: string): SignalDefinition | undefined {
  return CANONICAL_SIGNAL_CATALOG.find((s) => s.key === key);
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

export function normalizeSignalWeights<T extends { weight?: number }>(signals: T[]): Array<T & { weight: number }> {
  if (!Array.isArray(signals) || signals.length === 0) return [];
  const raw = signals.map((s) => ({ ...s, weight: Math.max(1, Number(s.weight) || 1) }));
  const total = raw.reduce((acc, s) => acc + s.weight, 0);
  if (total <= 0) {
    const equal = Math.round(100 / raw.length);
    return raw.map((s, idx) => ({ ...s, weight: idx === raw.length - 1 ? 100 - equal * (raw.length - 1) : equal }));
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
