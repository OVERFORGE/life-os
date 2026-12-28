import { ActionProposal } from "../contracts/ActionProposalContracts";
import { IKernelActionAdapter } from "./ActionAdapters";
import { CapabilityRegistry } from "../capabilities/CapabilityRegistry";
import { TaskRepository } from "../../repositories/TaskRepository";
import { GoalRepository } from "../../repositories/GoalRepository";
import { ScheduleQueryRepository } from "../../repositories/ScheduleQueryRepository";
import { DailyLogRepository } from "../../repositories/DailyLogRepository";
import { TelemetryHistoryRepository } from "../../repositories/TelemetryHistoryRepository";
import { MemoryRepository } from "../../memory/MemoryRepository";

function extractReadParams(proposal: ActionProposal): Record<string, any> {
  const raw = proposal.parameters ?? proposal.payload ?? {};
  // Support direct payload or wrapped { capabilityURN, parameters }
  if (raw && typeof raw === "object" && raw.capabilityURN && raw.parameters && typeof raw.parameters === "object") {
    return raw.parameters;
  }
  if (raw && typeof raw === "object" && raw.parameters && typeof raw.parameters === "object") {
    return raw.parameters;
  }
  return raw && typeof raw === "object" ? raw : {};
}

const ALLOWED_MEMORY_DOMAINS = new Set(["productivity", "health", "wellness", "identity", "general"]);
const MEMORY_DOMAIN_ALIASES: Record<string, string> = {
  personal: "identity",
  work: "productivity",
  tasks: "productivity",
  schedule: "general",
  wellbeing: "wellness",
};
const ALLOWED_MEMORY_TYPES = new Set([
  "semantic_fact",
  "episodic_event",
  "behavioral_pattern",
  "goal_intelligence",
  "incident",
  "intervention",
]);
const MEMORY_TYPE_ALIASES: Record<string, string> = {
  fact: "semantic_fact",
  semantic: "semantic_fact",
  event: "episodic_event",
  episode: "episodic_event",
  episodic: "episodic_event",
  pattern: "behavioral_pattern",
  habit: "behavioral_pattern",
  goal: "goal_intelligence",
};
const SEARCH_ALLOWED_KEYS = new Set([
  "query",
  "domain",
  "memoryType",
  "includeStale",
  "includeSuperseded",
  "minConfidence",
  "referenceTime",
  "limit",
  "offset",
]);

/**
 * Normalizes LLM-emitted parameters for `lifeos.memory.*` capabilities so
 * uppercase domain/memoryType values or epistemicKind aliases (e.g. "PREFERENCE")
 * never cause avoidable schema rejection.
 */
export function normalizeMemoryCapabilityParams(
  urn: string,
  rawParams: Record<string, any>
): Record<string, any> {
  const input = rawParams && typeof rawParams === "object" ? { ...rawParams } : {};
  const out: Record<string, any> = {};

  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    if (urn === "lifeos.memory.search" && !SEARCH_ALLOWED_KEYS.has(k)) continue;
    out[k] = v;
  }

  if (typeof out.domain === "string") {
    const normDomain = out.domain.trim().toLowerCase();
    const mapped = ALLOWED_MEMORY_DOMAINS.has(normDomain)
      ? normDomain
      : MEMORY_DOMAIN_ALIASES[normDomain];
    if (mapped) {
      out.domain = mapped;
    } else {
      delete out.domain;
    }
  }

  if (typeof out.memoryType === "string") {
    const normType = out.memoryType.trim().toLowerCase();
    if (ALLOWED_MEMORY_TYPES.has(normType)) {
      out.memoryType = normType;
    } else if (MEMORY_TYPE_ALIASES[normType]) {
      out.memoryType = MEMORY_TYPE_ALIASES[normType];
    } else if (
      urn === "lifeos.memory.save_explicit" &&
      ["preference", "relationship", "belief", "constraint", "decision"].includes(normType)
    ) {
      out.memoryType = "semantic_fact";
    } else {
      // For search (e.g. "PREFERENCE", "relationship", "all"), omit memoryType so hybrid recall matches all active types
      delete out.memoryType;
    }
  }

  if (typeof out.query === "string") {
    const trimmed = out.query.trim();
    if (trimmed) {
      out.query = trimmed.slice(0, 300);
    } else {
      delete out.query;
    }
  }

  if (urn === "lifeos.memory.search") {
    if (out.limit !== undefined) {
      const n = Number(out.limit);
      if (Number.isFinite(n)) {
        out.limit = Math.max(1, Math.min(50, Math.floor(n)));
      } else {
        delete out.limit;
      }
    }
    if (out.offset !== undefined) {
      const n = Number(out.offset);
      if (Number.isFinite(n)) {
        out.offset = Math.max(0, Math.min(500, Math.floor(n)));
      } else {
        delete out.offset;
      }
    }
    if (out.minConfidence !== undefined) {
      const n = Number(out.minConfidence);
      if (Number.isFinite(n)) {
        out.minConfidence = Math.max(0, Math.min(1, n));
      } else {
        delete out.minConfidence;
      }
    }
    for (const boolKey of ["includeStale", "includeSuperseded"] as const) {
      if (out[boolKey] !== undefined && typeof out[boolKey] !== "boolean") {
        if (typeof out[boolKey] === "string") {
          const lower = out[boolKey].trim().toLowerCase();
          if (lower === "true") out[boolKey] = true;
          else if (lower === "false") out[boolKey] = false;
          else delete out[boolKey];
        } else {
          delete out[boolKey];
        }
      }
    }
    if (out.referenceTime !== undefined) {
      if (typeof out.referenceTime === "string") {
        const trimmed = out.referenceTime.trim();
        if (trimmed && !Number.isNaN(Date.parse(trimmed))) {
          out.referenceTime = trimmed.slice(0, 64);
        } else {
          delete out.referenceTime;
        }
      } else {
        delete out.referenceTime;
      }
    }
  }

  return out;
}

function validateAgainstRegistry(urn: string, params: Record<string, any>): { valid: boolean; reason?: string } {
  const result = CapabilityRegistry.getInstance().validateParameters(urn, params);
  if (!result.valid) {
    return { valid: false, reason: result.reason || `Invalid parameters for ${urn}` };
  }
  return { valid: true };
}

/**
 * lifeos.tasks.query Adapter
 */
export class QueryTasksAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.tasks.query";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = extractReadParams(proposal);
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await TaskRepository.getInstance().queryTasks(userId, params);
  }
}

/**
 * lifeos.goals.query Adapter
 */
export class QueryGoalsAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.goals.query";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = extractReadParams(proposal);
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await GoalRepository.getInstance().queryGoals(userId, params);
  }
}

/**
 * lifeos.schedule.query_occurrences Adapter
 */
export class QueryOccurrencesAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.schedule.query_occurrences";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = extractReadParams(proposal);
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await ScheduleQueryRepository.getInstance().queryOccurrences(userId, params as any);
  }
}

const DAILY_LOG_SECTION_ALIASES: Record<string, string> = {
  mental: "mental",
  mental_state: "mental",
  mental_states: "mental",
  mental_reflection: "mental",
  mental_reflections: "mental",
  energy: "mental",
  stress: "mental",
  strain: "mental",
  mood: "mental",
  anxiety: "mental",
  focus: "mental",
  clarity: "mental",
  fatigue: "mental",
  mindset: "mental",
  emotions: "mental",
  emotion: "mental",
  wellbeing: "mental",
  sleep: "sleep",
  nap: "sleep",
  naps: "sleep",
  rest: "sleep",
  recovery: "sleep",
  physical: "physical",
  workout: "physical",
  workouts: "physical",
  gym: "physical",
  exercise: "physical",
  activity: "physical",
  steps: "physical",
  body: "physical",
  health: "physical",
  work: "work",
  deep_work: "work",
  coding: "work",
  study: "work",
  productivity: "work",
  habits: "habits",
  habit: "habits",
  routines: "habits",
  planning: "planning",
  plan: "planning",
  signals: "signals",
  signal: "signals",
  reflection: "reflection",
  reflections: "reflection",
  journal: "reflection",
  notes: "reflection",
};

const VALID_DAILY_LOG_SECTION_SET = new Set([
  "mental",
  "sleep",
  "physical",
  "work",
  "habits",
  "planning",
  "signals",
  "reflection",
]);

function normalizeDailyLogReadParams(raw: Record<string, any>): Record<string, any> {
  const params = { ...raw };
  if (Array.isArray(params.sections) && params.sections.length > 0) {
    const mapped = new Set<string>();
    let askedForReflection = false;
    for (const entry of params.sections) {
      if (typeof entry !== "string") continue;
      const key = entry.trim().toLowerCase().replace(/[\s-]+/g, "_");
      const alias = DAILY_LOG_SECTION_ALIASES[key];
      if (alias && VALID_DAILY_LOG_SECTION_SET.has(alias)) {
        mapped.add(alias);
        if (key.includes("reflection") || key === "journal") {
          mapped.add("reflection");
          askedForReflection = true;
        }
      }
    }
    if (mapped.size > 0) {
      params.sections = Array.from(mapped);
      if (askedForReflection && params.includeReflection === undefined) {
        params.includeReflection = true;
      }
    } else {
      delete params.sections;
    }
  }
  return params;
}

/**
 * lifeos.daily_logs.query_range Adapter
 */
export class QueryDailyLogsAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.daily_logs.query_range";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = normalizeDailyLogReadParams(extractReadParams(proposal));
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = normalizeDailyLogReadParams(extractReadParams(proposal));
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await DailyLogRepository.getInstance().queryRange(userId, params as any);
  }
}

/**
 * lifeos.telemetry.query_state_history Adapter
 */
export class QueryTelemetryHistoryAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.telemetry.query_state_history";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = extractReadParams(proposal);
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await TelemetryHistoryRepository.getInstance().queryStateHistory(userId, params);
  }
}

/**
 * lifeos.memory.search Adapter
 */
export class QueryMemoryAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.memory.search";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) return check;
    if (params.referenceTime !== undefined && Number.isNaN(Date.parse(params.referenceTime))) {
      return { valid: false, reason: `Invalid referenceTime ISO string: ${params.referenceTime}` };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    return await MemoryRepository.getInstance().queryMemories(userId, params as any);
  }
}

/**
 * lifeos.memory.save_explicit Adapter
 */
export class SaveExplicitMemoryAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.memory.save_explicit";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    const { MemoryFormationPipeline } = await import("../../memory/MemoryFormationPipeline");
    const content = String(params.content).trim();
    const res = await MemoryFormationPipeline.getInstance().processConversationTurn({
      userId,
      userMessage: content,
      explicitMemory: {
        content,
        summary: typeof params.summary === "string" ? params.summary.trim() : undefined,
        domain: params.domain,
        memoryType: params.memoryType,
      },
    });
    const memoryIds = res.auditTrail.map((a) => a.storedId).filter(Boolean) as string[];
    return {
      saved: true,
      storedCount: res.storedCount,
      reinforcedCount: res.reinforcedCount,
      supersededCount: res.supersededCount,
      memoryIds,
    };
  }
}

/**
 * lifeos.memory.correct Adapter
 */
export class CorrectMemoryAdapter implements IKernelActionAdapter {
  private readonly urn = "lifeos.memory.correct";

  async validatePreconditions(proposal: ActionProposal): Promise<{ valid: boolean; reason?: string }> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    return validateAgainstRegistry(this.urn, params);
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = normalizeMemoryCapabilityParams(this.urn, extractReadParams(proposal));
    const check = validateAgainstRegistry(this.urn, params);
    if (!check.valid) {
      throw new Error(`[INVALID_PARAMETER]: ${check.reason}`);
    }
    const repo = MemoryRepository.getInstance();
    const existing = await repo.getById(String(params.memoryId), userId);
    if (!existing) {
      throw new Error(`[NOT_FOUND]: Memory ${params.memoryId} not found for user`);
    }
    const now = Date.now();
    const content = String(params.content).trim();
    const summary =
      typeof params.summary === "string" && params.summary.trim().length > 0
        ? params.summary.trim()
        : content.length > 80
          ? `${content.slice(0, 77)}...`
          : content;
    const created = await repo.createMemory({
      userId,
      content,
      summary,
      memoryType: existing.memoryType,
      domain: params.domain || existing.domain,
      source: "explicit_user_statement",
      confidence: 0.95,
      importance: existing.importance,
      relatedEntityIds: existing.relatedEntityIds,
      provenance: {
        ...existing.provenance,
        sourceContext: params.reason ? `user_correction:${params.reason}` : "user_correction",
      },
      validFrom: now,
      validTo: null,
      epistemicKind: existing.epistemicKind,
      privacyTier: existing.privacyTier,
      occurredStart: existing.occurredStart,
      occurredEnd: existing.occurredEnd,
      timePrecision: existing.timePrecision,
      learnedAt: now,
      txFrom: now,
      txTo: null,
      sourceRecordId: existing.sourceRecordId,
      sourceQuote: existing.sourceQuote,
      sourceStatus: existing.sourceStatus ?? "intact",
      topicTags: existing.topicTags,
      entityIds: existing.entityIds,
      version: (existing.version ?? 1) + 1,
      schemaVersion: 2,
      slotKey: existing.slotKey,
    });
    await repo.supersedeMemory(userId, existing.id, created.id, now);
    return {
      corrected: true,
      previousMemoryId: existing.id,
      newMemoryId: created.id,
      version: created.version ?? (existing.version ?? 1) + 1,
    };
  }
}

export class WebResearchReadAdapter implements IKernelActionAdapter {
  async validatePreconditions(proposal: ActionProposal) {
    const params = extractReadParams(proposal);
    if (!params.query || typeof params.query !== "string" || params.query.trim().length < 2) {
      return { valid: false, reason: "A search query string is required." };
    }
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const { WebResearchService } = await import("../../research/WebResearchService");
    return await WebResearchService.getInstance().search(userId, String(params.query), {
      maxResults: typeof params.maxResults === "number" ? params.maxResults : 5,
      freshness: params.freshness === "live" || params.freshness === "evergreen" ? params.freshness : undefined,
    });
  }
}

export class CapacitySlotFinderAdapter implements IKernelActionAdapter {
  async validatePreconditions() {
    return { valid: true };
  }

  async execute(proposal: ActionProposal, userId: string): Promise<any> {
    const params = extractReadParams(proposal);
    const { CapacitySlotFinder } = await import("../../planning/CapacitySlotFinder");
    return await CapacitySlotFinder.getInstance().findSlots(userId, {
      startDate: typeof params.startDate === "string" ? params.startDate : undefined,
      horizonDays: typeof params.horizonDays === "number" ? params.horizonDays : 7,
      sessionDurationMinutes:
        typeof params.sessionDurationMinutes === "number" ? params.sessionDurationMinutes : 60,
      slotsPerDay: typeof params.slotsPerDay === "number" ? params.slotsPerDay : 1,
      preferredTimeOfDay:
        params.preferredTimeOfDay === "morning" ||
        params.preferredTimeOfDay === "afternoon" ||
        params.preferredTimeOfDay === "evening"
          ? params.preferredTimeOfDay
          : "any",
    });
  }
}
