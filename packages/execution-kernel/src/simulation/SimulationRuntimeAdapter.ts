/**
 * SimulationRuntimeAdapter.ts
 *
 * Unified Phase 5 simulation runtime driving the EXACT SAME Supervisor,
 * ExecutionCoordinator, CapabilityRegistry, and KernelCapabilityService contracts
 * as production — with fail-closed isolation against real side effects.
 *
 * Provides:
 *  - FrozenSimulationClock (deterministic time control)
 *  - SeededPrng (reproducible randomness, Mulberry32)
 *  - RecordedLlmTransport (recorded_replay | deterministic_fixture | live_llm)
 *  - SimulationPolicy (explicit HITL policy for simulation)
 *  - InMemoryDeliveryCaptureSink (captures SSE/messages/notifications without delivery)
 */

import crypto from "node:crypto";
import {
  ExecutionCoordinator,
  type CoordinatedExecutionOptions,
} from "../orchestration/runtime/ExecutionCoordinator";
import { createRequestContext, type RequestContext } from "../orchestration/runtime/RequestContext";
import { PendingApprovalStore } from "../orchestration/approval/PendingApprovalStore";
import { ActionAdapterRegistry } from "../orchestration/kernel/ActionAdapters";
import { InMemoryKernelCollection } from "../orchestration/kernel/InMemoryAuditStore";
import { KernelCapabilityService } from "../orchestration/kernel/KernelCapabilityService";
import { CapabilityRegistry } from "../orchestration/capabilities/CapabilityRegistry";
import { ObjectiveVerificationEngine } from "../orchestration/verification/ObjectiveVerificationEngine";
import {
  createTraceContext,
  runWithTraceContext,
  withSpan,
} from "../orchestration/observability/TraceContext";
import { TracePersistenceService } from "../orchestration/observability/TracePersistenceService";
import type { ActionProposal } from "../orchestration/contracts/ActionProposalContracts";
import type { WorkflowExecutionPlan } from "../orchestration/contracts/WorkflowExecutionContracts";
import type { SupervisorRequest, SupervisorResponse } from "../orchestration/supervisor/Supervisor";
import type { DynamicRouter } from "../orchestration/supervisor/DynamicRouter";

export class SimulationIsolationViolationError extends Error {
  constructor(message: string) {
    super(`[SIMULATION_ISOLATION_VIOLATION]: ${message}`);
    this.name = "SimulationIsolationViolationError";
  }
}

export class FrozenSimulationClock {
  private currentMs: number;

  constructor(initialTimeMs: number) {
    this.currentMs = initialTimeMs;
  }

  now(): number {
    return this.currentMs;
  }

  setTime(ms: number): void {
    this.currentMs = ms;
  }

  advanceMs(deltaMs: number): number {
    if (deltaMs < 0) {
      throw new Error("FrozenSimulationClock cannot move backwards");
    }
    this.currentMs += deltaMs;
    return this.currentMs;
  }

  advanceDays(days: number): number {
    return this.advanceMs(days * 86_400_000);
  }
}

export class SeededPrng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextInt(min: number, maxInclusive: number): number {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
}

export type LlmTransportMode = "recorded_replay" | "deterministic_fixture" | "live_llm";

export interface RecordedLlmEntry {
  promptHash: string;
  model: string;
  provider: string;
  response: string;
}

export class RecordedLlmTransport {
  private recordings = new Map<string, RecordedLlmEntry>();

  constructor(
    public readonly mode: LlmTransportMode,
    private readonly fixtureHandler?: (promptKey: string, messages: any[]) => Promise<string> | string
  ) { }

  static hashPrompt(messages: Array<{ role: string; content: string }>): string {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify(messages))
      .digest("hex");
  }

  record(entry: RecordedLlmEntry): void {
    this.recordings.set(entry.promptHash, entry);
  }

  async complete(
    promptKey: string,
    messages: Array<{ role: string; content: string }>
  ): Promise<{ response: string; model: string; provider: string; deterministic: boolean }> {
    if (this.mode === "recorded_replay") {
      const hash = RecordedLlmTransport.hashPrompt(messages);
      const entry = this.recordings.get(hash) || this.recordings.get(promptKey);
      if (!entry) {
        throw new Error(
          `[RECORDED_LLM_MISS]: No recorded response for key '${promptKey}' (hash ${hash.slice(0, 12)}).`
        );
      }
      return {
        response: entry.response,
        model: entry.model,
        provider: entry.provider,
        deterministic: true,
      };
    }

    if (this.mode === "deterministic_fixture") {
      if (!this.fixtureHandler) {
        throw new Error("[SIM_FIXTURE_MISSING]: deterministic_fixture mode requires fixtureHandler.");
      }
      const response = await this.fixtureHandler(promptKey, messages);
      return {
        response,
        model: "sim-deterministic-fixture",
        provider: "simulation",
        deterministic: true,
      };
    }

    throw new Error(
      "[SIM_LIVE_LLM_GUARD]: live_llm mode requires explicit opt-in via external live transport."
    );
  }
}

export type SimulationHitlMode =
  | "AUTO_APPROVE_LOW_RISK"
  | "SCRIPTED_APPROVE"
  | "SCRIPTED_REJECT"
  | "EXPIRE_ALL"
  | "DENY_ALL";

export interface SimulationPolicy {
  hitlMode: SimulationHitlMode;
  allowProductionDb: false;
  allowExternalMutations: false;
  allowRealDelivery: false;
}

export interface CapturedDeliveryItem {
  kind: "sse" | "message" | "notification";
  userId: string;
  payload: any;
  capturedAtMs: number;
}

export class InMemoryDeliveryCaptureSink {
  public readonly items: CapturedDeliveryItem[] = [];

  capture(kind: CapturedDeliveryItem["kind"], userId: string, payload: any, nowMs: number): void {
    this.items.push({ kind, userId, payload, capturedAtMs: nowMs });
  }

  clear(): void {
    this.items.length = 0;
  }
}

export const BLOCKED_SIM_EXTERNAL_CAPABILITIES = new Set([
  "productivity.email.send_message",
  "productivity.calendar.create_event",
  "productivity.calendar.update_event",
  "productivity.calendar.delete_event",
  "productivity.storage.write_file",
  "productivity.git.create_issue",
  "mobility.rides.request",
  "commerce.food.order_checkout",
  "commerce.quick.checkout",
  "external.webhook.dispatch",
  "notification.push.send",
]);

export function assertSimulationSideEffectAllowed(capabilityURN?: string): void {
  if (capabilityURN && BLOCKED_SIM_EXTERNAL_CAPABILITIES.has(capabilityURN)) {
    throw new SimulationIsolationViolationError(
      `Real external side-effect capability '${capabilityURN}' is blocked in simulation mode.`
    );
  }
}

/**
 * Fail-closed environment guard ensuring simulation never targets a production DB URI.
 */
export function assertSimulationEnvironmentIsolated(dbUri?: string): void {
  if (!dbUri) return;
  const prodUri = process.env.MONGODB_URI;
  if (prodUri && dbUri.trim() === prodUri.trim()) {
    throw new SimulationIsolationViolationError(
      "Simulation database URI matches production MONGODB_URI."
    );
  }
  if (/\/life-os(?:\?|$)/i.test(dbUri) && !/lifeos_simulation/i.test(dbUri)) {
    throw new SimulationIsolationViolationError(
      `Simulation database URI '${dbUri.replace(/\/\/[^@]+@/, "//***@")}' targets production database.`
    );
  }
}

export class SimulationRuntimeAdapter {
  public readonly clock: FrozenSimulationClock;
  public readonly rng: SeededPrng;
  public readonly llmTransport: RecordedLlmTransport;
  public readonly policy: SimulationPolicy;
  public readonly deliverySink: InMemoryDeliveryCaptureSink;
  private readonly coordinator: ExecutionCoordinator;
  private readonly approvalStore: PendingApprovalStore;

  constructor(params: {
    initialTimeMs: number;
    seed: number;
    llmTransport?: RecordedLlmTransport;
    hitlMode?: SimulationHitlMode;
    coordinator?: ExecutionCoordinator;
    approvalStore?: PendingApprovalStore;
  }) {
    this.clock = new FrozenSimulationClock(params.initialTimeMs);
    this.rng = new SeededPrng(params.seed);
    this.llmTransport =
      params.llmTransport ||
      new RecordedLlmTransport("deterministic_fixture", () => "Simulated response.");
    this.policy = {
      hitlMode: params.hitlMode || "DENY_ALL",
      allowProductionDb: false,
      allowExternalMutations: false,
      allowRealDelivery: false,
    };
    this.deliverySink = new InMemoryDeliveryCaptureSink();
    if (params.approvalStore) {
      this.approvalStore = params.approvalStore;
    } else {
      this.approvalStore = new PendingApprovalStore({
        forceInMemory: true,
        clock: () => this.clock.now(),
      });
    }
    if (params.coordinator) {
      this.coordinator = params.coordinator;
    } else {
      const isolatedKernel = new KernelCapabilityService(new ActionAdapterRegistry(), {
        auditModel: new InMemoryKernelCollection(),
        receiptModel: new InMemoryKernelCollection(),
      });
      this.coordinator = new ExecutionCoordinator(
        isolatedKernel,
        this.approvalStore,
        CapabilityRegistry.getInstance(),
        new ObjectiveVerificationEngine()
      );
    }
  }

  /**
   * Fails closed if the simulation adapter references production singletons.
   */
  assertIsolatedFromProduction(): void {
    if (this.coordinator === ExecutionCoordinator.getInstance()) {
      throw new SimulationIsolationViolationError(
        "SimulationRuntimeAdapter must not use the production ExecutionCoordinator singleton."
      );
    }
    if (this.approvalStore === PendingApprovalStore.getInstance()) {
      throw new SimulationIsolationViolationError(
        "SimulationRuntimeAdapter must not use the production PendingApprovalStore singleton."
      );
    }
  }

  createContext(params: {
    userId: string;
    conversationId?: string;
    requestId?: string;
    executionId?: string;
    timezone?: string;
  }): RequestContext {
    return createRequestContext({
      environment: "simulation",
      userId: params.userId,
      conversationId: params.conversationId,
      requestId: params.requestId,
      executionId: params.executionId,
      timezone: params.timezone || "UTC",
      referenceTimeMs: this.clock.now(),
      clock: () => this.clock.now(),
      interactionChannel: "simulation",
      governancePolicy: {
        environment: "simulation",
        requireHmacApprovalForExternalWrites: true,
        allowAutoApproveLowRiskSimulation: this.policy.hitlMode === "AUTO_APPROVE_LOW_RISK",
      },
    });
  }

  async runPlan(
    userId: string,
    plan: WorkflowExecutionPlan,
    explicitProposals?: ActionProposal[],
    options?: CoordinatedExecutionOptions & { persistTrace?: boolean }
  ) {
    this.assertIsolatedFromProduction();
    for (const step of plan.steps) {
      assertSimulationSideEffectAllowed((step as any).capabilityURN);
    }
    const ctx = this.createContext({ userId });
    const traceCtx = createTraceContext({
      traceId: ctx.traceId,
      requestId: ctx.requestId,
      executionId: ctx.executionId,
      userId,
      surface: "simulation",
      environment: "simulation",
    });

    const result = await runWithTraceContext(traceCtx, async () => {
      return withSpan(
        {
          layer: "routing",
          component: "SimulationRuntimeAdapter",
          operation: "runPlan",
          inputs: { stepCount: plan.steps.length, hitlMode: this.policy.hitlMode },
        },
        async (span) => {
          const r = await this.coordinator.executePlan(ctx, plan, explicitProposals, options);
          span.setOutput({ status: r.status, actionsExecuted: r.actionsExecuted });
          return r;
        }
      );
    });

    if (options?.persistTrace !== false) {
      await TracePersistenceService.getInstance().persistTrace({
        ctx: traceCtx,
        status:
          result.status === "AWAITING_APPROVAL"
            ? "AWAITING_CONFIRMATION"
            : result.status === "SUCCEEDED"
              ? "COMPLETED"
              : "FAILED",
        terminationReason: `SIMULATION:${result.status}`,
        userMessage: plan.userRequest,
      });
    }

    if (result.status === "AWAITING_APPROVAL" && result.pendingApprovalId) {
      const claim = await this.approvalStore.claim({
        approvalId: result.pendingApprovalId,
        userId,
        resumedTraceId: `trc_sim_resumed_${ctx.executionId}`,
        nowMs: this.clock.now(),
      });
      if (claim.ok) {
        if (this.policy.hitlMode === "SCRIPTED_REJECT" || this.policy.hitlMode === "DENY_ALL") {
          await this.approvalStore.finalize({
            approvalId: result.pendingApprovalId,
            leaseToken: claim.leaseToken,
            status: "REJECTED",
            reason: `Simulation policy: ${this.policy.hitlMode}`,
          });
          this.deliverySink.capture(
            "notification",
            userId,
            { event: "approval_rejected", approvalId: result.pendingApprovalId },
            this.clock.now()
          );
          return { ...result, status: "FAILED" as const, simulationHitlOutcome: "REJECTED" };
        }
        if (this.policy.hitlMode === "EXPIRE_ALL") {
          await this.approvalStore.finalize({
            approvalId: result.pendingApprovalId,
            leaseToken: claim.leaseToken,
            status: "EXPIRED",
            reason: "Simulation policy: EXPIRE_ALL",
          });
          return { ...result, status: "FAILED" as const, simulationHitlOutcome: "EXPIRED" };
        }
      }
    }

    this.deliverySink.capture(
      "sse",
      userId,
      { executionId: result.executionId, status: result.status, actionsExecuted: result.actionsExecuted },
      this.clock.now()
    );
    return result;
  }

  /**
   * Executes a conversational turn through the shared ExecutionCoordinator
   * inside an isolated simulation TraceContext.
   */
  async runTurn(
    req: SupervisorRequest,
    router: DynamicRouter
  ): Promise<SupervisorResponse> {
    const ctx = this.createContext({
      userId: req.userId,
      conversationId: req.conversationId,
      requestId: req.requestId,
      executionId: req.executionId,
      timezone: req.timezone,
    });
    const traceCtx = createTraceContext({
      traceId: ctx.traceId,
      requestId: ctx.requestId,
      executionId: ctx.executionId,
      conversationId: ctx.conversationId,
      userId: req.userId,
      surface: "simulation",
      environment: "simulation",
    });

    const response = await runWithTraceContext(traceCtx, () =>
      this.coordinator.executeTurn(ctx, { req, router })
    );

    this.deliverySink.capture(
      "message",
      req.userId,
      { executionId: response.executionId, response: response.response },
      this.clock.now()
    );

    await TracePersistenceService.getInstance().persistTrace({
      ctx: traceCtx,
      status: "COMPLETED",
      routingStrategy: response.routingDecision?.strategy,
      terminationReason: response.terminationReason,
      userMessage: req.message,
      finalResponse: response.response,
    });

    return response;
  }
}
