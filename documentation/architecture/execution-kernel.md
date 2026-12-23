# Execution Kernel

All authoritative domain mutations in LifeOS flow through `packages/execution-kernel`. AI agents and LangGraph nodes reason, plan, and propose actions, but they never mutate MongoDB collections directly.

## Request Context & Context Hydration

Every request builds an immutable `RequestContext` (`packages/execution-kernel/src/orchestration/runtime/RequestContext.ts`) carrying:

- Execution environment (`production`, `simulation`, or `test`)
- Identity and correlation (`userId`, `conversationId`, `requestId`, `executionId`, `traceId`, optional parent IDs)
- Deterministic time (`timezone`, `referenceTimeMs`, injectable `clock`)
- Governance limits (`requireHmacApprovalForExternalWrites`, `allowAutoApproveLowRiskSimulation`, `maxPlanSteps`, `maxParallelSteps`)
- `PostCommitTaskRegistry` for draining background promises cleanly during shutdown or tests

Before reasoning begins, `ContextHydrator` loads four independent sources concurrently with per-source timeouts:

1. Conversation history
2. World Model projection (`WorldModelV2`)
3. Active tasks
4. Active goals

Each source reports explicit freshness (`FRESH`, `STALE`, `DEGRADED`, `UNAVAILABLE`, or `TIMED_OUT`), so missing or slow data is never silently presented as authoritative.

## Orchestration & Plan Execution

`Supervisor.processRequest()` delegates to `ExecutionCoordinator` (`packages/execution-kernel/src/orchestration/runtime/ExecutionCoordinator.ts`), which manages both conversational turns (`executeTurn`), single actions (`executeAtomic`), multi-step plans (`executePlan`), and approval resumptions (`resumeFromApproval`).

Before any multi-step plan runs, the coordinator validates and schedules it:

- **`PlanValidator`** checks step limits, duplicate IDs, missing dependencies, `$ref` bindings, and cycles (Kahn topological sort) against `CapabilityRegistry`.
- **`WorkflowExecutionGraph`** groups independent steps into parallel execution waves.
- **`ConflictGovernanceEngine`** handles resource reservations and concurrency conflicts.
- **`ObjectiveVerificationEngine`** checks post-execution outcomes against declared objectives without relying on hardcoded assumptions.

Coordinator outcomes distinguish real execution states honestly—including `SUCCEEDED`, `PARTIALLY_SUCCEEDED`, `AWAITING_APPROVAL`, `OUTCOME_UNKNOWN`, `COMPENSATION_REQUIRED`, `COMPENSATION_FAILED`, and `FAILED`.

## Kernel Capability Boundary

`KernelCapabilityService` is the single mutation boundary for both AI proposals and direct REST endpoints (via `apps/web/server/kernel/routeMutationHelper.ts`):

- **Durable auditing & idempotency:** A bounded in-memory L1 cache (2,000 entries) pairs with durable L2 `ActionAuditRecordModel` records for both single actions (`executeAction`) and batches (`executeActionBatch`).
- **Modular domain adapters:** Core mutations live under `packages/execution-kernel/src/orchestration/kernel/adapters/` (12 active domain handlers).
- **External capability routing:** `ExternalCapabilityRouter.guardBeforeDispatch()` centralizes external provider calls and fails closed in `simulation` and `replay` environments so tests never send real emails or calendar writes.
- **Honest compensation:** Sagas roll back in strict reverse order using tenant-scoped idempotency keys. Adapters that cannot truly undo an action report `APPEND_ONLY`, `IRREVERSIBLE_EXTERNAL`, or `COMPENSATION_UNAVAILABLE` rather than returning a fake success.

## Human-in-the-Loop Approvals

High-risk or exclusive writes pause at `AWAITING_APPROVAL` and create an HMAC-SHA256–signed record in `PendingApprovalStore`. The signature binds the approval ID, user ID, action type, SHA-256 hash of the canonical JSON payload, `executionId`, `originTraceId`, expiry timestamp, and a random replay nonce. Multi-step pauses also store `continuationState` (`plan`, `approvedStepId`, and `priorCompletedOutputs`) so approved plans resume from the paused step without re-executing earlier completed steps.

`PendingApprovalStore` supports `{ forceInMemory, clock }` options so replay and simulation harnesses never touch production persistence or wall-clock time.

```mermaid
sequenceDiagram
    participant Client
    participant EC as ExecutionCoordinator
    participant Store as PendingApprovalStore
    participant API as POST /api/approvals/[id]/respond
    participant KCS as KernelCapabilityService

    EC->>Store: Create signed approval (originTraceId)
    EC-->>Client: AWAITING_APPROVAL (approvalId, signature)
    Client->>API: decision="approve" + signature
    API->>Store: Verify owner, signature, expiry & atomic lease claim
    Store-->>API: Claimed + stored canonical payload
    API->>KCS: executeAction(canonical payload)
    KCS-->>API: KernelExecutionResult
    API->>Store: Finalize (EXECUTED / FAILED)
    API-->>Client: Result (originTraceId -> resumedTraceId)
```

State transitions follow `AWAITING_APPROVAL -> CLAIMED -> EXECUTED | REJECTED | CANCELLED | FAILED` (or `EXPIRED`). Duplicate concurrent requests receive `409 LEASE_ACTIVE`; already-resolved records receive `409 ALREADY_RESOLVED`.

## Transactional Outbox & Canonical Consumers

Authoritative mutations commit alongside outbox events through `OutboxStorageService` (standalone-safe fencing, `MutationReceiptModel`, and `OutboxEventModel` with TTL cleanup). Each outbox event persists `traceId`, `requestId`, and `executionId` in metadata so async workers continue the causal trace.

Inngest (or `SimOutboxDrain` during simulations) dispatches events through `ConsumerRegistry` to **9 canonical consumers**, each isolated from sibling failures and guarded by `ConsumerProcessingLedgerModel`:

| Consumer | Responsibility |
| --- | --- |
| `GoalIntelligenceConsumer` | Updates goal stats, streaks, and progress projections. |
| `CognitiveHistoryConsumer` | Re-evaluates cognitive state snapshots on new logs and signals. |
| `BehavioralIntelligenceConsumer` | Updates longitudinal behavioral profiles. |
| `CadenceLearningConsumer` | Learns scheduling and deferral cadence patterns. |
| `PhysicalReadinessConsumer` | Tracks workout recovery and readiness trends. |
| `StateHistoryConsumer` | Records historical life-state transitions. |
| `TemporalConflictConsumer` | Detects schedule overlaps and conflict reports. |
| `ExecutionGraphConsumer` | Maintains derived task/goal execution graph projections. |
| `MemoryEvidenceConsumer` | Feeds qualifying domain events into the personal memory pipeline. |
