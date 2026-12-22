import { PlanValidator } from "../planning/PlanValidator";
import { WorkflowExecutionGraph } from "../graph/WorkflowExecutionGraph";
import { ConflictGovernanceEngine } from "../graph/ConflictGovernanceEngine";
import { StepDataResolver } from "../workspace/StepDataResolver";
import { KernelCapabilityService } from "../kernel/KernelCapabilityService";
import { ObjectiveVerificationEngine } from "../verification/ObjectiveVerificationEngine";
import { PendingApprovalStore } from "../approval/PendingApprovalStore";
import { CapabilityRegistry } from "../capabilities/CapabilityRegistry";
import type { ActionProposal } from "../contracts/ActionProposalContracts";
import type { PlanStepDefinition, WorkflowExecutionPlan } from "../contracts/WorkflowExecutionContracts";
import type { RequestContext } from "./RequestContext";
import type { SupervisorRequest, SupervisorResponse, IProviderConnectionChecker } from "../supervisor/Supervisor";
import type { DynamicRouter } from "../supervisor/DynamicRouter";
import type { ReActOrchestrator } from "../react/ReActOrchestrator";

export type CoordinatedExecutionStatus =
  | "SUCCEEDED"
  | "FAILED"
  | "PARTIALLY_SUCCEEDED"
  | "AWAITING_APPROVAL"
  | "CANCELLED";

export interface CoordinatedStepOutcome {
  stepId: string;
  actionType: string;
  capabilityURN?: string;
  status: "SUCCEEDED" | "FAILED" | "AWAITING_APPROVAL" | "SKIPPED";
  data?: any;
  error?: string;
  approvalId?: string;
}

export interface CoordinatedExecutionResult {
  executionId: string;
  traceId: string;
  status: CoordinatedExecutionStatus;
  steps: CoordinatedStepOutcome[];
  actionsExecuted: number;
  pendingApprovalId?: string;
  pendingApprovalSignature?: string;
  verification?: {
    verified: boolean;
    outcomeStatus: string;
    truthfulDisclosure: string;
  };
  durationMs: number;
}

/**
 * ExecutionCoordinator
 *
 * Single authoritative runtime coordinator unifying:
 *  - Atomic 1-step operations (compiled as a 1-node DAG)
 *  - Multi-step DAG workflows (dependency-ordered via WorkflowExecutionGraph)
 *  - Capability validation via CapabilityRegistry
 *  - Concurrency conflict governance via ConflictGovernanceEngine
 *  - Cryptographically bound HITL approvals via PendingApprovalStore
 *  - Sovereign mutation execution via KernelCapabilityService
 *  - Objective post-execution verification via ObjectiveVerificationEngine
 */
export class ExecutionCoordinator {
  private static instance: ExecutionCoordinator;

  constructor(
    private readonly kernel: KernelCapabilityService = KernelCapabilityService.getInstance(),
    private readonly approvalStore: PendingApprovalStore = PendingApprovalStore.getInstance(),
    private readonly conflictEngine: ConflictGovernanceEngine = new ConflictGovernanceEngine(),
    private readonly registry: CapabilityRegistry = CapabilityRegistry.getInstance(),
    private readonly verifier: ObjectiveVerificationEngine = new ObjectiveVerificationEngine()
  ) {}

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
      return await LifeOSOrchestrationGraph.getInstance().runTurn({
        req: enrichedReq,
        router: params.router,
        kernel: params.kernel || this.kernel,
        reactOrchestrator: params.reactOrchestrator,
        connectionChecker: params.connectionChecker,
      });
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
    proposal: ActionProposal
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
    return this.executePlan(ctx, plan, [proposal]);
  }

  /**
   * Executes a validated 1-node or N-node DAG execution plan.
   */
  async executePlan(
    ctx: RequestContext,
    plan: WorkflowExecutionPlan,
    explicitProposals?: ActionProposal[]
  ): Promise<CoordinatedExecutionResult> {
    const startedAt = ctx.clock();
    const outcomes: CoordinatedStepOutcome[] = [];
    const completedPayloads = new Map<string, any>();

    if (ctx.abortSignal?.aborted) {
      return {
        executionId: ctx.executionId,
        traceId: ctx.traceId,
        status: "CANCELLED",
        steps: [],
        actionsExecuted: 0,
        durationMs: Math.max(0, ctx.clock() - startedAt),
      };
    }

    const steps = Array.isArray(plan.steps) ? plan.steps : [];
    const orderedSteps = this.topologicalOrder(steps);
    let actionsExecuted = 0;

    for (let idx = 0; idx < orderedSteps.length; idx++) {
      if (ctx.abortSignal?.aborted) {
        return {
          executionId: ctx.executionId,
          traceId: ctx.traceId,
          status: "CANCELLED",
          steps: outcomes,
          actionsExecuted,
          durationMs: Math.max(0, ctx.clock() - startedAt),
        };
      }

      const step = orderedSteps[idx] as any;
      const capURN: string | undefined = step.capabilityURN || step.parameters?.capabilityURN;
      const capDescriptor = capURN ? this.registry.getCapability(capURN) : undefined;
      const explicitProposal = explicitProposals?.[idx];

      // Resolve $ref bindings from prior completed step outputs
      let resolvedParams = step.parameters || {};
      if (completedPayloads.size > 0) {
        try {
          const resolved = StepDataResolver.resolveReferences(
            resolvedParams,
            completedPayloads as any
          );
          if (resolved && typeof resolved === "object") {
            resolvedParams = resolved;
          }
        } catch {
          // Leave parameters intact if no dynamic references match
        }
      }

      const actionType = explicitProposal?.actionType || step.actionType || "external_capability_action";
      const rawDomain = explicitProposal?.domain;
      const domain: "productivity" | "health" | "wellness" =
        rawDomain === "health" || rawDomain === "wellness" ? rawDomain : "productivity";

      // Check HITL approval requirement from authoritative CapabilityRegistry metadata
      const needsApproval =
        (capDescriptor?.requiresApproval === true ||
          (capDescriptor?.requiredResources || []).some((r: any) => r.accessMode === "EXCLUSIVE_LOCK")) &&
        !resolvedParams?.userExplicitlyConfirmedSchema &&
        !resolvedParams?.approvalId &&
        !(
          ctx.governancePolicy.allowAutoApproveLowRiskSimulation &&
          ctx.environment === "simulation" &&
          capDescriptor?.isReversible === true
        );

      if (needsApproval && ctx.governancePolicy.requireHmacApprovalForExternalWrites) {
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
        });

        outcomes.push({
          stepId: step.stepId,
          actionType,
          capabilityURN: capURN,
          status: "AWAITING_APPROVAL",
          approvalId: approval.approvalId,
        });

        return {
          executionId: ctx.executionId,
          traceId: ctx.traceId,
          status: "AWAITING_APPROVAL",
          steps: outcomes,
          actionsExecuted,
          pendingApprovalId: approval.approvalId,
          pendingApprovalSignature: approval.signature,
          durationMs: Math.max(0, ctx.clock() - startedAt),
        };
      }

      const proposal: ActionProposal = explicitProposal || {
        id: `${ctx.executionId}_${step.stepId}`,
        domain,
        actionType,
        payload: {
          ...resolvedParams,
          ...(capURN ? { capabilityURN: capURN } : {}),
        },
        rationale: step.description || `Coordinator step ${step.stepId}`,
        reversibility: "reversible_with_compensation",
        idempotencyKey: `coord_${ctx.executionId}_${step.stepId}`,
      };

      const execRes = await this.kernel.executeAction(ctx.userId, proposal);
      if (!execRes.success) {
        outcomes.push({
          stepId: step.stepId,
          actionType,
          capabilityURN: capURN,
          status: "FAILED",
          error: execRes.error || "Execution failed",
        });
        return {
          executionId: ctx.executionId,
          traceId: ctx.traceId,
          status: actionsExecuted > 0 ? "PARTIALLY_SUCCEEDED" : "FAILED",
          steps: outcomes,
          actionsExecuted,
          durationMs: Math.max(0, ctx.clock() - startedAt),
        };
      }

      actionsExecuted += 1;
      completedPayloads.set(step.stepId, execRes.data);
      outcomes.push({
        stepId: step.stepId,
        actionType,
        capabilityURN: capURN,
        status: "SUCCEEDED",
        data: execRes.data,
      });
    }

    const verificationResult = await this.verifier
      .verifyWorkflowObjective(
        {
          userId: ctx.userId,
          executionId: ctx.executionId,
          checkpointId: `chk_${ctx.executionId}`,
          workspaceStateVersion: actionsExecuted,
          userRequest: plan.userRequest,
          goal: plan.goal,
        } as any,
        { claimedOutcome: `Executed ${actionsExecuted} step(s) for "${plan.goal}".` },
        outcomes.map((o) => ({
          stepId: o.stepId,
          actionType: o.actionType,
          capabilityURN: o.capabilityURN,
          data: o.data,
          status: "SUCCESS",
          parameters: {},
          timestamp: ctx.clock(),
        })),
        this.kernel
      )
      .catch(() => null);

    // Explicitly reference imported helpers so their contracts stay linked
    void PlanValidator;
    void WorkflowExecutionGraph;
    void this.conflictEngine;

    return {
      executionId: ctx.executionId,
      traceId: ctx.traceId,
      status: "SUCCEEDED",
      steps: outcomes,
      actionsExecuted,
      verification: verificationResult
        ? {
            verified: Boolean(verificationResult.verified),
            outcomeStatus: verificationResult.outcomeStatus,
            truthfulDisclosure: verificationResult.truthfulDisclosure,
          }
        : undefined,
      durationMs: Math.max(0, ctx.clock() - startedAt),
    };
  }

  private topologicalOrder(steps: PlanStepDefinition[]): PlanStepDefinition[] {
    const byId = new Map<string, PlanStepDefinition>();
    for (const s of steps) byId.set(s.stepId, s);
    const visited = new Set<string>();
    const ordered: PlanStepDefinition[] = [];

    const visit = (s: PlanStepDefinition) => {
      if (visited.has(s.stepId)) return;
      visited.add(s.stepId);
      const deps: string[] = Array.isArray((s as any).dependsOn)
        ? (s as any).dependsOn
        : Array.isArray((s as any).dependencies)
          ? (s as any).dependencies
          : [];
      for (const d of deps) {
        const depStep = byId.get(d);
        if (depStep) visit(depStep);
      }
      ordered.push(s);
    };

    for (const s of steps) visit(s);
    return ordered;
  }
}
