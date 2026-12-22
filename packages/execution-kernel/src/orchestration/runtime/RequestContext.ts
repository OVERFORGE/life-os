import crypto from "node:crypto";

export type RuntimeEnvironment = "production" | "simulation" | "test";
export type InteractionChannel = "text" | "voice" | "widget" | "ambient" | "simulation";

export interface GovernancePolicy {
  environment: RuntimeEnvironment;
  requireHmacApprovalForExternalWrites: boolean;
  allowAutoApproveLowRiskSimulation: boolean;
  maxPlanSteps: number;
  maxParallelSteps: number;
}

export interface ProviderContext {
  preferredModel?: string;
  allowFallback?: boolean;
  recordedMode?: boolean;
}

/**
 * Tracks asynchronous post-commit tasks (trace persistence, memory extraction,
 * notifications) so serverless runtimes and test suites can drain them deterministically
 * with a bounded timeout instead of leaking background promises.
 */
export class PostCommitTaskRegistry {
  private readonly pending = new Set<Promise<void>>();

  register(label: string, promise: Promise<unknown>): void {
    const tracked = promise
      .catch((err) => {
        console.warn(
          `[POST_COMMIT] Task '${label}' warning:`,
          err instanceof Error ? err.message : String(err)
        );
      })
      .finally(() => {
        this.pending.delete(tracked);
      }) as Promise<void>;
    this.pending.add(tracked);
  }

  get size(): number {
    return this.pending.size;
  }

  async flush(timeoutMs = 2000): Promise<{ drained: number; timedOut: boolean }> {
    const snapshot = Array.from(this.pending);
    if (snapshot.length === 0) {
      return { drained: 0, timedOut: false };
    }
    let timedOut = false;
    await Promise.race([
      Promise.allSettled(snapshot),
      new Promise<void>((resolve) =>
        setTimeout(() => {
          timedOut = true;
          resolve();
        }, timeoutMs)
      ),
    ]);
    return { drained: snapshot.length, timedOut };
  }
}

/**
 * Compact, immutable execution identity & environment context carried across
 * orchestration, governance, execution, persistence, and observability.
 */
export interface RequestContext {
  readonly environment: RuntimeEnvironment;
  readonly userId: string;
  readonly userName?: string;
  readonly conversationId?: string;
  readonly requestId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly parentTraceId?: string;
  readonly parentExecutionId?: string;
  readonly timezone: string;
  readonly referenceTimeMs: number;
  readonly clock: () => number;
  readonly abortSignal?: AbortSignal;
  readonly interactionChannel: InteractionChannel;
  readonly governancePolicy: GovernancePolicy;
  readonly providerContext?: ProviderContext;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly postCommitRegistry: PostCommitTaskRegistry;
}

export function createDefaultGovernancePolicy(
  environment: RuntimeEnvironment
): GovernancePolicy {
  return {
    environment,
    requireHmacApprovalForExternalWrites: true,
    allowAutoApproveLowRiskSimulation: environment === "simulation",
    maxPlanSteps: 12,
    maxParallelSteps: 3,
  };
}

export function createRequestContext(params: {
  environment?: RuntimeEnvironment;
  userId: string;
  userName?: string;
  conversationId?: string;
  requestId?: string;
  executionId?: string;
  traceId?: string;
  parentTraceId?: string;
  parentExecutionId?: string;
  timezone?: string;
  referenceTimeMs?: number;
  clock?: () => number;
  abortSignal?: AbortSignal;
  interactionChannel?: InteractionChannel;
  governancePolicy?: Partial<GovernancePolicy>;
  providerContext?: ProviderContext;
  metadata?: Record<string, unknown>;
  postCommitRegistry?: PostCommitTaskRegistry;
}): RequestContext {
  const environment: RuntimeEnvironment =
    params.environment ||
    (process.env.LIFEOS_RUNTIME_ENV === "simulation"
      ? "simulation"
      : process.env.NODE_ENV === "test"
        ? "test"
        : "production");
  const clock = params.clock || (() => Date.now());
  const executionId = params.executionId || `exec_${crypto.randomUUID()}`;
  const requestId = params.requestId || `req_${crypto.randomUUID()}`;
  const traceId = params.traceId || `trc_${crypto.randomUUID()}`;

  return {
    environment,
    userId: params.userId,
    userName: params.userName,
    conversationId: params.conversationId,
    requestId,
    executionId,
    traceId,
    parentTraceId: params.parentTraceId,
    parentExecutionId: params.parentExecutionId,
    timezone: params.timezone || "UTC",
    referenceTimeMs: params.referenceTimeMs ?? clock(),
    clock,
    abortSignal: params.abortSignal,
    interactionChannel: params.interactionChannel || "text",
    governancePolicy: {
      ...createDefaultGovernancePolicy(environment),
      ...(params.governancePolicy || {}),
    },
    providerContext: params.providerContext,
    metadata: params.metadata ? Object.freeze({ ...params.metadata }) : undefined,
    postCommitRegistry: params.postCommitRegistry || new PostCommitTaskRegistry(),
  };
}
