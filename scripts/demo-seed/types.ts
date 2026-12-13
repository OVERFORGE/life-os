export interface LifeChapterSpec {
  id: string;
  title: string;
  startDayIdx: number; // inclusive 0..364
  endDayIdx: number;   // inclusive 0..364
  targetState: "Stable" | "FocusedExecution" | "HighMomentum" | "Burnout" | "Recovery" | "Stagnant";
  weekdayWakeMin: number;
  weekdayWakeMax: number;
  weekendLateWakeProb: number;
  sleepOffsetMinAfterMidnightMin: number; // e.g., 75 => 01:15 AM
  sleepOffsetMinAfterMidnightMax: number; // e.g., 210 => 03:30 AM
  allNighterProb: number; // pushes sleep up to ~05:15–06:05 AM
  baseEnergyMorning: number; // 1..5 scale
  baseEnergyMidday: number;
  baseEnergyLate: number;
  baseStrain: number;
  baseMood: number;
  gymProbability: number;
  nutritionAdherence: number; // 0..1
  deepWorkHoursMean: number;
  habitProbabilities: {
    codingHabit: number;
    learning: number;
    reading: number;
    meditationHabit: number;
    content: number;
    noFap: number;
    socialMediaOveruse: number;
    junkFood: number;
  };
}

export interface EntitySeedSpec {
  slug: string;
  kind: "person" | "project" | "goal" | "place" | "topic" | "skill" | "org";
  displayName: string;
  normalizedName: string;
  aliases: string[];
  summary: string;
  firstSeenIso: string;
  lastSeenIso: string;
  mentionCount: number;
  privacyTier?: "normal" | "sensitive";
  relationshipMeta?: {
    role: string;
    importanceScore: number;
    interactionCadenceDays: number;
    notes: string;
    activeCommitments: Array<{
      title: string;
      offsetDays: number;
      status: "pending" | "completed" | "breached";
    }>;
  };
}

export interface EdgeSeedSpec {
  fromSlug: string;
  toSlug: string;
  relationType: string;
  label: string;
  validFromIso: string;
  validToIso?: string | null;
  confidence?: number;
  lifecycleStatus?: "active" | "superseded";
}

export interface MemorySeedSpec {
  slug: string;
  memoryType:
    | "semantic_fact"
    | "episodic_event"
    | "behavioral_pattern"
    | "goal_intelligence"
    | "incident"
    | "intervention";
  domain: "productivity" | "health" | "wellness" | "identity" | "general";
  epistemicKind:
    | "fact"
    | "preference"
    | "episode"
    | "pattern"
    | "decision"
    | "constraint"
    | "goal_context";
  summary: string;
  content: string;
  occurredIso: string;
  timePrecision: "exact" | "day" | "month" | "year" | "approximate";
  importance: number;
  confidence: number;
  entitySlugs: string[];
  topicTags: string[];
  sourceKind:
    | "conversation_turn"
    | "daily_log"
    | "life_era"
    | "goal_event"
    | "chronicle_event"
    | "explicit_api";
  sourceExcerpt: string;
  lifecycleStatus?: "verified" | "reinforced" | "superseded";
  supersededBySlug?: string;
}

export interface CoreBlockSeedSpec {
  blockKey: string;
  title: string;
  content: string;
  supportingSlugs: string[];
}

export interface SeriesSeedSpec {
  slug: string;
  title: string;
  kind: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER";
  locationCategory: "HOME" | "WORK_SITE" | "ACADEMIC" | "GYM" | "TRANSIT" | "THIRD_PLACE" | "VIRTUAL" | "CUSTOM";
  locationLabel: string;
  requiresPhysicalTransit: boolean;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  interval: number;
  daysOfWeek?: number[]; // 0=Sun..6=Sat
  dayOfMonth?: number;
  baseStartTime: string; // HH:MM local IST
  baseDurationMinutes: number;
  rigidity: "UNMOVABLE" | "ELASTIC" | "OPTIONAL";
}

export interface FoodSeedSpec {
  slug: string;
  name: string;
  description: string;
  baseWeight: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  micros: {
    zinc: number;
    magnesium: number;
    vitaminC: number;
    vitaminB: number;
    iron: number;
    calcium: number;
  };
  mealSlot: "breakfast" | "lunch" | "dinner" | "snack";
}

export interface GoalSeedSpec {
  slug: string;
  title: string;
  description: string;
  category: string;
  type: "identity" | "performance" | "maintenance";
  nature: "finite_deliverable" | "habitual_cadence";
  status: "active" | "completed";
  horizon: "1 Month" | "3 Months" | "6 Months" | "1 Year";
  definitionOfDone: string;
  targetOffsetDays: number;
  milestones?: Array<{
    milestoneId: string;
    title: string;
    completed: boolean;
    completedDaysAgo?: number;
    order: number;
  }>;
  cadence?: "daily" | "weekly" | "flexible";
  signals?: Array<{
    key: string;
    weight: number;
    direction: "higher_better" | "lower_better";
  }>;
  rules?: {
    minActiveDaysPerWeek: number;
    graceDaysPerWeek: number;
  };
}
