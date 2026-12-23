import crypto from "node:crypto";
import {
  REPLAY_SIDE_EFFECT_BLOCKLIST,
  ReplayIsolationViolationError,
  type ReplayEvidenceCompleteness,
  type PolicyDecisionDiff,
  type ReplayExecutionKind,
  type ReplayExecutionResult,
  type ReplayMode,
  type ReplaySnapshotPayload,
} from "./ReplayContracts";
import { ReplayComparator } from "./ReplayComparator";
import { ReplayHarness } from "./ReplayHarness";
import { CapabilityRegistry } from "../orchestration/capabilities/CapabilityRegistry";
import { WorkflowExecutionGraph } from "../orchestration/graph/WorkflowExecutionGraph";
import { ConflictGovernanceEngine } from "../orchestration/graph/ConflictGovernanceEngine";
import type { GovernancePolicy } from "../orchestration/runtime/RequestContext";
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
  /** Optional prompt keys to invoke through RecordedLlmTransport (tests RECORDED_LLM_MISS). */
  expectedLlmPromptKeys?: string[];
  /** Fail closed / classify INSUFFICIENT_REPLAY_EVIDENCE if historical LLM evidence is absent. */
  requireLlmEvidence?: boolean;
  /** Fail closed if historical tool evidence for any plan step is absent. */
  requireToolEvidence?: boolean;
  /** Return INSUFFICIENT_REPLAY_EVIDENCE instead of SNAPSHOT_COMPARISON_ONLY when plan is absent. */
  strictEvidence?: boolean;
  /** Persist the replay's own TraceContext into TracePersistenceService (default: true). */
  persistTrace?: boolean;
}

/**
 * Deterministic Replay Engine.
 *
 * Uses ReplayHarness (completely isolated from production singletons & DBs)
 * and explicitly classifies every run into one of 7 execution kinds:
 *  - GENUINE_EXECUTION_REPLAY
 *  - POLICY_RE_EVALUATION
 *  - DRY_RUN_EXECUTION
 *  - COUNTERFACTUAL_SIMULATION
 *  - SNAPSHOT_COMPARISON_ONLY
 *  - INSUFFICIENT_REPLAY_EVIDENCE
 *  - REPLAY_FAILED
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
    policySnapshot?: ReplaySnapshotPayload["policySnapshot"];
    stateRevisions?: Record<string, number>;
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

    const effectivePlan = params.plan || trace?.finalFrontendPayload?.plan || undefined;
    if (!effectivePlan || !Array.isArray(effectivePlan.steps) || effectivePlan.steps.length === 0) {
      missingEvidenceFlags.push("plan_definition_absent");
    }
    if (llmCalls.length === 0) {
      missingEvidenceFlags.push("llm_exchanges_absent");
    }

    const evidenceCompleteness: ReplayEvidenceCompleteness = !effectivePlan
      ? "INSUFFICIENT"
      : missingEvidenceFlags.length > 0
        ? "PARTIAL"
        : "COMPLETE";

    const snapshotId =
      params.snapshotId || `rsnap_${crypto.randomBytes(8).toString("hex")}`;
    const capturedAtMs = trace?.startedAt
      ? new Date(trace.startedAt).getTime()
      : Date.now();

    const executionOrder = steps
      .map((s: any) => String(s.stepId || s.operation || ""))
      .filter(Boolean);

    const capabilityVersions: Record<string, string> = {};
    const registry = CapabilityRegistry.getInstance();
    for (const a of audits) {
      const urn = a.capabilityURN || a.toolName;
      if (urn) {
        const desc = registry.getCapability(String(urn));
        const descVersion = (desc as any)?.version || (desc as any)?.schemaVersion;
        if (descVersion) capabilityVersions[String(urn)] = String(descVersion);
      }
    }

    return {
      snapshotId,
      sourceTraceId: String(trace?.traceId || ""),
      executionId: String(trace?.executionId || ""),
      requestId: trace?.requestId ? String(trace.requestId) : undefined,
      userId: String(trace?.userId || ""),
      environment: String(trace?.environment || "production"),
      schemaVersion: 2,
      softwareVersion:
        trace?.softwareVersion || process.env.npm_package_version || "0.1.0",
      seed: params.seed ?? 1337,
      capturedAtMs,
      clockInfo: {
        capturedAtMs,
        timezone: trace?.timezone || "UTC",
      },
      capabilityVersions,
      evidenceCompleteness,
      redacted: true,
      sanitizedInput: sanitizeTracePayload({
        surface: trace?.surface,
        userMessagePreview: trace?.userMessagePreview || "",
      }),
      contextSummary: sanitizeTracePayload({
        conversationId: trace?.conversationId,
        routingStrategy: trace?.routingStrategy,
      }),
      plan: effectivePlan,
      proposals: params.proposals || [],
      policySnapshot: params.policySnapshot || {
        environment: "simulation",
        requireHmacApprovalForExternalWrites: true,
        allowAutoApproveLowRiskSimulation: false,
        maxPlanSteps: 12,
        maxParallelSteps: 3,
      },
      stateRevisions: params.stateRevisions,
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
        error: a.error ? String(sanitizeTracePayload(a.error)) : undefined,
      })),
      expectedOutcome: {
        status: String(trace?.status || "COMPLETED"),
        routingStrategy: trace?.routingStrategy,
        stepCount: effectivePlan?.steps?.length ?? steps.length,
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

  private static computeSideEffectPolicy() {
    return {
      productionDbWritesAllowed: false as const,
      externalMutationsAllowed: false as const,
      liveLlmCallsAllowed: false as const,
      realDeliveryAllowed: false as const,
      blockedCapabilities: Array.from(REPLAY_SIDE_EFFECT_BLOCKLIST),
    };
  }

  private static computeEvidenceCompleteness(
    hasPlan: boolean,
    missingEvidence: string[]
  ): ReplayEvidenceCompleteness {
    if (!hasPlan) return "INSUFFICIENT";
    if (missingEvidence.some((m) => m.includes("llm_exchanges_missing") || m.includes("tool_evidence_missing"))) {
      return "PARTIAL";
    }
    return "COMPLETE";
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
    const seed = options.seed ?? snapshot.seed ?? 1337;
    const missingEvidence: string[] = [...(snapshot.missingEvidenceFlags || [])];
    const blockedCapabilitiesAttempted: string[] = [];
    const isolationViolations: string[] = [];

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
        isolationViolations.push(`blocked_capability:${options.simulateBlockedCapabilityAttempt}`);
        ReplayEngine.assertCapabilityAllowedInReplay(
          options.simulateBlockedCapabilityAttempt,
          options.mode
        );
      }
      if (options.simulateProductionDbWriteAttempt) {
        isolationViolations.push("production_db_write_attempt");
        ReplayEngine.assertNoProductionDbAccess("production");
      }

      // Build isolated ReplayHarness (ZERO production singletons / DB writes)
      const harness = new ReplayHarness({
        snapshot,
        mode: options.mode,
        seed,
        traceId: replayTraceId,
        requestId: traceCtx.requestId,
        executionId: traceCtx.executionId,
        overridePolicy: options.overridePolicy,
        overrideInput: options.overrideInput,
        counterfactualToolResults: options.counterfactualToolResults,
        requireToolEvidence: options.requireToolEvidence,
      });
      harness.assertIsolatedFromProduction();

      const seededSample = harness.rng.next();

      // Track blocklisted capabilities recorded in baseline (never executed live!)
      for (const tool of snapshot.toolResults) {
        if (REPLAY_SIDE_EFFECT_BLOCKLIST.has(tool.capabilityURN)) {
          blockedCapabilitiesAttempted.push(tool.capabilityURN);
        }
      }

      // Consume recorded LLM exchanges through RecordedLlmTransport inside replay execution
      if (options.expectedLlmPromptKeys && options.expectedLlmPromptKeys.length > 0) {
        for (const promptKey of options.expectedLlmPromptKeys) {
          await harness.invokeRecordedLlm(promptKey, []);
        }
      } else {
        for (const ex of snapshot.llmExchanges) {
          await harness.invokeRecordedLlm(ex.key, ex.messages || []);
        }
      }

      if (options.requireLlmEvidence && snapshot.llmExchanges.length === 0) {
        if (!missingEvidence.includes("llm_exchanges_missing")) {
          missingEvidence.push("llm_exchanges_missing");
        }
      }

      const hasReplayablePlan = Boolean(
        snapshot.plan && Array.isArray(snapshot.plan.steps) && snapshot.plan.steps.length > 0
      );

      // ------------------------------------------------------------------
      // Mode 1: DRY_RUN_PLANNER — validates plan, DAG waves & conflicts (zero mutations)
      // ------------------------------------------------------------------
      if (options.mode === "DRY_RUN_PLANNER") {
        if (!hasReplayablePlan || !snapshot.plan) {
          const flags = missingEvidence.includes("plan_definition_absent")
            ? missingEvidence
            : [...missingEvidence, "plan_definition_absent"];
          const comparison = ReplayComparator.compare(
            snapshot.expectedOutcome,
            {
              status: "INSUFFICIENT_REPLAY_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
              missingEvidence: flags,
            },
            snapshot.toolResults,
            snapshot.outboxEventIds
          );
          return {
            replayId,
            replayTraceId,
            parentTraceId: snapshot.sourceTraceId,
            mode: options.mode,
            executionKind: "INSUFFICIENT_REPLAY_EVIDENCE",
            evidenceCompleteness: "INSUFFICIENT",
            isolationViolations,
            coordinatorInvoked: false,
            sourceTraceId: snapshot.sourceTraceId,
            snapshotId: snapshot.snapshotId,
            executedAtMs: harness.clock.now(),
            seed,
            sideEffectPolicy: ReplayEngine.computeSideEffectPolicy(),
            missingEvidence: flags,
            replayedOutcome: {
              status: "INSUFFICIENT_REPLAY_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
              executionOrder: [],
              toolCallsReplayed: 0,
              llmCallsReplayed: harness.llmCallsReplayed,
              actionsExecuted: 0,
              seededSample,
            },
            comparison,
            blockedCapabilitiesAttempted,
          };
        }

        const actionTypesInDryRun = new Set<string>();
        for (const step of snapshot.plan.steps as any[]) {
          actionTypesInDryRun.add(step.actionType || "external_capability_action");
        }
        harness.registerRecordedToolAdapters(actionTypesInDryRun);

        const validation = await withSpan(
          {
            layer: "routing",
            component: "ReplayEngine",
            operation: "DRY_RUN_PLANNER",
            inputs: { snapshotId: snapshot.snapshotId, seed },
          },
          () =>
            harness.coordinator.validatePlan(harness.requestContext, snapshot.plan!, {
              allowRegisteredAdapterActions: true,
            })
        );

        const plannedWaves: string[][] = [];
        const resourceClaims: Record<string, string[]> = {};
        if (validation.valid && validation.normalizedPlan) {
          const graph = new WorkflowExecutionGraph(
            validation.normalizedPlan,
            harness.requestContext.executionId
          );
          const maxPar = Math.max(1, harness.requestContext.governancePolicy.maxParallelSteps || 3);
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
            const { runnableBatch } = ConflictGovernanceEngine.selectConcurrentBatch(
              ready,
              harness.requestContext.userId,
              graph.activeReservations,
              CapabilityRegistry.getInstance(),
              maxPar
            );
            if (runnableBatch.length === 0) break;
            plannedWaves.push(runnableBatch.map((n) => n.stepId));
            for (const n of runnableBatch) {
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
          executionKind: "DRY_RUN_EXECUTION",
          evidenceCompleteness: ReplayEngine.computeEvidenceCompleteness(true, missingEvidence),
          isolationViolations,
          coordinatorInvoked: true,
          sourceTraceId: snapshot.sourceTraceId,
          snapshotId: snapshot.snapshotId,
          executedAtMs: harness.clock.now(),
          seed,
          sideEffectPolicy: ReplayEngine.computeSideEffectPolicy(),
          missingEvidence: missingEvidence.filter((m) => m !== "plan_definition_absent"),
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
            llmCallsReplayed: harness.llmCallsReplayed,
            actionsExecuted: 0,
            seededSample,
          },
          comparison,
          blockedCapabilitiesAttempted,
        };
      }

      // ------------------------------------------------------------------
      // Mode 2: Honest non-genuine fallback when snapshot lacks a replayable plan
      // ------------------------------------------------------------------
      if (!hasReplayablePlan || !snapshot.plan) {
        const filteredMissing = missingEvidence.includes("plan_definition_absent")
          ? missingEvidence
          : [...missingEvidence, "plan_definition_absent"];

        if (options.strictEvidence) {
          const comparison = ReplayComparator.compare(
            snapshot.expectedOutcome,
            {
              status: "INSUFFICIENT_REPLAY_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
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
            executionKind: "INSUFFICIENT_REPLAY_EVIDENCE",
            evidenceCompleteness: "INSUFFICIENT",
            isolationViolations,
            coordinatorInvoked: false,
            sourceTraceId: snapshot.sourceTraceId,
            snapshotId: snapshot.snapshotId,
            executedAtMs: harness.clock.now(),
            seed,
            sideEffectPolicy: ReplayEngine.computeSideEffectPolicy(),
            missingEvidence: filteredMissing,
            replayedOutcome: {
              status: "INSUFFICIENT_REPLAY_EVIDENCE",
              routingStrategy: snapshot.expectedOutcome.routingStrategy,
              stepCount: 0,
              executionOrder: [],
              toolCallsReplayed: 0,
              llmCallsReplayed: harness.llmCallsReplayed,
              actionsExecuted: 0,
              seededSample,
            },
            comparison,
            blockedCapabilitiesAttempted,
          };
        }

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
          evidenceCompleteness: "INSUFFICIENT",
          isolationViolations,
          coordinatorInvoked: false,
          sourceTraceId: snapshot.sourceTraceId,
          snapshotId: snapshot.snapshotId,
          executedAtMs: harness.clock.now(),
          seed,
          sideEffectPolicy: ReplayEngine.computeSideEffectPolicy(),
          missingEvidence: filteredMissing,
          replayedOutcome: {
            status,
            routingStrategy,
            stepCount: snapshot.expectedOutcome.stepCount,
            executionOrder:
              options.overrideExecutionOrder || snapshot.expectedOutcome.executionOrder || [],
            errorCode: snapshot.expectedOutcome.errorCode,
            toolCallsReplayed,
            llmCallsReplayed: harness.llmCallsReplayed,
            actionsExecuted: 0,
            seededSample,
          },
          comparison,
          blockedCapabilitiesAttempted,
        };
      }

      // ------------------------------------------------------------------
      // Mode 3: GENUINE EXECUTION via isolated ReplayHarness + ExecutionCoordinator
      // ------------------------------------------------------------------
      const actionTypesInPlan = new Set<string>();
      for (const step of snapshot.plan.steps as any[]) {
        actionTypesInPlan.add(step.actionType || "external_capability_action");
      }
      harness.registerRecordedToolAdapters(actionTypesInPlan);

      const planToRun =
        options.mode === "COUNTERFACTUAL_SIMULATION" && options.overrideInput
          ? {
            ...snapshot.plan,
            steps: snapshot.plan.steps.map((s: any) => ({
              ...s,
              parameters: { ...(s.parameters || {}), ...options.overrideInput },
            })),
          }
          : snapshot.plan;

      const policyDecisionDiffs: PolicyDecisionDiff[] = [];
      if (options.mode === "POLICY_RE_EVALUATION" && options.overridePolicy) {
        const basePolicy = snapshot.policySnapshot || {};
        for (const key of [
          "maxPlanSteps",
          "maxParallelSteps",
          "requireHmacApprovalForExternalWrites",
          "allowAutoApproveLowRiskSimulation",
          "forceRoutingStrategy",
        ] as const) {
          const overrideVal = (options.overridePolicy as any)[key];
          if (overrideVal !== undefined && overrideVal !== (basePolicy as any)[key]) {
            policyDecisionDiffs.push({
              field: key,
              baseline: (basePolicy as any)[key] ?? null,
              replayed: overrideVal,
            });
          }
        }
      }

      const coordResult = await withSpan(
        {
          layer: "routing",
          component: "ReplayEngine",
          operation: options.mode,
          inputs: { snapshotId: snapshot.snapshotId, seed, mode: options.mode },
        },
        async (span) => {
          const r = await harness.coordinator.executePlan(
            harness.requestContext,
            planToRun,
            undefined,
            {
              allowRegisteredAdapterActions: true,
              compensateOnFailure: false,
            }
          );
          span.setOutput({
            status: r.status,
            actionsExecuted: r.actionsExecuted,
            errorCode: r.errorCode,
          });
          return r;
        }
      );

      const combinedMissing = Array.from(
        new Set([...missingEvidence, ...harness.missingEvidence])
      ).filter((m) => m !== "plan_definition_absent");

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
          toolResultDigest: harness.toolResultDigest,
          missingEvidence: combinedMissing,
        },
        snapshot.toolResults,
        snapshot.outboxEventIds
      );

      const executionKind: ReplayExecutionKind =
        options.mode === "POLICY_RE_EVALUATION"
          ? "POLICY_RE_EVALUATION"
          : options.mode === "COUNTERFACTUAL_SIMULATION"
            ? "COUNTERFACTUAL_SIMULATION"
            : "GENUINE_EXECUTION_REPLAY";

      return {
        replayId,
        replayTraceId,
        parentTraceId: snapshot.sourceTraceId,
        mode: options.mode,
        executionKind,
        evidenceCompleteness: ReplayEngine.computeEvidenceCompleteness(true, combinedMissing),
        isolationViolations,
        coordinatorInvoked: true,
        policyDecisionDiffs: policyDecisionDiffs.length > 0 ? policyDecisionDiffs : undefined,
        sourceTraceId: snapshot.sourceTraceId,
        snapshotId: snapshot.snapshotId,
        executedAtMs: harness.clock.now(),
        seed,
        sideEffectPolicy: ReplayEngine.computeSideEffectPolicy(),
        missingEvidence: combinedMissing,
        replayedOutcome: {
          status: coordResult.status,
          routingStrategy,
          stepCount: planToRun.steps.length,
          executionOrder: effectiveOrder,
          errorCode: coordResult.errorCode,
          toolCallsReplayed: harness.toolCallsReplayed,
          llmCallsReplayed: harness.llmCallsReplayed,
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
          status: result.executionKind === "REPLAY_FAILED" ? "FAILED" : "COMPLETED",
          routingStrategy: result.replayedOutcome.routingStrategy,
          terminationReason: `${result.executionKind}:${result.mode}:${result.comparison.primaryDivergence}`,
          finalFrontendPayload: {
            replayId: result.replayId,
            executionKind: result.executionKind,
            evidenceCompleteness: result.evidenceCompleteness,
            coordinatorInvoked: result.coordinatorInvoked,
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
