/**
 * queryKeys.ts
 * 
 * LifeOS Infrastructure Evolution V3.2
 * Centralized hierarchical query key factory and compile-time exhaustive
 * mapping to canonical delivery invalidation tags.
 */

export const queryKeys = {
  all: ["lifeos"] as const,

  // Dashboard & Surface
  dashboard: () => [...queryKeys.all, "dashboard"] as const,
  dashboardSummary: () => [...queryKeys.dashboard(), "summary"] as const,
  surface: () => [...queryKeys.all, "surface"] as const,

  // Health, Daily Log & Nutrition
  dailyLog: () => [...queryKeys.all, "daily-log"] as const,
  nutrition: () => [...queryKeys.all, "nutrition"] as const,
  health: () => [...queryKeys.all, "health"] as const,

  // Tasks & Execution Graph
  tasks: () => [...queryKeys.all, "tasks"] as const,
  taskList: (filter?: Record<string, any>) => [...queryKeys.tasks(), "list", filter] as const,
  taskDetail: (id: string) => [...queryKeys.tasks(), "detail", id] as const,
  todayFocus: () => ["tasks", "today-focus"] as const,

  // Calendar & Timeline
  calendar: () => [...queryKeys.all, "calendar"] as const,

  // Telemetry
  telemetry: () => [...queryKeys.all, "telemetry"] as const,
  energyHistory: (range: string) => ["telemetry", "energy-history", range] as const,

  // Memory
  memory: () => [...queryKeys.all, "memory"] as const,

  // Goals
  goals: () => [...queryKeys.all, "goals"] as const,
  goalList: () => [...queryKeys.goals(), "list"] as const,
  goalDetail: (id: string) => [...queryKeys.goals(), "detail", id] as const,

  // Autonomous & Cognitive State
  world: () => [...queryKeys.all, "world"] as const,
  learning: () => [...queryKeys.all, "learning"] as const,
  insights: () => [...queryKeys.all, "insights"] as const,

  // System & Settings
  settings: () => [...queryKeys.all, "settings"] as const,
  connections: () => [...queryKeys.all, "connections"] as const,
  profile: () => [...queryKeys.all, "profile"] as const,
  diagnostics: () => [...queryKeys.all, "diagnostics"] as const,
  governance: () => [...queryKeys.all, "governance"] as const,

  // Assistant & Conversation
  assistant: () => [...queryKeys.all, "assistant"] as const,
  conversation: (sessionId?: string) =>
    [...queryKeys.all, "conversation", sessionId ?? "default"] as const,
} as const;

/**
 * Authoritative canonical invalidation tags derived directly from
 * CANONICAL_DELIVERY_REGISTRY (packages/execution-kernel/src/events/delivery/CanonicalDeliveryRegistry.ts).
 */
export type CanonicalTag =
  | "tasks"
  | "dashboard"
  | "surface"
  | "goals"
  | "learning"
  | "world"
  | "insights"
  | "settings"
  | "diagnostics"
  | "governance"
  | "assistant"
  | "daily-log"
  | "nutrition"
  | "health"
  | "calendar"
  | "telemetry"
  | "memory"
  | "connections";

/**
 * Compile-time exhaustive mapping from canonical delivery invalidation tags
 * to TanStack Query key hierarchies.
 */
export const CanonicalTagToQueryMap: Record<CanonicalTag, readonly string[]> = {
  tasks: queryKeys.tasks(),
  dashboard: queryKeys.dashboard(),
  surface: queryKeys.surface(),
  goals: queryKeys.goals(),
  learning: queryKeys.learning(),
  world: queryKeys.world(),
  insights: queryKeys.insights(),
  settings: queryKeys.settings(),
  diagnostics: queryKeys.diagnostics(),
  governance: queryKeys.governance(),
  assistant: queryKeys.assistant(),
  "daily-log": queryKeys.dailyLog(),
  nutrition: queryKeys.nutrition(),
  health: queryKeys.health(),
  calendar: queryKeys.calendar(),
  telemetry: queryKeys.telemetry(),
  memory: queryKeys.memory(),
  connections: queryKeys.connections(),
};

