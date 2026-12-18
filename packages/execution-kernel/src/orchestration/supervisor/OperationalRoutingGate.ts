/**
 * OperationalRoutingGate.ts
 *
 * Evaluates semantic turn proposals against the authoritative CapabilityRegistry
 * and structural data dependencies.
 *
 * Implements the Six-Category Operational Dispatch Taxonomy defined in V2.3.0:
 * A. SINGLE_ATOMIC_OPERATION (Fast-path single mutation)
 * B. INDEPENDENT_OPERATION_BATCH (Multi-operation turn with zero inter-step dependencies)
 * C. COMPOSITE_WORKFLOW_DAG (Multi-operation turn with inter-step data dependencies)
 * D. CLARIFICATION_REQUIRED (True ambiguity, missing entity, or missing required payload)
 * E. HUMAN_AUTHORIZATION_REQUIRED (Authoritative HITL requirement or exclusive lock)
 * F. UNREGISTERED_CAPABILITY (Unregistered capability URN; fails closed)
 */

import { SemanticTurn, SemanticOperation } from "../contracts/SemanticTurnContracts";
import { ActionProposal } from "../contracts/ActionProposalContracts";
import { CapabilityRegistry, resolveCanonicalCapabilityURN } from "../capabilities/CapabilityRegistry";
import { hasStructuralDataDependencies } from "./StructuralDependencyAnalyzer";

export type RoutingCategory =
  | "SINGLE_ATOMIC_OPERATION"
  | "INDEPENDENT_OPERATION_BATCH"
  | "COMPOSITE_WORKFLOW_DAG"
  | "CLARIFICATION_REQUIRED"
  | "HUMAN_AUTHORIZATION_REQUIRED"
  | "UNREGISTERED_CAPABILITY";

export interface RoutingEvaluationResult {
  category: RoutingCategory;
  eligibleForImmediateExecution: boolean;
  proposals?: ActionProposal[];
  rejectionCode?: string;
  userExplanation?: string;
  clarificationQuestion?: string;
  missingParameterName?: string;
  candidateEntities?: Array<{ entityId: string; displayName: string }>;
  hasReadOperations?: boolean;
  isReadOnly?: boolean;
  requiresInvestigation?: boolean;
  requiresSynthesis?: boolean;
}

export function evaluateOperationalRouting(semanticTurn: SemanticTurn): RoutingEvaluationResult {
  const registry = CapabilityRegistry.getInstance();

  // Gate 1: Non-Action Turns (Casual dialogue, queries, observations)
  if (semanticTurn.primaryClassification !== "ACTION_REQUEST") {
    const ops = semanticTurn.operations || [];
    const readCount = ops.filter((op) => {
      const urn = op.capabilityURN || (op.payload?.capabilityURN as string | undefined) || op.actionType;
      return registry.getCapability(urn)?.operationKind === "READ";
    }).length;
    const hasReadOperations = readCount > 0;
    const isReadOnly = ops.length > 0 && readCount === ops.length;
    const requiresInvestigation =
      semanticTurn.primaryClassification === "INFORMATION_QUERY" &&
      semanticTurn.requiresRetrieval === true;
    return {
      category: "CLARIFICATION_REQUIRED",
      eligibleForImmediateExecution: false,
      rejectionCode: "NON_ACTION_TURN",
      userExplanation: semanticTurn.conversationalSummary,
      hasReadOperations,
      isReadOnly,
      requiresInvestigation,
      requiresSynthesis: hasReadOperations || semanticTurn.requiresRetrieval === true,
    };
  }

  // Gate 2: Semantic Ambiguity Check
  if (semanticTurn.ambiguityStatus !== "UNAMBIGUOUS") {
    return {
      category: "CLARIFICATION_REQUIRED",
      eligibleForImmediateExecution: false,
      rejectionCode: `AMBIGUITY_${semanticTurn.ambiguityStatus}`,
      userExplanation: semanticTurn.conversationalSummary,
      clarificationQuestion: semanticTurn.clarification?.questionToUser,
    };
  }

  // Gate 3: Empty Operations Array
  if (!semanticTurn.operations || semanticTurn.operations.length === 0) {
    return {
      category: "CLARIFICATION_REQUIRED",
      eligibleForImmediateExecution: false,
      rejectionCode: "ZERO_OPERATIONS",
      userExplanation: "No actionable operations were extracted from your request.",
    };
  }

  // Gate 4: Capability Existence Check (Fail Closed) & URN Alias Normalization
  for (const op of semanticTurn.operations) {
    const rawUrn = op.capabilityURN || op.actionType;
    const canonicalUrn = resolveCanonicalCapabilityURN(rawUrn);
    const desc = registry.getCapability(canonicalUrn);
    if (!desc) {
      return {
        category: "UNREGISTERED_CAPABILITY",
        eligibleForImmediateExecution: false,
        rejectionCode: "UNREGISTERED_CAPABILITY",
        userExplanation: `The capability '${rawUrn}' is not registered in the LifeOS capability catalog.`,
      };
    }
    if (canonicalUrn !== rawUrn) {
      op.actionType = canonicalUrn as any;
      if (op.capabilityURN) op.capabilityURN = canonicalUrn;
    }
  }

  // Gate 5: Structural Data Dependency Evaluation
  const readCount = semanticTurn.operations.filter((op) => {
    const urn = op.capabilityURN || op.actionType;
    return registry.getCapability(urn)?.operationKind === "READ";
  }).length;
  const hasReadOperations = readCount > 0;
  const isReadOnly = semanticTurn.operations.length > 0 && readCount === semanticTurn.operations.length;
  const requiresInvestigation =
    semanticTurn.objectiveComplexity === "INVESTIGATIVE" || semanticTurn.requiresRetrieval === true;
  const requiresSynthesis = hasReadOperations || semanticTurn.requiresRetrieval === true;

  const hasDependencies = hasStructuralDataDependencies(semanticTurn.operations);
  if (hasDependencies) {
    return {
      category: "COMPOSITE_WORKFLOW_DAG",
      eligibleForImmediateExecution: false,
      rejectionCode: "REQUIRES_DYNAMIC_WORKFLOW_PLANNER",
      hasReadOperations,
      isReadOnly,
      requiresInvestigation,
      requiresSynthesis,
    };
  }

  // Gate 6: Entity Resolution and Human Authorization Verification
  const proposals: ActionProposal[] = [];

  for (const op of semanticTurn.operations) {
    const urn = op.capabilityURN || op.actionType;
    const desc = registry.getCapability(urn)!;
    const payload = op.payload || (op as any).parameters;
    const extParams = (payload as any)?.parameters || payload || {};

    // Validate required parameters BEFORE HITL authorization so we never ask to confirm an incomplete action
    if (urn === "productivity.email.send_message") {
      const rawTo = extParams?.to;
      const toList = Array.isArray(rawTo) ? rawTo.filter(Boolean) : rawTo ? [rawTo] : [];
      const hasValidEmail = toList.some(
        (entry) => typeof entry === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.trim())
      );
      if (!hasValidEmail) {
        const targetName = toList[0] ? ` for ${String(toList[0]).trim()}` : "";
        return {
          category: "CLARIFICATION_REQUIRED",
          eligibleForImmediateExecution: false,
          rejectionCode: "MISSING_REQUIRED_PAYLOAD",
          missingParameterName: "to",
          clarificationQuestion: `What email address${targetName} should I send this to?`,
          userExplanation: `A valid recipient email address is required before sending.`,
        };
      }
    }

    if (urn === "productivity.storage.write_file") {
      if (!extParams?.path || !String(extParams.path).trim()) {
        return {
          category: "CLARIFICATION_REQUIRED",
          eligibleForImmediateExecution: false,
          rejectionCode: "MISSING_REQUIRED_PAYLOAD",
          missingParameterName: "path",
          clarificationQuestion: "Where should I save this file?",
          userExplanation: "File path is required.",
        };
      }
    }

    // Check Human Authorization Requirement (HITL)
    const requiresApproval =
      desc.requiresApproval === true ||
      (desc.requiredResources || []).some((r) => r.accessMode === "EXCLUSIVE_LOCK");

    if (requiresApproval) {
      return {
        category: "HUMAN_AUTHORIZATION_REQUIRED",
        eligibleForImmediateExecution: false,
        rejectionCode: "REQUIRES_HUMAN_APPROVAL",
        userExplanation: `The action '${desc.displayName || urn}' requires your explicit authorization.`,
      };
    }

    // Check Entity Grounding for Mutations on Existing Entities
    const isMutationOnExistingEntity =
      desc.operationKind === "UPDATE" ||
      desc.operationKind === "DELETE" ||
      desc.operationKind === "COMPLETE" ||
      op.actionType.startsWith("update_") ||
      op.actionType.startsWith("delete_") ||
      op.actionType.startsWith("complete_");

    if (isMutationOnExistingEntity) {
      const targetId =
        op.targetReference?.resolvedEntityId ||
        (payload as any)?.taskId ||
        (payload as any)?.seriesId ||
        (payload as any)?.occurrenceId ||
        (op.actionType === "delete_temporal_series" ? (payload as any)?.title : undefined) ||
        (payload as any)?.id ||
        (payload as any)?.targetEntityId;

      if (!targetId || targetId === "RESOLVE_AT_EXECUTION") {
        return {
          category: "CLARIFICATION_REQUIRED",
          eligibleForImmediateExecution: false,
          rejectionCode: "UNRESOLVED_TARGET_ENTITY",
          userExplanation: `I could not resolve which entity you want to ${op.actionType}.`,
          candidateEntities: op.targetReference?.candidateIds?.map((id, idx) => ({
            entityId: id,
            displayName: (op.targetReference?.evidence?.candidateTitles || [])[idx] || id,
          })),
        };
      }
    }

    // Validate Required Payload Fields
    const isCreation = desc.operationKind === "CREATE" || op.actionType.startsWith("create_");
    if (!payload || (isCreation && Object.keys(payload).length === 0)) {
      return {
        category: "CLARIFICATION_REQUIRED",
        eligibleForImmediateExecution: false,
        rejectionCode: "MISSING_REQUIRED_PAYLOAD",
        userExplanation: `Required parameters for '${op.actionType}' are missing.`,
      };
    }

    const reversibility =
      desc.reversibility ||
      (desc.isReversible ? "reversible_with_compensation" : "irreversible_external");

    proposals.push({
      id: `act_${op.operationId}`,
      operationId: op.operationId,
      domain: op.domain,
      actionType: op.actionType,
      targetEntityId: op.targetReference?.resolvedEntityId || (payload as any)?.taskId || undefined,
      payload,
      rationale: op.targetReference?.rawExpression || op.actionType,
      reversibility,
      idempotencyKey: `turn_${semanticTurn.turnId}_${op.operationId}`,
    });
  }

  // Gate 7: Partition Single Operation vs Independent Batch
  if (proposals.length === 1) {
    return {
      category: "SINGLE_ATOMIC_OPERATION",
      eligibleForImmediateExecution: true,
      proposals,
      hasReadOperations,
      isReadOnly,
      requiresInvestigation,
      requiresSynthesis,
    };
  } else {
    return {
      category: "INDEPENDENT_OPERATION_BATCH",
      eligibleForImmediateExecution: true,
      proposals,
      hasReadOperations,
      isReadOnly,
      requiresInvestigation,
      requiresSynthesis,
    };
  }
}
