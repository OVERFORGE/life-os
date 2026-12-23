import { PlanValidator } from "../planning/PlanValidator";
import { WorkflowExecutionGraph } from "../graph/WorkflowExecutionGraph";
import { ConflictGovernanceEngine } from "../graph/ConflictGovernanceEngine";
import { StepDataResolver } from "../workspace/StepDataResolver";
import { KernelCapabilityService } from "../kernel/KernelCapabilityService";
import { ActionAdapterRegistry } from "../kernel/ActionAdapters";
import { ObjectiveVerificationEngine } from "../verification/ObjectiveVerificationEngine";
import { PendingApprovalStore } from "../approval/PendingApprovalStore";
import { CapabilityRegistry } from "../capabilities/CapabilityRegistry";
import { withSpan, linkTraceAction } from "../observability/TraceContext";
import type { ActionProposal } from "../contracts/ActionProposalContracts";
import type {
  PlanStepDefinition,
  ResourceReservation,
  WorkflowExecutionPlan,
  WorkflowGraphSnapshot,
} from "../contracts/WorkflowExecutionContracts";
import type { RequestContext } from "./RequestContext";
import type {
  SupervisorRequest,
  SupervisorResponse,
  IProviderConnectionChecker,
} from "../supervisor/Supervisor";
import type { DynamicRouter } from "../supervisor/DynamicRouter";
import type { ReActOrchestrator } from "../react/ReActOrchestrator";

export type CoordinatedExecutionStatus =
  | "SUCCEEDED"
  | "FAILED"
  | "PARTIALLY_SUCCEEDED"
  | "PENDING"
  | "AWAITING_APPROVAL"
  | "CANCELLED"
  | "OUTCOME_UNKNOWN"
  | "COMPENSATION_REQUIRED"
  | "COMPENSATION_FAILED";

export type CompensationClassification =
  | "COMPENSATED"
  | "COMPENSATION_FAILED"
  | "IRREVERSIBLE"
  | "NOT_ATTEMPTED"
  | "UNKNOWN_QUARANTINED";

export interface StepCompensationOutcome {
  attempted: boolean;
  compensated: boolean;
  classification: CompensationClassification;
  error?: string;
  reversalDetails?: string;
}

export interface CoordinatedStepOutcome {
  stepId: string;
  executionId: string;
  actionId: string;
  idempotencyKey: string;
  actionType: string;
  capabilityURN?: string;
  status:
  | "SUCCEEDED"
  | "FAILED"
  | "AWAITING_APPROVAL"
  | "SKIPPED"
  | "CANCELLED"
  | "OUTCOME_UNKNOWN";
  mutationConfirmed?: boolean;
  verificationStatus?: string;
  data?: any;
  error?: string;
  errorCode?: string;
  approvalId?: string;
  compensation?: StepCompensationOutcome;
}

export interface CoordinatedExecutionOptions {
  /** Whether to trigger reverse-order compensation when a multi-step plan fails or is cancelled. Default: true. */
  compensateOnFailure?: boolean;
  /** Skip re-executing steps already completed before approval pause. */
  priorCompletedOutputs?: Record<string, any>;
  /** Explicit stepId already approved by HMAC PendingApprovalStore during resumeFromApproval. */
  approvedStepId?: string;
  /** Explicit approvalId authorizing approvedStepId. */
  approvedApprovalId?: string;
  /** Disable PlanValidator catalog lookup ONLY for synthetic internal unit-test actionTypes explicitly registered in the kernel's ActionAdapterRegistry. Structural DAG/cycle/budget/depth/$ref/registered-schema checks ALWAYS run. */
  allowRegisteredAdapterActions?: boolean;
  /** Pre-existing resource reservations (e.g. AMBIGUOUS_RETAINED reservations from a prior run). */
  initialReservations?: ResourceReservation[];
}

export interface CoordinatedExecutionResult {
  executionId: string;
  traceId: string;
  parentTraceId?: string;
  status: CoordinatedExecutionStatus;
  steps: CoordinatedStepOutcome[];
  actionsExecuted: number;
  executionOrder: string[];
  errorCode?: string;
  validationErrors?: string[];
  pendingApprovalId?: string;
  pendingApprovalSignature?: string;
  graphSnapshot?: WorkflowGraphSnapshot;
  verification?: {
    verified: boolean;
    outcomeStatus: string;
    truthfulDisclosure: string;
  };
  downstreamPropagation?: {
    status: "PENDING" | "NOT_APPLICABLE" | "UNKNOWN";
    outboxEventIds?: string[];
  };
  durationMs: number;
}

export interface ExecutedStepRecord {
  stepId: string;
  proposal: ActionProposal;
  result: any;
  outcome: CoordinatedStepOutcome;
  uncertain: boolean;
}

/**
 * ExecutionCoordinator
 *
 * Single authoritative runtime coordinator unifying:
 *  - Atomic 1-step operations (compiled as a 1-node DAG)
 *  - Multi-step DAG workflows (dependency-ordered via WorkflowExecutionGraph)
 *  - Deterministic structural, catalog, schema, cycle & budget validation via PlanValidator
 *  - Concurrency conflict governance & reservation safety via ConflictGovernanceEngine
 *  - Cryptographically bound HITL approvals & resumption via PendingApprovalStore
 *  - Sovereign mutation execution via KernelCapabilityService
 *  - Objective post-execution verification via ObjectiveVerificationEngine
 *  - Honest reverse-order compensation & uncertain-outcome quarantine
 */
export class ExecutionCoordinator {
  private static instance: ExecutionCoordinator;

  constructor(
    private readonly kernel: KernelCapabilityService = KernelCapabilityService.getInstance(),
    private readonly approvalStore: PendingApprovalStore = PendingApprovalStore.getInstance(),
    private readonly registry: CapabilityRegistry = CapabilityRegistry.getInstance(),
    private readonly verifier: ObjectiveVerificationEngine = new ObjectiveVerificationEngine()
  ) { }

  static getInstance(): ExecutionCoordinator {
    if (!ExecutionCoordinator.instance) {
      ExecutionCoordinator.instance = new ExecutionCoordinator();
    }
    return ExecutionCoordinator.instance;
  }

  /**
   * Authoritative unified turn orchestration entrypoint invoked by Supervisor.processRequest().
   * Owns RequestContext lifecycle, delegates AI turn control-flow to LifeOSOrchestrationGraph,
   * and guarantees bounded post-commit task flushing.
   */
  async executeTurn(
    ctx: RequestContext,
    params: {
      req: SupervisorRequest;
      router: DynamicRouter;
      kernel?: any;
      reactOrchestrator?: ReActOrchestrator;
      connectionChecker?: IProviderConnectionChecker;
    }
  ): Promise<SupervisorResponse> {
    const { LifeOSOrchestrationGraph } = await import("../langgraph/LifeOSOrchestrationGraph");
    const enrichedReq: SupervisorRequest = {
      ...params.req,
      requestId: ctx.requestId,
      executionId: ctx.executionId,
      timezone: params.req.timezone || ctx.timezone,
      referenceTimeMs: params.req.referenceTimeMs ?? ctx.referenceTimeMs,
      abortSignal: params.req.abortSignal || ctx.abortSignal,
    };

    try {
      return await withSpan(
        {
          layer: "routing",
          component: "ExecutionCoordinator",
          operation: "executeTurn",
          inputs: {
            executionId: ctx.executionId,
            channel: ctx.interactionChannel,
            environment: ctx.environment,
          },
        },
        async (span) => {
          const res = await LifeOSOrchestrationGraph.getInstance().runTurn({
            req: enrichedReq,
            router: params.router,
            kernel: params.kernel || this.kernel,
            reactOrchestrator: params.reactOrchestrator,
            connectionChecker: params.connectionChecker,
          });
          span.setOutput({
            terminationReason: res.terminationReason,
            actionsExecuted: res.actionsExecuted,
            routingStrategy: res.routingDecision?.strategy,
          });
          return res;
        }
      );
    } finally {
      if (ctx.postCommitRegistry.size > 0) {
        await ctx.postCommitRegistry.flush(1500);
      }
    }
  }

  /**
   * Executes a single atomic ActionProposal through the exact same
   * coordinator lifecycle as a multi-step DAG plan.
   */
  async executeAtomic(
    ctx: RequestContext,
    proposal: ActionProposal,
    options?: CoordinatedExecutionOptions
  ): Promise<CoordinatedExecutionResult> {
    const plan: WorkflowExecutionPlan = {
      goal: proposal.rationale || `Execute ${proposal.actionType}`,
      userRequest: proposal.rationale || proposal.actionType,
      steps: [
        {
          stepId: proposal.id || "step_1",
          description: proposal.rationale || proposal.actionType,
          capabilityURN:
            proposal.payload?.capabilityURN || `lifeos.action.${proposal.actionType}`,
          actionType: proposal.actionType,
          parameters: proposal.payload || {},
          dependsOn: [],
        } as unknown as PlanStepDefinition,
      ],
    };
    return this.executePlan(ctx, plan, [proposal], {
      allowRegisteredAdapterActions: true,
      ...options,
    });
  }

  /**
   * Validates a WorkflowExecutionPlan against RequestContext budgets,
   * structural DAG invariants (missing deps, duplicates, cycles), and
   * PlanValidator catalog/schema compliance.
   */
  validatePlan(
    ctx: RequestContext,
    plan: WorkflowExecutionPlan,
    options?: { allowRegisteredAdapterActions?: boolean; explicitProposals?: ActionProposal[] }
  ): {
    valid: boolean;
    errorCode?: string;
    errors: string[];
    normalizedPlan?: WorkflowExecutionPlan;
  } {
    if (!plan || !Array.isArray(plan.steps)) {
      return {
        valid: false,
        errorCode: "INVALID_PLAN",
        errors: ["Plan must include a steps array."],
      };
    }

    const maxSteps = Math.max(1, ctx.governancePolicy.maxPlanSteps || 12);
    if (plan.steps.length > maxSteps) {
      return {
        valid: false,
        errorCode: "MAX_PLAN_STEPS_EXCEEDED",
        errors: [
          `Plan contains ${plan.steps.length} steps, exceeding RequestContext maxPlanSteps=${maxSteps}.`,
        ],
      };
    }

    // 1. Always enforce structural DAG invariants (duplicate IDs, missing deps, self/multi-node cycles)
    const stepIds = new Set<string>();
    const stepsById = new Map<string, PlanStepDefinition>();
    for (const s of plan.steps) {
      if (!s?.stepId || typeof s.stepId !== "string") {
        return {
          valid: false,
          errorCode: "INVALID_STEP",
          errors: ["Every plan step must include a non-empty string stepId."],
        };
      }
      if (stepIds.has(s.stepId)) {
        return {
          valid: false,
          errorCode: "DUPLICATE_STEP_ID",
          errors: [`Duplicate stepId "${s.stepId}".`],
        };
      }
      stepIds.add(s.stepId);
      stepsById.set(s.stepId, s);
    }

    const inDegree = new Map<string, number>();
    const adjacency = new Map<string, string[]>();
    for (const s of plan.steps) {
      inDegree.set(s.stepId, 0);
      adjacency.set(s.stepId, []);
    }
    for (const s of plan.steps) {
      const deps = this.getStepDependencies(s);
      for (const d of deps) {
        if (!stepIds.has(d)) {
          return {
            valid: false,
            errorCode: "UNDECLARED_DEPENDENCY_REFERENCE",
            errors: [`Step "${s.stepId}" depends on missing step "${d}".`],
          };
        }
        if (d === s.stepId) {
          return {
            valid: false,
            errorCode: "DEPENDENCY_CYCLE_DETECTED",
            errors: [`Self-referential dependency cycle on step "${s.stepId}".`],
          };
        }
        inDegree.set(s.stepId, (inDegree.get(s.stepId) || 0) + 1);
        adjacency.get(d)!.push(s.stepId);
      }
    }

    const queue: string[] = [];
    const depthMap = new Map<string, number>();
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) {
        queue.push(id);
        depthMap.set(id, 1);
      }
    }
    const topoOrder: string[] = [];
    while (queue.length > 0) {
      const u = queue.shift()!;
      topoOrder.push(u);
      const currentDepth = depthMap.get(u) || 1;
      for (const v of adjacency.get(u) || []) {
        const nextDepth = Math.max(depthMap.get(v) || 1, currentDepth + 1);
        depthMap.set(v, nextDepth);
        const nextDeg = (inDegree.get(v) || 1) - 1;
        inDegree.set(v, nextDeg);
        if (nextDeg === 0) queue.push(v);
      }
    }
    if (topoOrder.length !== plan.steps.length) {
      return {
        valid: false,
        errorCode: "DEPENDENCY_CYCLE_DETECTED",
        errors: ["Circular dependency detected in workflow plan."],
      };
    }

    // 2. Run PlanValidator for catalog/schema/depth/$ref enforcement
    const normalizedInput: WorkflowExecutionPlan = {
      ...plan,
      steps: plan.steps.map((s) => ({
        ...s,
        dependsOn: this.getStepDependencies(s),
      })),
    };

    const validatorResult = PlanValidator.validate(normalizedInput, this.registry);
    if (!validatorResult.valid) {
      // Allow kernel-registered internal adapters ONLY when explicitly opted in by caller (e.g. executeAtomic / internal plan tests)
      const adapterRegistry = this.getAdapterRegistry();
      const allCoveredByAdapters =
        Boolean(options?.allowRegisteredAdapterActions) &&
        normalizedInput.steps.every((s) => {
          const actionType = (s as any).actionType;
          const urn = (s as any).capabilityURN || actionType;
          return (
            this.registry.hasCapability(urn) ||
            Boolean(actionType && adapterRegistry.get(actionType))
          );
        });

      const isUnknownCapOnly =
        validatorResult.reason?.includes("UNKNOWN_CAPABILITY_URN") && allCoveredByAdapters;

      if (!isUnknownCapOnly) {
        const codeMatch = validatorResult.reason?.match(/^\[([A-Z_]+)\]/);
        return {
          valid: false,
          errorCode: codeMatch?.[1] || "PLAN_VALIDATION_FAILED",
          errors: validatorResult.errors || [validatorResult.reason || "Plan validation failed"],
        };
      }

      // Even with allowRegisteredAdapterActions, still enforce:
      // (a) Schema validation for every step whose URN IS registered in CapabilityRegistry
      for (const s of normalizedInput.steps) {
        const urn = (s as any).capabilityURN || (s as any).actionType;
        if (urn && this.registry.hasCapability(urn)) {
          const descriptor = this.registry.getCapability(urn);
          const paramCheck = CapabilityRegistry.validateObjectAgainstSchema(
            descriptor?.parametersSchema,
            (s as any).parameters,
            { allowDynamicRefs: true }
          );
          if (!paramCheck.valid) {
            return {
              valid: false,
              errorCode: "INVALID_STEP_PARAMETERS",
              errors: paramCheck.errors || [
                paramCheck.reason || `Invalid parameters for step "${s.stepId}".`,
              ],
            };
          }
        }
      }

      // (b) Critical path depth limit (<= 5)
      let maxDepth = 0;
      for (const d of depthMap.values()) {
        if (d > maxDepth) maxDepth = d;
      }
      if (maxDepth > 5) {
        return {
          valid: false,
          errorCode: "PLAN_DEPTH_EXCEEDED",
          errors: [`Graph critical path depth (${maxDepth}) exceeds maximum limit of 5.`],
        };
      }

      // (c) Forward $ref causal ordering validation
      const topoIndex = new Map<string, number>();
      topoOrder.forEach((id, idx) => topoIndex.set(id, idx));
      for (const s of normalizedInput.steps) {
        const refs = PlanValidator.extractReferences((s as any).parameters);
        const declared = new Set(s.dependsOn || []);
        for (const ref of refs) {
          if (!stepIds.has(ref.targetStepId)) {
            return {
              valid: false,
              errorCode: "UNDECLARED_DEPENDENCY_REFERENCE",
              errors: [
                `Step "${s.stepId}" references undeclared step "${ref.targetStepId}" ($ref:${ref.raw}).`,
              ],
            };
          }
          if (!declared.has(ref.targetStepId)) {
            return {
              valid: false,
              errorCode: "UNDECLARED_DEPENDENCY_REFERENCE",
              errors: [
                `Step "${s.stepId}" references step "${ref.targetStepId}" without declaring it in dependsOn.`,
              ],
            };
          }
          if ((topoIndex.get(ref.targetStepId) ?? 0) >= (topoIndex.get(s.stepId) ?? 0)) {
            return {
              valid: false,
              errorCode: "CAUSAL_ORDERING_VIOLATION",
              errors: [
                `Step "${s.stepId}" references downstream or concurrent step "${ref.targetStepId}".`,
              ],
            };
          }
        }
      }
    }

    return {
      valid: true,
      errors: [],
      normalizedPlan: validatorResult.normalizedPlan || normalizedInput,
    };
  }

  /**
   * Executes a validated 1-node or N-node DAG execution plan with:
   *  - Strict pre-execution validation (PlanValidator + RequestContext budgets)
   *  - Dependency-aware wave scheduling (WorkflowExecutionGraph)
   *  - Concurrency conflict governance & reservation safety (ConflictGovernanceEngine)
   *  - HMAC approval pause/resume (PendingApprovalStore)
   *  - Honest objective verification & uncertain-outcome quarantine
   *  - Reverse-order compensation on failure/cancellation
   */
  async executePlan(
    ctx: RequestContext,
    plan: WorkflowExecutionPlan,
    explicitProposals?: ActionProposal[],
    options?: CoordinatedExecutionOptions
  ): Promise<CoordinatedExecutionResult> {
    const startedAt = ctx.clock();
    const compensateOnFailure = options?.compensateOnFailure !== false;

    if (ctx.abortSignal?.aborted) {
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        status: "CANCELLED",
        steps: [],
        actionsExecuted: 0,
        executionOrder: [],
        errorCode: "ABORTED_BEFORE_START",
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    // 1. Validate plan deterministically before ANY execution
    const validation = await withSpan(
      {
        layer: "routing",
        component: "ExecutionCoordinator",
        operation: "validatePlan",
        inputs: { stepCount: Array.isArray(plan?.steps) ? plan.steps.length : -1 },
      },
      async (span) => {
        const res = this.validatePlan(ctx, plan, {
          allowRegisteredAdapterActions: options?.allowRegisteredAdapterActions,
          explicitProposals,
        });
        span.setOutput({ valid: res.valid, errorCode: res.errorCode });
        return res;
      }
    );

    if (!validation.valid || !validation.normalizedPlan) {
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        status: "FAILED",
        steps: [],
        actionsExecuted: 0,
        executionOrder: [],
        errorCode: validation.errorCode || "PLAN_VALIDATION_FAILED",
        validationErrors: validation.errors,
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    const validatedPlan = validation.normalizedPlan;
    const explicitByStepId = new Map<string, ActionProposal>();
    if (Array.isArray(explicitProposals)) {
      validatedPlan.steps.forEach((step, idx) => {
        const match =
          explicitProposals.find((p) => p.id === step.stepId) || explicitProposals[idx];
        if (match) explicitByStepId.set(step.stepId, match);
      });
    }

    // 2. Build authoritative DAG graph
    const graph = new WorkflowExecutionGraph(validatedPlan, ctx.executionId);
    if (options?.initialReservations && options.initialReservations.length > 0) {
      graph.activeReservations = options.initialReservations.map((r) => ({ ...r }));
    }
    const completedPayloads = new Map<string, any>();
    const outcomesByStepId = new Map<string, CoordinatedStepOutcome>();
    const executionOrder: string[] = [];
    const executedStack: ExecutedStepRecord[] = [];
    let actionsExecuted = 0;

    // Hydrate any prior completed outputs to a fixed point so downstream nodes advance properly
    if (options?.priorCompletedOutputs) {
      const priorEntries = Object.entries(options.priorCompletedOutputs);
      for (const [stepId, payload] of priorEntries) {
        completedPayloads.set(stepId, payload);
        const node = graph.nodes.get(stepId);
        if (node) {
          outcomesByStepId.set(stepId, {
            stepId,
            executionId: ctx.executionId,
            actionId: `${ctx.executionId}_${stepId}_prior`,
            idempotencyKey: `coord_prior_${stepId}`,
            actionType: (node.step as any).actionType || "external_capability_action",
            capabilityURN: (node.step as any).capabilityURN,
            status: "SUCCEEDED",
            mutationConfirmed: true,
            data: payload,
          });
        }
      }
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const [stepId, payload] of priorEntries) {
          const node = graph.nodes.get(stepId);
          if (!node) continue;
          if (node.status === "READY") {
            graph.markInProgress(stepId);
            graph.markCompleted(stepId, payload);
            progressed = true;
          } else if (node.status === "WAITING_FOR_APPROVAL") {
            graph.approveNode(stepId);
            graph.markInProgress(stepId);
            graph.markCompleted(stepId, payload);
            progressed = true;
          }
        }
      }
    }

    // If a step was explicitly approved via resumeFromApproval, advance it from WAITING_FOR_APPROVAL -> READY
    if (options?.approvedStepId) {
      const approvedNode = graph.nodes.get(options.approvedStepId);
      if (approvedNode && approvedNode.status === "WAITING_FOR_APPROVAL") {
        graph.approveNode(options.approvedStepId);
      }
    }

    const maxParallel = Math.max(1, ctx.governancePolicy.maxParallelSteps || 3);
    let failureEncountered = false;
    let unknownEncountered = false;
    let cancelledEncountered = false;
    let lastErrorCode: string | undefined;

    // 3. Wave-based dependency-aware scheduling loop
    while (true) {
      if (ctx.abortSignal?.aborted) {
        cancelledEncountered = true;
        for (const node of graph.nodes.values()) {
          if (node.status === "PENDING" || node.status === "READY") {
            graph.markCancelled(node.stepId, "Execution cancelled via abortSignal");
            outcomesByStepId.set(node.stepId, {
              stepId: node.stepId,
              executionId: ctx.executionId,
              actionId: `${ctx.executionId}_${node.stepId}`,
              idempotencyKey: `coord_${ctx.executionId}_${node.stepId}`,
              actionType: (node.step as any).actionType || "external_capability_action",
              capabilityURN: (node.step as any).capabilityURN,
              status: "CANCELLED",
              error: "Cancelled via abortSignal",
            });
          }
        }
        break;
      }

      // Check for any node paused awaiting approval before dispatching new waves
      const awaitingNode = Array.from(graph.nodes.values()).find((n) => {
        if (n.status !== "WAITING_FOR_APPROVAL") return false;
        if (options?.approvedStepId === n.stepId && options?.approvedApprovalId) {
          return false;
        }
        return true;
      });

      if (awaitingNode && !this.shouldAutoApproveNode(ctx, awaitingNode.step)) {
        const paused = await this.createApprovalPause(
          ctx,
          awaitingNode.step,
          explicitByStepId.get(awaitingNode.stepId),
          completedPayloads,
          validatedPlan,
          graph
        );
        outcomesByStepId.set(awaitingNode.stepId, paused.outcome);
        return {
          executionId: ctx.executionId,
          traceId: ctx.traceId,
          parentTraceId: ctx.parentTraceId,
          status: "AWAITING_APPROVAL",
          steps: this.collectOrderedOutcomes(validatedPlan.steps, outcomesByStepId),
          actionsExecuted,
          executionOrder,
          pendingApprovalId: paused.approvalId,
          pendingApprovalSignature: paused.signature,
          graphSnapshot: graph.serializeSnapshot(),
          durationMs: Math.max(0, ctx.clock() - startedAt),
        };
      }

      // Auto-advance WAITING_FOR_APPROVAL nodes eligible under simulation policy or explicit approval
      for (const n of graph.nodes.values()) {
        if (
          n.status === "WAITING_FOR_APPROVAL" &&
          (this.shouldAutoApproveNode(ctx, n.step) ||
            (options?.approvedStepId === n.stepId && options?.approvedApprovalId))
        ) {
          graph.approveNode(n.stepId);
        }
      }

      const readyNodes = graph.getReadyNodes();
      if (readyNodes.length === 0) {
        break;
      }

      // Select conflict-free concurrent batch obeying BOTH ConflictGovernanceEngine and RequestContext.maxParallelSteps
      const { runnableBatch } = ConflictGovernanceEngine.selectConcurrentBatch(
        readyNodes,
        ctx.userId,
        graph.activeReservations,
        this.registry,
        maxParallel
      );
      const boundedBatch = runnableBatch.slice(0, maxParallel);
      if (boundedBatch.length === 0) {
        // Active/ambiguous reservation collision prevents safe dispatch
        unknownEncountered = true;
        lastErrorCode = "RESERVATION_CONFLICT_BLOCKED";
        break;
      }

      // Check HITL approval requirement on every node in the batch before acquiring locks
      for (const node of boundedBatch) {
        const step: any = node.step;
        const resolvedParams = this.resolveStepParams(step.parameters || {}, completedPayloads);
        const capURN: string | undefined = step.capabilityURN || resolvedParams?.capabilityURN;
        const capDescriptor = capURN ? this.registry.getCapability(capURN) : undefined;
        const isExplicitlyApproved =
          (options?.approvedStepId === node.stepId && Boolean(options?.approvedApprovalId)) ||
          Boolean(resolvedParams?.userExplicitlyConfirmedSchema) ||
          Boolean(resolvedParams?.approvalId);

        const needsApproval =
          !isExplicitlyApproved &&
          ctx.governancePolicy.requireHmacApprovalForExternalWrites &&
          (capDescriptor?.requiresApproval === true ||
            Boolean(step.requiresConfirmation) ||
            (capDescriptor?.requiredResources || []).some(
              (r: any) => r.accessMode === "EXCLUSIVE_LOCK"
            )) &&
          !(
            ctx.governancePolicy.allowAutoApproveLowRiskSimulation &&
            ctx.environment === "simulation" &&
            capDescriptor?.isReversible === true
          );

        if (needsApproval) {
          graph.markWaitingForApproval(node.stepId);
          const paused = await this.createApprovalPause(
            ctx,
            step,
            explicitByStepId.get(node.stepId),
            completedPayloads,
            validatedPlan,
            graph
          );
          outcomesByStepId.set(node.stepId, paused.outcome);
          return {
            executionId: ctx.executionId,
            traceId: ctx.traceId,
            parentTraceId: ctx.parentTraceId,
            status: "AWAITING_APPROVAL",
            steps: this.collectOrderedOutcomes(validatedPlan.steps, outcomesByStepId),
            actionsExecuted,
            executionOrder,
            pendingApprovalId: paused.approvalId,
            pendingApprovalSignature: paused.signature,
            graphSnapshot: graph.serializeSnapshot(),
            durationMs: Math.max(0, ctx.clock() - startedAt),
          };
        }
      }

      // Acquire durable reservations and execute the wave concurrently
      ConflictGovernanceEngine.acquireReservations(boundedBatch, ctx.userId, graph, this.registry);

      for (const node of boundedBatch) {
        graph.markInProgress(node.stepId);
      }

      const batchResults = await Promise.all(
        boundedBatch.map((node) =>
          this.executeSingleNode(
            ctx,
            node.step,
            explicitByStepId.get(node.stepId),
            completedPayloads,
            options
          )
        )
      );

      for (const res of batchResults) {
        executionOrder.push(res.stepId);
        outcomesByStepId.set(res.stepId, res.outcome);

        if (res.uncertain) {
          unknownEncountered = true;
          lastErrorCode = res.outcome.errorCode || "OUTCOME_UNKNOWN";
          graph.markOutcomeUnknown(res.stepId, res.outcome.error || "Uncertain mutation outcome");
          // Quarantine reservation as AMBIGUOUS_RETAINED (do NOT release!)
          ConflictGovernanceEngine.releaseReservations({
            stepId: res.stepId,
            graph,
            auditStatus: "OUTCOME_UNKNOWN",
            verificationStatus: "INCONCLUSIVE",
          });
          executedStack.push({
            stepId: res.stepId,
            proposal: res.proposal,
            result: res.rawResult,
            outcome: res.outcome,
            uncertain: true,
          });
        } else if (res.outcome.status === "SUCCEEDED") {
          actionsExecuted += 1;
          completedPayloads.set(res.stepId, res.outcome.data);
          graph.markCompleted(res.stepId, res.outcome.data);
          // Release completed step's reservation so subsequent waves in the same plan
          // can proceed on the same resource; if objective verification later fails
          // or is inconclusive, we retain reservations explicitly below.
          ConflictGovernanceEngine.releaseReservations({
            stepId: res.stepId,
            graph,
            auditStatus: "SUCCEEDED",
            verificationStatus: "VERIFIED",
          });
          executedStack.push({
            stepId: res.stepId,
            proposal: res.proposal,
            result: res.rawResult,
            outcome: res.outcome,
            uncertain: false,
          });
        } else {
          failureEncountered = true;
          lastErrorCode = res.outcome.errorCode || "STEP_FAILED";
          graph.markFailed(res.stepId, res.outcome.error || "Step execution failed");
          ConflictGovernanceEngine.releaseReservations({
            stepId: res.stepId,
            graph,
            auditStatus: "FAILED_CONFIRMED",
          });
        }
      }

      if (failureEncountered || unknownEncountered) {
        break;
      }
    }

    // Mark any BLOCKED / unstarted downstream nodes as SKIPPED honestly
    for (const node of graph.nodes.values()) {
      if (!outcomesByStepId.has(node.stepId)) {
        outcomesByStepId.set(node.stepId, {
          stepId: node.stepId,
          executionId: ctx.executionId,
          actionId: `${ctx.executionId}_${node.stepId}`,
          idempotencyKey: `coord_${ctx.executionId}_${node.stepId}`,
          actionType: (node.step as any).actionType || "external_capability_action",
          capabilityURN: (node.step as any).capabilityURN,
          status: cancelledEncountered ? "CANCELLED" : "SKIPPED",
          error:
            node.error ||
            (cancelledEncountered
              ? "Skipped due to cancellation"
              : "Skipped due to upstream failure or quarantine"),
        });
      }
    }

    // 4. Handle uncertain outcome (quarantine without blind retry or fake rollback)
    if (unknownEncountered) {
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        status: "OUTCOME_UNKNOWN",
        steps: this.collectOrderedOutcomes(validatedPlan.steps, outcomesByStepId),
        actionsExecuted,
        executionOrder,
        errorCode: lastErrorCode || "OUTCOME_UNKNOWN",
        graphSnapshot: graph.serializeSnapshot(),
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    // 5. Handle failure or cancellation with honest reverse-order compensation
    if (failureEncountered || cancelledEncountered) {
      let compensationStatus: CoordinatedExecutionStatus | undefined;

      if (compensateOnFailure && executedStack.length > 0) {
        const compSummary = await this.compensateExecutedSteps(ctx, executedStack);
        for (const [stepId, compOutcome] of compSummary.byStepId.entries()) {
          const existing = outcomesByStepId.get(stepId);
          if (existing) existing.compensation = compOutcome;
          if (compOutcome.compensated) {
            ConflictGovernanceEngine.releaseReservations({
              stepId,
              graph,
              verificationStatus: "COMPENSATED_VERIFIED",
            });
          } else {
            ConflictGovernanceEngine.releaseReservations({
              stepId,
              graph,
              auditStatus: "OUTCOME_UNKNOWN",
              verificationStatus: "INCONCLUSIVE",
            });
          }
        }
        if (compSummary.anyFailed) {
          compensationStatus = "COMPENSATION_FAILED";
        } else if (compSummary.anyIrreversible) {
          compensationStatus = "COMPENSATION_REQUIRED";
        }
      }

      const finalStatus: CoordinatedExecutionStatus = cancelledEncountered
        ? compensationStatus || "CANCELLED"
        : compensationStatus || (actionsExecuted > 0 ? "PARTIALLY_SUCCEEDED" : "FAILED");

      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        status: finalStatus,
        steps: this.collectOrderedOutcomes(validatedPlan.steps, outcomesByStepId),
        actionsExecuted,
        executionOrder,
        errorCode: lastErrorCode,
        graphSnapshot: graph.serializeSnapshot(),
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    // 6. Objective post-execution verification (never self-certify SUCCEEDED on failure/inconclusive)
    const orderedOutcomes = this.collectOrderedOutcomes(validatedPlan.steps, outcomesByStepId);
    const verificationResult = await withSpan(
      {
        layer: "kernel",
        component: "ObjectiveVerificationEngine",
        operation: "verifyWorkflowObjective",
        inputs: { actionsExecuted },
      },
      async (span) => {
        try {
          const v = await this.verifier.verifyWorkflowObjective(
            {
              userId: ctx.userId,
              executionId: ctx.executionId,
              checkpointId: `chk_${ctx.executionId}`,
              workspaceStateVersion: actionsExecuted,
              userRequest: validatedPlan.userRequest,
              goal: validatedPlan.goal,
            } as any,
            { claimedOutcome: `Executed ${actionsExecuted} step(s) for "${validatedPlan.goal}".` },
            orderedOutcomes
              .filter((o) => o.status === "SUCCEEDED")
              .map((o) => ({
                stepId: o.stepId,
                actionType: o.actionType,
                capabilityURN: o.capabilityURN,
                data: o.data,
                status: "SUCCESS",
                parameters: {},
                timestamp: ctx.clock(),
              })),
            this.kernel
          );
          span.setOutput({ verified: v.verified, outcomeStatus: v.outcomeStatus });
          return v;
        } catch (err: any) {
          const errOut = {
            verified: false,
            outcomeStatus: "INCONCLUSIVE",
            truthfulDisclosure: `Verification threw error: ${err?.message || String(err)}`,
          };
          span.setErrorCode("VERIFICATION_EXCEPTION");
          span.setOutput(errOut);
          return errOut;
        }
      }
    );

    let overallStatus: CoordinatedExecutionStatus = "SUCCEEDED";
    let verificationErrorCode: string | undefined;

    if (verificationResult) {
      if (verificationResult.outcomeStatus === "INCONCLUSIVE") {
        overallStatus = "OUTCOME_UNKNOWN";
        verificationErrorCode = "VERIFICATION_INCONCLUSIVE";
      } else if (!verificationResult.verified || verificationResult.outcomeStatus === "NOT_VERIFIED") {
        overallStatus = actionsExecuted > 0 ? "PARTIALLY_SUCCEEDED" : "FAILED";
        verificationErrorCode = "OBJECTIVE_VERIFICATION_FAILED";
      }
    }

    for (const o of orderedOutcomes) {
      if (o.status === "SUCCEEDED") {
        o.verificationStatus = verificationResult?.outcomeStatus || "VERIFIED_WITH_LIMITATIONS";
        const isInconclusive = verificationResult?.outcomeStatus === "INCONCLUSIVE";
        const isFailedVerify =
          !verificationResult?.verified || verificationResult?.outcomeStatus === "NOT_VERIFIED";
        ConflictGovernanceEngine.releaseReservations({
          stepId: o.stepId,
          graph,
          auditStatus: "SUCCEEDED",
          verificationStatus: isInconclusive
            ? "INCONCLUSIVE"
            : isFailedVerify
              ? "NOT_VERIFIED"
              : "VERIFIED",
        });
      }
    }

    return {
      executionId: ctx.executionId,
      traceId: ctx.traceId,
      parentTraceId: ctx.parentTraceId,
      status: overallStatus,
      steps: orderedOutcomes,
      actionsExecuted,
      executionOrder,
      errorCode: verificationErrorCode,
      graphSnapshot: graph.serializeSnapshot(),
      verification: verificationResult
        ? {
          verified: Boolean(verificationResult.verified),
          outcomeStatus: verificationResult.outcomeStatus,
          truthfulDisclosure: verificationResult.truthfulDisclosure,
        }
        : undefined,
      downstreamPropagation: {
        status: actionsExecuted > 0 ? "PENDING" : "NOT_APPLICABLE",
      },
      durationMs: Math.max(0, ctx.clock() - startedAt),
    };
  }

  /**
   * Executes reverse-order compensation for executed steps.
   * Never fakes success: classifies each step honestly as COMPENSATED,
   * COMPENSATION_FAILED, IRREVERSIBLE, or UNKNOWN_QUARANTINED.
   */
  async compensateExecutedSteps(
    ctx: RequestContext,
    executedStack: ExecutedStepRecord[]
  ): Promise<{
    byStepId: Map<string, StepCompensationOutcome>;
    anyFailed: boolean;
    anyIrreversible: boolean;
  }> {
    const adapterRegistry = this.getAdapterRegistry();
    const byStepId = new Map<string, StepCompensationOutcome>();
    let anyFailed = false;
    let anyIrreversible = false;

    await withSpan(
      {
        layer: "kernel",
        component: "ExecutionCoordinator",
        operation: "compensateExecutedSteps",
        inputs: { count: executedStack.length },
      },
      async (span) => {
        // Strict reverse execution order
        for (let i = executedStack.length - 1; i >= 0; i--) {
          const entry = executedStack[i];
          if (entry.uncertain) {
            byStepId.set(entry.stepId, {
              attempted: false,
              compensated: false,
              classification: "UNKNOWN_QUARANTINED",
              error: "Step outcome is unknown; quarantined instead of blindly compensating.",
            });
            continue;
          }

          if (entry.proposal.reversibility === "irreversible_external") {
            anyIrreversible = true;
            byStepId.set(entry.stepId, {
              attempted: false,
              compensated: false,
              classification: "IRREVERSIBLE",
              error: "Irreversible external side effect cannot be automatically rolled back.",
            });
            continue;
          }

          const adapter = adapterRegistry.get(entry.proposal.actionType);
          if (!adapter || typeof adapter.compensate !== "function") {
            anyIrreversible = true;
            byStepId.set(entry.stepId, {
              attempted: false,
              compensated: false,
              classification: "IRREVERSIBLE",
              error: `No compensation adapter registered for "${entry.proposal.actionType}".`,
            });
            continue;
          }

          try {
            const comp = await adapter.compensate(entry.proposal, entry.result, ctx.userId);
            if (comp?.compensated) {
              byStepId.set(entry.stepId, {
                attempted: true,
                compensated: true,
                classification: "COMPENSATED",
                reversalDetails: comp.reversalDetails,
              });
            } else {
              anyFailed = true;
              byStepId.set(entry.stepId, {
                attempted: true,
                compensated: false,
                classification: "COMPENSATION_FAILED",
                error: comp?.error || "Adapter reported compensation incomplete.",
              });
            }
          } catch (err: any) {
            anyFailed = true;
            byStepId.set(entry.stepId, {
              attempted: true,
              compensated: false,
              classification: "COMPENSATION_FAILED",
              error: err?.message || String(err),
            });
          }
        }
        span.setOutput({ anyFailed, anyIrreversible, compensatedCount: byStepId.size });
      }
    );

    return { byStepId, anyFailed, anyIrreversible };
  }

  /**
   * Resumes a suspended execution after an explicit HMAC-verified PendingApproval claim.
   * Preserves originTraceId -> resumed ctx.traceId causal linkage.
   */
  async resumeFromApproval(
    ctx: RequestContext,
    params: {
      approvalId: string;
      decision?: "approve" | "reject" | "cancel";
      reason?: string;
      providedSignature?: string;
      plan?: WorkflowExecutionPlan;
      approvedStepId?: string;
      priorCompletedOutputs?: Record<string, any>;
    }
  ): Promise<CoordinatedExecutionResult> {
    const startedAt = ctx.clock();
    const decision = params.decision || "approve";
    const claim = await this.approvalStore.claim({
      approvalId: params.approvalId,
      userId: ctx.userId,
      resumedTraceId: ctx.traceId,
      providedSignature: params.providedSignature,
      nowMs: ctx.clock(),
    });

    if (!claim.ok) {
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: ctx.parentTraceId,
        status: "FAILED",
        steps: [],
        actionsExecuted: 0,
        executionOrder: [],
        errorCode: `APPROVAL_${claim.code}`,
        validationErrors: [claim.message],
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    const { approval, leaseToken } = claim;
    const linkedCtx: RequestContext = {
      ...ctx,
      parentTraceId: approval.originTraceId,
      parentExecutionId: approval.executionId,
    };

    if (decision === "reject" || decision === "cancel") {
      const finalApprovalStatus = decision === "reject" ? "REJECTED" : "CANCELLED";
      await this.approvalStore.finalize({
        approvalId: approval.approvalId,
        leaseToken,
        status: finalApprovalStatus,
        reason: params.reason || `Approval ${decision}ed`,
      });
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        parentTraceId: approval.originTraceId,
        status: decision === "reject" ? "FAILED" : "CANCELLED",
        steps: [],
        actionsExecuted: 0,
        executionOrder: [],
        errorCode: decision === "reject" ? "APPROVAL_REJECTED" : "APPROVAL_CANCELLED",
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    const continuation = approval.continuationState;
    const effectivePlan: WorkflowExecutionPlan | undefined = params.plan || continuation?.plan;
    const effectiveApprovedStepId =
      params.approvedStepId || continuation?.approvedStepId || effectivePlan?.steps[0]?.stepId;
    const effectivePriorOutputs =
      params.priorCompletedOutputs || continuation?.priorCompletedOutputs;

    const resumePlan: WorkflowExecutionPlan = effectivePlan || {
      goal: approval.summary || `Resume approval ${approval.approvalId}`,
      userRequest: approval.summary || approval.actionType,
      steps: [
        {
          stepId: effectiveApprovedStepId || `apr_${approval.approvalId}`,
          description: approval.summary,
          capabilityURN: approval.capabilityURN,
          actionType: approval.actionType,
          parameters: {
            ...approval.canonicalPayload,
            ...(approval.capabilityURN ? { capabilityURN: approval.capabilityURN } : {}),
            ...(approval.providerId ? { providerId: approval.providerId } : {}),
            approvalId: approval.approvalId,
            userExplicitlyConfirmedSchema: true,
          },
          dependsOn: [],
        } as any,
      ],
    };

    const result = await this.executePlan(linkedCtx, resumePlan, undefined, {
      approvedStepId: effectiveApprovedStepId || resumePlan.steps[0]?.stepId,
      approvedApprovalId: approval.approvalId,
      priorCompletedOutputs: effectivePriorOutputs,
      allowRegisteredAdapterActions: true,
    });

    if (result.status === "SUCCEEDED") {
      await this.approvalStore.finalize({
        approvalId: approval.approvalId,
        leaseToken,
        status: "EXECUTED",
        result: result.steps[result.steps.length - 1]?.data,
      });
    } else if (result.status !== "AWAITING_APPROVAL") {
      await this.approvalStore.finalize({
        approvalId: approval.approvalId,
        leaseToken,
        status: "FAILED",
        error: result.errorCode || result.status,
      });
    }

    return result;
  }

  private async executeSingleNode(
    ctx: RequestContext,
    rawStep: PlanStepDefinition,
    explicitProposal: ActionProposal | undefined,
    completedPayloads: Map<string, any>,
    _options?: CoordinatedExecutionOptions
  ): Promise<{
    stepId: string;
    proposal: ActionProposal;
    rawResult: any;
    outcome: CoordinatedStepOutcome;
    uncertain: boolean;
  }> {
    const step: any = rawStep;
    const resolvedParams = this.resolveStepParams(step.parameters || {}, completedPayloads);
    const capURN: string | undefined = step.capabilityURN || resolvedParams?.capabilityURN;
    const actionType =
      explicitProposal?.actionType || step.actionType || "external_capability_action";
    const rawDomain = explicitProposal?.domain;
    const domain: "productivity" | "health" | "wellness" =
      rawDomain === "health" || rawDomain === "wellness" ? rawDomain : "productivity";
    const actionId = explicitProposal?.id || `${ctx.executionId}_${step.stepId}`;
    const idempotencyKey =
      explicitProposal?.idempotencyKey || `coord_${ctx.executionId}_${step.stepId}`;

    const proposal: ActionProposal = explicitProposal
      ? {
        ...explicitProposal,
        id: actionId,
        idempotencyKey,
        payload: { ...explicitProposal.payload, ...resolvedParams },
      }
      : {
        id: actionId,
        domain,
        actionType,
        payload: {
          ...resolvedParams,
          ...(capURN ? { capabilityURN: capURN } : {}),
        },
        rationale: step.description || `Coordinator step ${step.stepId}`,
        reversibility: "reversible_with_compensation",
        idempotencyKey,
      };

    linkTraceAction(actionId);

    try {
      const execRes = await withSpan(
        {
          layer: "kernel",
          component: "ExecutionCoordinator",
          operation: `step:${step.stepId}`,
          inputs: { actionType, capabilityURN: capURN, idempotencyKey },
        },
        async (span) => {
          const r = await this.kernel.executeAction(ctx.userId, proposal);
          span.setOutput({
            success: r.success,
            status: r.status,
            error: r.error,
          });
          return r;
        }
      );

      const rawStatus = String(execRes.status || "");
      const isUncertain =
        rawStatus === "OUTCOME_UNKNOWN" ||
        rawStatus === "UNKNOWN_EXTERNAL_STATE" ||
        (typeof execRes.error === "string" &&
          /unknown_external_state|outcome_unknown/i.test(execRes.error)) ||
        (!execRes.success &&
          Boolean(execRes.error) &&
          this.verifier.classifyProviderError({ message: execRes.error }).isUncertainMutation);

      if (isUncertain) {
        return {
          stepId: step.stepId,
          proposal,
          rawResult: execRes.data,
          uncertain: true,
          outcome: {
            stepId: step.stepId,
            executionId: ctx.executionId,
            actionId,
            idempotencyKey,
            actionType,
            capabilityURN: capURN,
            status: "OUTCOME_UNKNOWN",
            mutationConfirmed: false,
            error: execRes.error || "Uncertain mutation outcome quarantined.",
            errorCode: "OUTCOME_UNKNOWN",
            data: execRes.data,
          },
        };
      }

      if (!execRes.success) {
        return {
          stepId: step.stepId,
          proposal,
          rawResult: execRes.data,
          uncertain: false,
          outcome: {
            stepId: step.stepId,
            executionId: ctx.executionId,
            actionId,
            idempotencyKey,
            actionType,
            capabilityURN: capURN,
            status: "FAILED",
            mutationConfirmed: false,
            error: execRes.error || "Execution failed",
            errorCode: "STEP_EXECUTION_FAILED",
          },
        };
      }

      return {
        stepId: step.stepId,
        proposal,
        rawResult: execRes.data,
        uncertain: false,
        outcome: {
          stepId: step.stepId,
          executionId: ctx.executionId,
          actionId,
          idempotencyKey,
          actionType,
          capabilityURN: capURN,
          status: "SUCCEEDED",
          mutationConfirmed: true,
          data: execRes.data,
        },
      };
    } catch (err: any) {
      const classified = this.verifier.classifyProviderError(err);
      return {
        stepId: step.stepId,
        proposal,
        rawResult: undefined,
        uncertain: classified.isUncertainMutation,
        outcome: {
          stepId: step.stepId,
          executionId: ctx.executionId,
          actionId,
          idempotencyKey,
          actionType,
          capabilityURN: capURN,
          status: classified.isUncertainMutation ? "OUTCOME_UNKNOWN" : "FAILED",
          mutationConfirmed: false,
          error: err?.message || String(err),
          errorCode: classified.code,
        },
      };
    }
  }

  private async createApprovalPause(
    ctx: RequestContext,
    rawStep: PlanStepDefinition,
    explicitProposal: ActionProposal | undefined,
    completedPayloads: Map<string, any>,
    validatedPlan: WorkflowExecutionPlan,
    _graph: WorkflowExecutionGraph
  ): Promise<{ approvalId: string; signature: string; outcome: CoordinatedStepOutcome }> {
    const step: any = rawStep;
    const resolvedParams = this.resolveStepParams(step.parameters || {}, completedPayloads);
    const capURN: string | undefined = step.capabilityURN || resolvedParams?.capabilityURN;
    const capDescriptor = capURN ? this.registry.getCapability(capURN) : undefined;
    const actionType =
      explicitProposal?.actionType || step.actionType || "external_capability_action";
    const rawDomain = explicitProposal?.domain;
    const domain: "productivity" | "health" | "wellness" =
      rawDomain === "health" || rawDomain === "wellness" ? rawDomain : "productivity";

    const approval = await this.approvalStore.create({
      userId: ctx.userId,
      conversationId: ctx.conversationId,
      executionId: ctx.executionId,
      originTraceId: ctx.traceId,
      domain,
      actionType,
      capabilityURN: capURN,
      providerId: resolvedParams?.providerId || capDescriptor?.source,
      summary: step.description || `Approve ${actionType}`,
      payload: resolvedParams,
      continuationState: {
        plan: validatedPlan,
        approvedStepId: step.stepId,
        priorCompletedOutputs: Object.fromEntries(completedPayloads.entries()),
      },
    });

    return {
      approvalId: approval.approvalId,
      signature: approval.signature,
      outcome: {
        stepId: step.stepId,
        executionId: ctx.executionId,
        actionId: `${ctx.executionId}_${step.stepId}`,
        idempotencyKey: `coord_${ctx.executionId}_${step.stepId}`,
        actionType,
        capabilityURN: capURN,
        status: "AWAITING_APPROVAL",
        approvalId: approval.approvalId,
      },
    };
  }

  private shouldAutoApproveNode(ctx: RequestContext, rawStep: PlanStepDefinition): boolean {
    const step: any = rawStep;
    const capURN: string | undefined = step.capabilityURN || step.parameters?.capabilityURN;
    const capDescriptor = capURN ? this.registry.getCapability(capURN) : undefined;
    return Boolean(
      ctx.governancePolicy.allowAutoApproveLowRiskSimulation &&
      ctx.environment === "simulation" &&
      capDescriptor?.isReversible === true
    );
  }

  private resolveStepParams(
    params: Record<string, any>,
    completedPayloads: Map<string, any>
  ): Record<string, any> {
    if (completedPayloads.size === 0) return params;
    try {
      const resolved = StepDataResolver.resolveReferences(params, completedPayloads as any);
      if (resolved && typeof resolved === "object") {
        return resolved;
      }
    } catch {
      // Leave parameters intact if no dynamic references match
    }
    return params;
  }

  private getStepDependencies(step: PlanStepDefinition): string[] {
    const s: any = step;
    if (Array.isArray(s.dependsOn)) return s.dependsOn;
    if (Array.isArray(s.dependencies)) return s.dependencies;
    return [];
  }

  private getAdapterRegistry(): ActionAdapterRegistry {
    if (typeof (this.kernel as any).getRegistry === "function") {
      return (this.kernel as any).getRegistry();
    }
    return ActionAdapterRegistry.getInstance();
  }

  private collectOrderedOutcomes(
    steps: PlanStepDefinition[],
    map: Map<string, CoordinatedStepOutcome>
  ): CoordinatedStepOutcome[] {
    return steps
      .map((s) => map.get(s.stepId))
      .filter((x): x is CoordinatedStepOutcome => Boolean(x));
  }
}
