import type { RequestContext } from "./RequestContext";
import type { ILifeContextProjection } from "../../worldv2/contracts/LifeContextProjectionContracts";

export interface SourceFreshness {
  status: "FRESH" | "STALE" | "DEGRADED" | "UNAVAILABLE" | "TIMED_OUT";
  latencyMs: number;
  revision?: string | number;
  error?: string;
}

export interface HydratedTaskSummary {
  id: string;
  title: string;
  dueDate?: string;
  dueTime?: string;
  priority?: string;
  status?: string;
}

export interface HydratedGoalSummary {
  id: string;
  title: string;
  nature?: string;
  cadence?: string;
  status?: string;
  targetCompletionDate?: string | null;
  signals?: Array<{ key: string; weight?: number; direction?: string }>;
  milestones?: Array<{ title: string; targetDate?: string | null; completed?: boolean }>;
  isPendingProposal?: boolean;
}

export interface HydratedTurnContext {
  conversation: any | null;
  recentMessages: any[];
  stm: any | null;
  lifeContext: ILifeContextProjection | null;
  knownTasks: HydratedTaskSummary[];
  knownGoals: HydratedGoalSummary[];
  freshness: {
    conversation: SourceFreshness;
    worldModel: SourceFreshness;
    tasks: SourceFreshness;
    goals: SourceFreshness;
  };
  totalDurationMs: number;
}

export interface ContextHydratorSources {
  loadConversation: (conversationId: string, userId: string) => Promise<any>;
  loadWorldProjection: (userId: string, opts?: { timezone?: string; referenceTimeMs?: number }) => Promise<ILifeContextProjection | null>;
  loadTasks: (userId: string) => Promise<HydratedTaskSummary[]>;
  loadGoals: (userId: string) => Promise<HydratedGoalSummary[]>;
}

export interface ContextHydratorOptions {
  conversationTimeoutMs?: number;
  worldModelTimeoutMs?: number;
  entitiesTimeoutMs?: number;
}

async function withTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  abortSignal?: AbortSignal
): Promise<{ ok: true; value: T; latencyMs: number } | { ok: false; timedOut: boolean; error: string; latencyMs: number }> {
  const start = Date.now();
  if (abortSignal?.aborted) {
    return { ok: false, timedOut: false, error: "ABORTED", latencyMs: 0 };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`__TIMEOUT_${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { ok: true, value, latencyMs: Math.max(0, Date.now() - start) };
  } catch (err: any) {
    const msg = err?.message || String(err);
    return {
      ok: false,
      timedOut: msg.startsWith("__TIMEOUT_"),
      error: msg.startsWith("__TIMEOUT_") ? `Timed out after ${timeoutMs}ms` : msg,
      latencyMs: Math.max(0, Date.now() - start),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Parallel context hydration engine.
 * Executes independent read sources concurrently via Promise.all with strict
 * per-source timeouts, error isolation, and explicit freshness/degradation reporting.
 * Never silently blends stale or failed sources as fresh authoritative data.
 */
export class ContextHydrator {
  private static readonly WORLD_CACHE_TTL_MS = 5 * 60_000;
  private static readonly WORLD_CACHE_MAX_ENTRIES = 200;
  private static worldProjectionCache = new Map<
    string,
    { projection: ILifeContextProjection; cachedAt: number }
  >();

  constructor(private readonly sources: ContextHydratorSources) {}

  private static setCachedWorldProjection(userId: string, projection: ILifeContextProjection): void {
    if (this.worldProjectionCache.size >= this.WORLD_CACHE_MAX_ENTRIES) {
      const oldestKey = this.worldProjectionCache.keys().next().value;
      if (oldestKey) this.worldProjectionCache.delete(oldestKey);
    }
    this.worldProjectionCache.set(userId, { projection, cachedAt: Date.now() });
  }

  private static getCachedWorldProjection(userId: string): ILifeContextProjection | null {
    const entry = this.worldProjectionCache.get(userId);
    if (!entry) return null;
    if (Date.now() - entry.cachedAt > this.WORLD_CACHE_TTL_MS) {
      this.worldProjectionCache.delete(userId);
      return null;
    }
    return entry.projection;
  }

  async hydrate(
    ctx: RequestContext,
    opts?: ContextHydratorOptions
  ): Promise<HydratedTurnContext> {
    const startedAt = Date.now();
    const convTimeout = opts?.conversationTimeoutMs ?? 1500;
    const worldTimeout = opts?.worldModelTimeoutMs ?? 2500;
    const entTimeout = opts?.entitiesTimeoutMs ?? 1200;

    const [convOutcome, worldOutcome, tasksOutcome, goalsOutcome] = await Promise.all([
      ctx.conversationId
        ? withTimeout(
            () => this.sources.loadConversation(ctx.conversationId!, ctx.userId),
            convTimeout,
            ctx.abortSignal
          )
        : Promise.resolve({
            ok: true as const,
            value: null,
            latencyMs: 0,
          }),
      withTimeout(
        () =>
          this.sources.loadWorldProjection(ctx.userId, {
            timezone: ctx.timezone,
            referenceTimeMs: ctx.referenceTimeMs,
          }),
        worldTimeout,
        ctx.abortSignal
      ),
      withTimeout(() => this.sources.loadTasks(ctx.userId), entTimeout, ctx.abortSignal),
      withTimeout(() => this.sources.loadGoals(ctx.userId), entTimeout, ctx.abortSignal),
    ]);

    const convData = convOutcome.ok ? convOutcome.value : null;
    let lifeContext: ILifeContextProjection | null = worldOutcome.ok ? worldOutcome.value : null;
    let usedStaleWorld = false;
    if (lifeContext) {
      ContextHydrator.setCachedWorldProjection(ctx.userId, lifeContext);
    } else {
      const cached = ContextHydrator.getCachedWorldProjection(ctx.userId);
      if (cached) {
        lifeContext = cached;
        usedStaleWorld = true;
      }
    }
    const worldDegraded = Boolean((lifeContext as any)?.degradation?.isDegraded);
    const worldFreshness: SourceFreshness = worldOutcome.ok && !usedStaleWorld
      ? {
          status: !lifeContext ? "UNAVAILABLE" : worldDegraded ? "DEGRADED" : "FRESH",
          latencyMs: worldOutcome.latencyMs,
          revision: (lifeContext as any)?.projectionVersion,
        }
      : usedStaleWorld
        ? {
            status: "STALE",
            latencyMs: worldOutcome.latencyMs,
            revision: (lifeContext as any)?.projectionVersion,
            error: !worldOutcome.ok ? worldOutcome.error : undefined,
          }
        : {
            status: !worldOutcome.ok && worldOutcome.timedOut ? "TIMED_OUT" : "UNAVAILABLE",
            latencyMs: worldOutcome.latencyMs,
            error: !worldOutcome.ok ? worldOutcome.error : undefined,
          };

    return {
      conversation: convData?.conversation || null,
      recentMessages: Array.isArray(convData?.recentMessages) ? convData.recentMessages : [],
      stm: convData?.stm || null,
      lifeContext,
      knownTasks: tasksOutcome.ok && Array.isArray(tasksOutcome.value) ? tasksOutcome.value : [],
      knownGoals: goalsOutcome.ok && Array.isArray(goalsOutcome.value) ? goalsOutcome.value : [],
      freshness: {
        conversation: convOutcome.ok
          ? { status: "FRESH", latencyMs: convOutcome.latencyMs }
          : {
              status: convOutcome.timedOut ? "TIMED_OUT" : "UNAVAILABLE",
              latencyMs: convOutcome.latencyMs,
              error: convOutcome.error,
            },
        worldModel: worldFreshness,
        tasks: tasksOutcome.ok
          ? { status: "FRESH", latencyMs: tasksOutcome.latencyMs }
          : {
              status: tasksOutcome.timedOut ? "TIMED_OUT" : "UNAVAILABLE",
              latencyMs: tasksOutcome.latencyMs,
              error: tasksOutcome.error,
            },
        goals: goalsOutcome.ok
          ? { status: "FRESH", latencyMs: goalsOutcome.latencyMs }
          : {
              status: goalsOutcome.timedOut ? "TIMED_OUT" : "UNAVAILABLE",
              latencyMs: goalsOutcome.latencyMs,
              error: goalsOutcome.error,
            },
      },
      totalDurationMs: Math.max(0, Date.now() - startedAt),
    };
  }
}
