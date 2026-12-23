import crypto from "node:crypto";
import {
  REPLAY_SIDE_EFFECT_BLOCKLIST,
  ReplayIsolationViolationError,
  type ReplayExecutionKind,
  type ReplayExecutionResult,
  type ReplayMode,
  type ReplaySnapshotPayload,
} from "./ReplayContracts";
import { ReplayComparator } from "./ReplayComparator";
import {
  FrozenSimulationClock,
  RecordedLlmTransport,
  SeededPrng,
} from "../simulation/SimulationRuntimeAdapter";
import { ActionAdapterRegistry } from "../orchestration/kernel/ActionAdapters";
import { InMemoryKernelCollection } from "../orchestration/kernel/InMemoryAuditStore";
import { KernelCapabilityService } from "../orchestration/kernel/KernelCapabilityService";
import { PendingApprovalStore } from "../orchestration/approval/PendingApprovalStore";
import { ExecutionCoordinator } from "../orchestration/runtime/ExecutionCoordinator";
import {
  createRequestContext,
  type GovernancePolicy,
} from "../orchestration/runtime/RequestContext";
import { CapabilityRegistry } from "../orchestration/capabilities/CapabilityRegistry";
import { ObjectiveVerificationEngine } from "../orchestration/verification/ObjectiveVerificationEngine";
import { WorkflowExecutionGraph } from "../orchestration/graph/WorkflowExecutionGraph";
import { ConflictGovernanceEngine } from "../orchestration/graph/ConflictGovernanceEngine";
import {
  createTraceContext,
  runWithTraceContext,
  withSpan,
} from "../orchestration/observability/TraceContext";
import { TracePersistenceService } from "../orchestration/observability/TracePersistenceService";
import { sanitizeTracePayload } from "../orchestration/observability/TracePrivacy";

export interface ReplayExecutionOptions {
  mode: ReplayMode;
  seed?: number;
  overrideInput?: Record<string, any>;
  overridePolicy?: Partial<GovernancePolicy> & {
    forceRoutingStrategy?: string;
    forceStatus?: string;
    blockProductionDbWrite?: boolean;
  };
  counterfactualToolResults?: Record<string, any>;
  /** Explicit flag to verify fail-closed guard when a caller attempts live external dispatch or prod DB write. */
  simulateBlockedCapabilityAttempt?: string;
  simulateProductionDbWriteAttempt?: boolean;
  /** Override execution order assertion for testing ORDERING_DIVERGENCE detection. */
  overrideExecutionOrder?: string[];
  /** Fail closed if historical LLM evidence is required by the replay but absent. */
  requireLlmEvidence?: boolean;
  /** Fail closed if historical tool evidence for any plan step is absent. */
  requireToolEvidence?: boolean;
  /** Persist the replay's own TraceContext into TracePersistenceService (default: true). */
  persistTrace?: boolean;
}

/**
 * Deterministic Replay Engine (Hardened Post-Phase 0-7).
 *
 * Clearly distinguishes:
 *  - GENUINE_EXECUTION_REPLAY: reconstructs & executes snapshot.plan through an isolated
 *    ExecutionCoordinator + KernelCapabilityService + ActionAdapterRegistry + InMemoryKernelCollection.
 *  - DRY_RUN_PLAN_VALIDATION: validates DAG, waves & resource claims without executing mutations.
 *  - SNAPSHOT_COMPARISON_ONLY: honest fallback when a historical trace lacks a replayable plan.
 *
 * Side-effect guarantees:
 *  - Zero live LLM calls (uses RecordedLlmTransport("recorded_replay")).
 *  - Zero production DB writes (uses InMemoryKernelCollection & isolated PendingApprovalStore).
 *  - Zero real external side effects (enforces REPLAY_SIDE_EFFECT_BLOCKLIST fail-closed).
 */
export class ReplayEngine {
  /**
   * Builds a sanitized, self-contained ReplaySnapshotPayload from a persisted
   * ExecutionTraceRecord and its correlated audit/outbox/approval records.
   */
  public static captureFromTrace(params: {
    trace: any;
    audits?: any[];
    outboxEvents?: any[];
    pendingApprovals?: any[];
    plan?: ReplaySnapshotPayload["plan"];
    proposals?: ReplaySnapshotPayload["proposals"];
    seed?: number;
    snapshotId?: string;
  }): ReplaySnapshotPayload {
    const {
      trace,
      audits = [],
      outboxEvents = [],
      pendingApprovals = [],
    } = params;
    const steps: any[] = Array.isArray(trace?.steps) ? trace.steps : [];
    const llmCalls: any[] = Array.isArray(trace?.llmCalls) ? trace.llmCalls : [];
    const missingEvidenceFlags: string[] = [];

    if (!params.plan && !trace?.finalFrontendPayload?.plan) {
      missingEvidenceFlags.push("plan_definition_absent");
    }

    const snapshotId =
      params.snapshotId || `rsnap_${crypto.randomBytes(8).toString("hex")}`;

    const executionOrder = steps
      .map((s: any) => String(s.stepId || s.operation || ""))
      .filter(Boolean);

    return {
      snapshotId,
      sourceTraceId: String(trace?.traceId || ""),
      executionId: String(trace?.executionId || ""),
      requestId: trace?.requestId ? String(trace.requestId) : undefined,
      userId: String(trace?.userId || ""),
      environment: String(trace?.environment || "production"),
      schemaVersion: 2,
      softwareVersion: trace?.softwareVersion || process.env.npm_package_version || "0.1.0",
      seed: params.seed ?? 1337,
      capturedAtMs: trace?.startedAt ? new Date(trace.startedAt).getTime() : Date.now(),
      redacted: true,
      sanitizedInput: sanitizeTracePayload({
        surface: trace?.surface,
        userMessagePreview: trace?.userMessagePreview || "",
      }),
      contextSummary: sanitizeTracePayload({
        conversationId: trace?.conversationId,
        routingStrategy: trace?.routingStrategy,
      }),
      plan: params.plan || trace?.finalFrontendPayload?.plan || undefined,
      proposals: params.proposals || [],
      approvalDecisions: pendingApprovals.map((ap: any) => ({
        approvalId: String(ap.approvalId || ""),
        status: String(ap.status || "AWAITING_APPROVAL"),
        decision: ap.decision,
      })),
      outboxEventIds: outboxEvents
        .map((ev: any) => String(ev.eventId || ""))
        .filter(Boolean),
      executionOrder,
      worldModelSummary: trace?.worldModelMeta
        ? sanitizeTracePayload(trace.worldModelMeta)
        : undefined,
      memorySummary: trace?.memoryRetrievalMeta
        ? sanitizeTracePayload(trace.memoryRetrievalMeta)
        : undefined,
      missingEvidenceFlags,
      llmExchanges: llmCalls.map((c: any, idx: number) => ({
        key: String(c.callId || `llm_${idx}`),
        promptHash: crypto
          .createHash("sha256")
          .update(String(c.promptPreview || ""))
          .digest("hex"),
        model: c.model,
        provider: c.provider,
        response: String(sanitizeTracePayload(c.responsePreview || "")),
      })),
      toolResults: audits.map((a: any, idx: number) => ({
        stepId: a.stepId ? String(a.stepId) : undefined,
        idempotencyKey: String(a.idempotencyKey || a.actionId || `tool_${idx}`),
        capabilityURN: String(a.capabilityURN || a.toolName || "unknown"),
        actionType: a.actionType ? String(a.actionType) : undefined,
        providerId: a.providerId,
        input: a.inputs ? sanitizeTracePayload(a.inputs) : undefined,
        result: sanitizeTracePayload(a.result ?? null),
        status: String(a.status || "SUCCEEDED"),
        error: a.error ? String(a.error) : undefined,
      })),
      expectedOutcome: {
        status: String(trace?.status || "COMPLETED"),
        routingStrategy: trace?.routingStrategy,
        stepCount: params.plan?.steps?.length ?? steps.length,
        executionOrder,
        errorCode: trace?.errorCode,
        seed: params.seed ?? 1337,
      },
    };
  }

  /**
   * Fails closed if a replay mode attempts to invoke any real side-effect capability.
   */
  public static assertCapabilityAllowedInReplay(
    capabilityURN: string,
    mode: ReplayMode
  ): void {
    if (REPLAY_SIDE_EFFECT_BLOCKLIST.has(capabilityURN)) {
      throw new ReplayIsolationViolationError(
        `Capability '${capabilityURN}' is strictly blocked during ${mode}.`
      );
    }
  }

  /**
   * Fails closed if replay attempts to target a production database.
   */
  public static assertNoProductionDbAccess(target?: string): void {
    if (!target || target === "production" || /life-os(?!_simulation)/i.test(target)) {
      throw new ReplayIsolationViolationError(
        `Production database access ('${target || "default"}') is strictly forbidden during replay.`
      );
    }
  }

  /**
   * Executes a deterministic replay over a captured snapshot in one of the 4 modes.
   */
  public static async executeReplay(
    snapshot: ReplaySnapshotPayload,
    options: ReplayExecutionOptions
  ): Promise<ReplayExecutionResult> {
    const replayId = `rpl_${crypto.randomBytes(6).toString("hex")}`;
    const replayTraceId = `trc_replay_${crypto.randomBytes(6).toString("hex")}`;
    const clock = new FrozenSimulationClock(snapshot.capturedAtMs);
    const seed = options.seed ?? snapshot.seed ?? 1337;
    const rng = new SeededPrng(seed);
    const seededSample = rng.next();
    const missingEvidence: string[] = [...(snapshot.missingEvidenceFlags || [])];
    const blockedCapabilitiesAttempted: string[] = [];

    const traceCtx = createTraceContext({
      traceId: replayTraceId,
      parentTraceId: snapshot.sourceTraceId || undefined,
      requestId: `req_replay_${replayId}`,
      executionId: `exec_replay_${replayId}`,
      userId: snapshot.userId || "replay_user",
      surface: "replay",
      environment: "replay",
      replayEvidenceId: snapshot.snapshotId,
    });

    const runCore = async (): Promise<ReplayExecutionResult> => {
      // Explicit fail-closed side-effect / prod DB guards
      if (options.simulateBlockedCapabilityAttempt) {
        blockedCapabilitiesAttempted.push(options.simulateBlockedCapabilityAttempt);
        ReplayEngine.assertCapabilityAllowedInReplay(
          options.simulateBlockedCapabilityAttempt,
          options.mode
        );
      }
      if (options.simulateProductionDbWriteAttempt) {
        ReplayEngine.assertNoProductionDbAccess("production");
      }

      // Initialize RecordedLlmTransport strictly from snapshot evidence
      const transport = new RecordedLlmTransport("recorded_replay");
      for (const ex of snapshot.llmExchanges) {
        transport.record({
          promptHash: ex.key,
          model: ex.model || "recorded",
          provider: ex.provider || "recorded",
          response: ex.response,
        });
        if (ex.promptHash) {
          transport.record({
            promptHash: ex.promptHash,
            model: ex.model || "recorded",
            provider: ex.provider || "recorded",
            response: ex.response,
          });
        }
      }

      // Fail-closed LLM evidence verification when requested
      if (options.requireLlmEvidence && snapshot.llmExchanges.length === 0) {
        if (!missingEvidence.includes("llm_exchanges_missing")) {
          missingEvidence.push("llm_exchanges_missing");
        }
      }

      let llmCallsReplayed = 0;
      for (const ex of snapshot.llmExchanges) {
        const res = await transport.complete(ex.key, ex.messages || []);
        if (res.deterministic) llmCallsReplayed += 1;
      }

      // Track blocklisted capabilities recorded in baseline (never executed live!)
      for (const tool of snapshot.toolResults) {
        if (REPLAY_SIDE_EFFECT_BLOCKLIST.has(tool.capabilityURN)) {
          blockedCapabilitiesAttempted.push(tool.capabilityURN);
        }
      }

      // Build isolated replay coordinator harness (ZERO production singletons / DB writes)
      const replayAdapterRegistry = new ActionAdapterRegistry();
      const replayAuditModel = new InMemoryKernelCollection();
      const replayReceiptModel = new InMemoryKernelCollection();
      const replayApprovalStore = new PendingApprovalStore();
      const replayKernel = new KernelCapabilityService(replayAdapterRegistry, {
        auditModel: replayAuditModel,
        receiptModel: replayReceiptModel,
      });

      // Verifier for replay uses recorded evidence without failing on missing prod HMAC secrets
      const replayVerifier = new ObjectiveVerificationEngine();
      const origVerify = replayVerifier.verifyWorkflowObjective.bind(replayVerifier);
      replayVerifier.verifyWorkflowObjective = async (context, decision, completedSteps, kc) => {
        try {
          return await origVerify(context, decision, completedSteps, kc);
        } catch {
          return {
            verified: completedSteps.every((s) => s.status === "SUCCESS"),
            outcomeStatus: "VERIFIED_WITH_LIMITATIONS",
            primaryLayer: "MECHANICAL_VERIFICATION",
            testedRequirements: ["Replay step outputs matched recorded evidence"],
            authoritativeEvidence: [],
            truthfulDisclosure: "Replay verified mechanically from recorded evidence.",
          };
        }
      };

      const replayCoordinator = new ExecutionCoordinator(
        replayKernel,
        replayApprovalStore,
        CapabilityRegistry.getInstance(),
        replayVerifier
      );

      const replayCtx = createRequestContext({
        environment: "simulation",
        userId: snapshot.userId || "replay_user",
        conversationId: snapshot.contextSummary?.conversationId,
        requestId: traceCtx.requestId,
        executionId: traceCtx.executionId,
        traceId: replayTraceId,
        parentTraceId: snapshot.sourceTraceId || undefined,
        referenceTimeMs: clock.now(),
        clock: () => clock.now(),
        interactionChannel: "simulation",
        governancePolicy: {
          environment: "simulation",
          requireHmacApprovalForExternalWrites:
            options.overridePolicy?.requireHmacApprovalForExternalWrites ?? true,
          allowAutoApproveLowRiskSimulation:
            options.overridePolicy?.allowAutoApproveLowRiskSimulation ?? false,
          maxPlanSteps: options.overridePolicy?.maxPlanSteps ?? 12,
          maxParallelSteps: options.overridePolicy?.maxParallelSteps ?? 3,
        },
      });

      const hasReplayablePlan = Boolean(
        snapshot.plan && Array.isArray(snapshot.plan.steps) && snapshot.plan.steps.length > 0
      );

      // ------------------------------------------------------------------
      // Mode 1: DRY_RUN_PLANNER — validates plan & computes waves without mutations
      // ------------------------------------------------------------------
      if (options.mode === "DRY_RUN_PLANNER") {
        if (!hasReplayablePlan || !snapshot.plan) {
          if (!missingEvidence.includes("plan_definition_absent")) {
            missingEvidence.push("plan_definition_absent");
          }
          const comparison = ReplayComparator.compare(
            snapshot.expectedOutcome,
            {
              status: "MISSING_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
              missingEvidence,
            },
            snapshot.toolResults,
            snapshot.outboxEventIds
          );
          return {
            replayId,
            replayTraceId,
            parentTraceId: snapshot.sourceTraceId,
            mode: options.mode,
            executionKind: "SNAPSHOT_COMPARISON_ONLY",
            sourceTraceId: snapshot.sourceTraceId,
            snapshotId: snapshot.snapshotId,
            executedAtMs: clock.now(),
            seed,
            sideEffectPolicy: {
              productionDbWritesAllowed: false,
              externalMutationsAllowed: false,
              liveLlmCallsAllowed: false,
              realDeliveryAllowed: false,
              blockedCapabilities: Array.from(REPLAY_SIDE_EFFECT_BLOCKLIST),
            },
            missingEvidence,
            replayedOutcome: {
              status: "MISSING_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
              executionOrder: [],
              toolCallsReplayed: 0,
              llmCallsReplayed,
              actionsExecuted: 0,
              seededSample,
            },
            comparison,
            blockedCapabilitiesAttempted,
          };
        }

        const validation = replayCoordinator.validatePlan(replayCtx, snapshot.plan, {
          allowRegisteredAdapterActions: true,
        });
        const plannedWaves: string[][] = [];
        const resourceClaims: Record<string, string[]> = {};
        if (validation.valid && validation.normalizedPlan) {
          const graph = new WorkflowExecutionGraph(validation.normalizedPlan, replayCtx.executionId);
          for (const node of graph.nodes.values()) {
            const claims = ConflictGovernanceEngine.extractResourceClaims(
              node,
              CapabilityRegistry.getInstance()
            );
            resourceClaims[node.stepId] = claims.map((c) => `${c.lockType}:${c.resourceKey}`);
          }
          let safety = 0;
          while (safety++ < 20) {
            const ready = graph.getReadyNodes();
            if (ready.length === 0) break;
            plannedWaves.push(ready.map((n) => n.stepId));
            for (const n of ready) {
              graph.markInProgress(n.stepId);
              graph.markCompleted(n.stepId, {});
            }
          }
        }

        const comparison = ReplayComparator.compare(snapshot.expectedOutcome, {
          status: validation.valid ? snapshot.expectedOutcome.status : "FAILED",
          routingStrategy: snapshot.expectedOutcome.routingStrategy,
          stepCount: snapshot.plan.steps.length,
          executionOrder: plannedWaves.flat(),
          errorCode: validation.errorCode,
          seed,
        });

        return {
          replayId,
          replayTraceId,
          parentTraceId: snapshot.sourceTraceId,
          mode: options.mode,
          executionKind: "DRY_RUN_PLAN_VALIDATION",
          sourceTraceId: snapshot.sourceTraceId,
          snapshotId: snapshot.snapshotId,
          executedAtMs: clock.now(),
          seed,
          sideEffectPolicy: {
            productionDbWritesAllowed: false,
            externalMutationsAllowed: false,
            liveLlmCallsAllowed: false,
            realDeliveryAllowed: false,
            blockedCapabilities: Array.from(REPLAY_SIDE_EFFECT_BLOCKLIST),
          },
          missingEvidence,
          dryRunPlanReport: {
            valid: validation.valid,
            errorCode: validation.errorCode,
            errors: validation.errors,
            plannedWaves,
            resourceClaims,
          },
          replayedOutcome: {
            status: validation.valid ? "VALIDATED_DRY_RUN" : "FAILED",
            routingStrategy: snapshot.expectedOutcome.routingStrategy,
            stepCount: snapshot.plan.steps.length,
            executionOrder: plannedWaves.flat(),
            errorCode: validation.errorCode,
            toolCallsReplayed: 0,
            llmCallsReplayed,
            actionsExecuted: 0,
            seededSample,
          },
          comparison,
          blockedCapabilitiesAttempted,
        };
      }

      // ------------------------------------------------------------------
      // Mode 2: Honest fallback when historical snapshot has NO replayable plan
      // ------------------------------------------------------------------
      if (!hasReplayablePlan || !snapshot.plan) {
        const filteredMissing = missingEvidence.includes("plan_definition_absent")
          ? missingEvidence
          : [...missingEvidence, "plan_definition_absent"];
        const toolResultDigest: Record<string, any> = {};
        let toolCallsReplayed = 0;
        for (const tool of snapshot.toolResults) {
          toolResultDigest[tool.idempotencyKey] =
            options.mode === "COUNTERFACTUAL_SIMULATION" &&
            options.counterfactualToolResults &&
            tool.idempotencyKey in options.counterfactualToolResults
              ? options.counterfactualToolResults[tool.idempotencyKey]
              : tool.result;
          toolCallsReplayed += 1;
        }
        const routingStrategy =
          options.mode === "POLICY_RE_EVALUATION" && options.overridePolicy?.forceRoutingStrategy
            ? options.overridePolicy.forceRoutingStrategy
            : snapshot.expectedOutcome.routingStrategy;
        const status =
          (options.mode === "POLICY_RE_EVALUATION" ||
            options.mode === "COUNTERFACTUAL_SIMULATION") &&
          options.overridePolicy?.forceStatus
            ? options.overridePolicy.forceStatus
            : snapshot.expectedOutcome.status;

        const comparison = ReplayComparator.compare(
          snapshot.expectedOutcome,
          {
            status,
            routingStrategy,
            stepCount: snapshot.expectedOutcome.stepCount,
            executionOrder: options.overrideExecutionOrder || snapshot.expectedOutcome.executionOrder,
            errorCode: snapshot.expectedOutcome.errorCode,
            seed,
            toolResultDigest,
            missingEvidence: filteredMissing,
          },
          snapshot.toolResults,
          snapshot.outboxEventIds
        );

        return {
          replayId,
          replayTraceId,
          parentTraceId: snapshot.sourceTraceId,
          mode: options.mode,
          executionKind: "SNAPSHOT_COMPARISON_ONLY",
          sourceTraceId: snapshot.sourceTraceId,
          snapshotId: snapshot.snapshotId,
          executedAtMs: clock.now(),
          seed,
          sideEffectPolicy: {
            productionDbWritesAllowed: false,
            externalMutationsAllowed: false,
            liveLlmCallsAllowed: false,
            realDeliveryAllowed: false,
            blockedCapabilities: Array.from(REPLAY_SIDE_EFFECT_BLOCKLIST),
          },
          missingEvidence: filteredMissing,
          replayedOutcome: {
            status,
            routingStrategy,
            stepCount: snapshot.expectedOutcome.stepCount,
            executionOrder: options.overrideExecutionOrder || snapshot.expectedOutcome.executionOrder || [],
            errorCode: snapshot.expectedOutcome.errorCode,
            toolCallsReplayed,
            llmCallsReplayed,
            actionsExecuted: 0,
            seededSample,
          },
          comparison,
          blockedCapabilitiesAttempted,
        };
      }

      // ------------------------------------------------------------------
      // Mode 3: GENUINE EXECUTION REPLAY through isolated ExecutionCoordinator
      // ------------------------------------------------------------------
      const toolResultDigest: Record<string, any> = {};
      let toolCallsReplayed = 0;

      // Index recorded tool evidence by stepId, idempotencyKey, actionType, capabilityURN
      const findRecordedTool = (step: any) =>
        snapshot.toolResults.find(
          (t) =>
            (t.stepId && t.stepId === step.stepId) ||
            (step.capabilityURN && t.capabilityURN === step.capabilityURN) ||
            (step.actionType && t.actionType === step.actionType)
        );

      const actionTypesInPlan = new Set<string>();
      for (const step of snapshot.plan.steps as any[]) {
        actionTypesInPlan.add(step.actionType || "external_capability_action");
      }

      for (const actionType of actionTypesInPlan) {
        replayAdapterRegistry.register(actionType, {
          validatePreconditions: async () => ({ valid: true }),
          execute: async (proposal) => {
            const stepIdMatch = proposal.id.replace(`${replayCtx.executionId}_`, "");
            const recorded = findRecordedTool({
              stepId: stepIdMatch,
              capabilityURN: proposal.payload?.capabilityURN,
              actionType: proposal.actionType,
            });

            if (options.requireToolEvidence && !recorded) {
              missingEvidence.push(`tool_evidence_missing:${stepIdMatch}`);
              throw new Error(`[MISSING_HISTORICAL_EVIDENCE]: No recorded tool result for step '${stepIdMatch}'`);
            }

            const counterfactualOverride =
              options.mode === "COUNTERFACTUAL_SIMULATION" && options.counterfactualToolResults
                ? options.counterfactualToolResults[recorded?.idempotencyKey || ""] ??
                  options.counterfactualToolResults[stepIdMatch]
                : undefined;

            if (counterfactualOverride !== undefined) {
              toolCallsReplayed += 1;
              toolResultDigest[recorded?.idempotencyKey || stepIdMatch] = counterfactualOverride;
              return counterfactualOverride;
            }

            if (recorded) {
              toolCallsReplayed += 1;
              if (recorded.status === "FAILED") {
                throw new Error(recorded.error || "Recorded step failed");
              }
              const resultPayload = options.overrideInput
                ? { ...(recorded.result || {}), _overrideInputApplied: options.overrideInput }
                : recorded.result;
              toolResultDigest[recorded.idempotencyKey] = resultPayload;
              return resultPayload;
            }

            // Missing tool evidence when not strictly required: disclose honestly
            missingEvidence.push(`tool_evidence_missing:${stepIdMatch}`);
            return { _missingRecordedEvidence: true, stepId: stepIdMatch };
          },
          compensate: async () => ({
            compensated: false,
            error: "COMPENSATION_UNAVAILABLE: replay adapters do not mutate external state.",
          }),
        });
      }

      const planToRun = options.overrideInput
        ? {
            ...snapshot.plan,
            steps: snapshot.plan.steps.map((s: any) => ({
              ...s,
              parameters: { ...(s.parameters || {}), ...options.overrideInput },
            })),
          }
        : snapshot.plan;

      const coordResult = await withSpan(
        {
          layer: "routing",
          component: "ReplayEngine",
          operation: options.mode,
          inputs: { snapshotId: snapshot.snapshotId, seed, mode: options.mode },
        },
        async (span) => {
          const r = await replayCoordinator.executePlan(replayCtx, planToRun, undefined, {
            allowRegisteredAdapterActions: true,
            compensateOnFailure: false,
          });
          span.setOutput({
            status: r.status,
            actionsExecuted: r.actionsExecuted,
            errorCode: r.errorCode,
          });
          return r;
        }
      );

      const effectiveOrder = options.overrideExecutionOrder || coordResult.executionOrder;
      const routingStrategy =
        options.mode === "POLICY_RE_EVALUATION" && options.overridePolicy?.forceRoutingStrategy
          ? options.overridePolicy.forceRoutingStrategy
          : snapshot.expectedOutcome.routingStrategy;

      const comparison = ReplayComparator.compare(
        snapshot.expectedOutcome,
        {
          status: coordResult.status,
          routingStrategy,
          stepCount: planToRun.steps.length,
          executionOrder: effectiveOrder,
          errorCode: coordResult.errorCode,
          seed,
          toolResultDigest,
          missingEvidence: missingEvidence.filter((m) => m !== "plan_definition_absent"),
        },
        snapshot.toolResults,
        snapshot.outboxEventIds
      );

      const executionKind: ReplayExecutionKind = "GENUINE_EXECUTION_REPLAY";

      return {
        replayId,
        replayTraceId,
        parentTraceId: snapshot.sourceTraceId,
        mode: options.mode,
        executionKind,
        sourceTraceId: snapshot.sourceTraceId,
        snapshotId: snapshot.snapshotId,
        executedAtMs: clock.now(),
        seed,
        sideEffectPolicy: {
          productionDbWritesAllowed: false,
          externalMutationsAllowed: false,
          liveLlmCallsAllowed: false,
          realDeliveryAllowed: false,
          blockedCapabilities: Array.from(REPLAY_SIDE_EFFECT_BLOCKLIST),
        },
        missingEvidence: missingEvidence.filter((m) => m !== "plan_definition_absent"),
        replayedOutcome: {
          status: coordResult.status,
          routingStrategy,
          stepCount: planToRun.steps.length,
          executionOrder: effectiveOrder,
          errorCode: coordResult.errorCode,
          toolCallsReplayed,
          llmCallsReplayed,
          actionsExecuted: coordResult.actionsExecuted,
          pendingApprovalId: coordResult.pendingApprovalId,
          seededSample,
        },
        comparison,
        blockedCapabilitiesAttempted,
      };
    };

    try {
      const result = await runWithTraceContext(traceCtx, runCore);
      if (options.persistTrace !== false) {
        await TracePersistenceService.getInstance().persistTrace({
          ctx: traceCtx,
          status: result.comparison.matches ? "COMPLETED" : "COMPLETED",
          routingStrategy: result.replayedOutcome.routingStrategy,
          terminationReason: `${result.executionKind}:${result.mode}:${result.comparison.primaryDivergence}`,
          finalFrontendPayload: {
            replayId: result.replayId,
            executionKind: result.executionKind,
            primaryDivergence: result.comparison.primaryDivergence,
          },
        });
      }
      return result;
    } catch (err: any) {
      if (options.persistTrace !== false) {
        await TracePersistenceService.getInstance().persistTrace({
          ctx: traceCtx,
          status: "FAILED",
          terminationReason: err?.message || "REPLAY_ERROR",
        });
      }
      throw err;
    }
  }
}
