# Observability & Replay

LifeOS provides end-to-end execution tracing, causal graph inspection, honest health diagnostics, and isolated deterministic replay so engineers can debug failures without guessing or mutating production data.

## End-to-End Tracing

Every major entry point establishes or inherits an `AsyncLocalStorage`-backed `TraceContext` (`packages/execution-kernel/src/orchestration/observability/TraceContext.ts`) and wraps work in fail-open `withSpan()` calls that record nested `parentSpanId` links.

| Entry Point | `surface` | Correlation |
| --- | --- | --- |
| Conversational turn | `aven_chat` / `voice` | Root trace |
| Direct REST mutation | `direct_api` | Root trace via `routeMutationHelper.ts` |
| Approval resume | `approval_resume` | New root linked via `parentTraceId` |
| Scheduled automation | `automation` | Root trace |
| Outbox consumer | `outbox_consumer` | Child trace linked via persisted `envelope.metadata.traceId` |
| Simulation run | `simulation` | Root trace (`environment: "simulation"`) |
| Replay run | `replay` | New root linked via `parentTraceId` (`environment: "replay"`) |

`TracePersistenceService` saves schema V2 records to `ExecutionTraceRecordModel` without ever blocking or failing the underlying user request. An optional OpenTelemetry exporter (`OtlpTraceExporter`) is included and disabled by default.

Because async queue workers do not share `AsyncLocalStorage`, `OutboxStorageService` persists `traceId`, `requestId`, and `executionId` inside `OutboxEvent` metadata, and `ConsumerRegistry` reconstructs a child trace and records it on `ConsumerProcessingLedgerModel`.

## Live Streaming & Causal Graphs

- **Incremental live events:** `traceLiveEventBus` holds an in-process 500-event ring buffer (with a 100-listener cap and `droppedEvents` backpressure counter) emitting `span_started`, `span_completed`, `span_failed`, and `trace_finalized`. `GET /api/admin/observability/stream` replays missed events via `sinceSeq` / `Last-Event-ID`, guards against slow-consumer backpressure (`controller.desiredSize`), and keeps a 2-second DB poll fallback.
- **True causal graph:** `packages/execution-kernel/src/orchestration/observability/causalGraphBuilder.ts` (exported cleanly to the web client via `@life-os/execution-kernel/causal-graph`) builds graphs strictly from persisted `parentTraceId`, `parentSpanId`, `executionId`, `eventId`, `approvalId`, and audit/receipt links. Missing parents and unlinked nodes are surfaced explicitly in `missingParentRefs` and `unknownRelationshipNodeIds`—no edges are guessed from array order.

## Privacy & Redaction

`TracePrivacy.ts` sanitizes traces before persistence and display by stripping `<think>` / `<planning>` blocks, redacting tokens/API keys (`Bearer`, `sk-`, `gsk_`, `AIza`, `lsv2_`), MongoDB credential URIs, and sensitive object keys (`password`, `secret`, `apiKey`, `cookie`, `approvalSignature`), and truncating oversized strings, arrays, and deep objects.

## Admin Observability Dashboard

Available at `/admin/observability` (every backing API enforces `requireAdminSession()`):

- **Execution Explorer:** Paginated, filterable trace list and full detail drawer (`GET /api/admin/observability/traces` and `/traces/[id]`).
- **Causal Waterfall & Graph:** Nested timing waterfall and interactive causal graph.
- **Error Explorer:** Failures grouped by component, operation, and error code (`/api/admin/observability/errors`).
- **Event Explorer:** Browse persisted outbox and mutation events (`/api/admin/observability/events`).
- **Simulation Comparator:** Compare persona runs and snapshot hashes (`/api/admin/observability/simulations/compare`).
- **Replay Explorer:** Trigger and inspect deterministic replays (`POST /api/admin/observability/replay`).

`RealHealthDiagnostics.ts` computes system health directly from traces, outbox events, consumer ledgers, and mutation receipts, returning `UNAVAILABLE` honestly when disconnected.

## Deterministic Replay

`packages/execution-kernel/src/replay/` enables side-effect-free reproduction of past traces using `ReplaySnapshotModel`, `ReplayEngine`, `ReplayComparator`, and `CausalDiagnosticsEngine`.

### Replay Modes

| Mode | What It Does |
| --- | --- |
| `PURE_RECORDED_REPLAY` | Re-executes the recorded plan in an isolated `ExecutionCoordinator` using `RecordedLlmTransport` and recorded tool outputs. Zero live LLM calls or production writes. |
| `POLICY_RE_EVALUATION` | Re-runs the plan under overridden governance limits (`maxPlanSteps`, `maxParallelSteps`, approval flags) and diffs against baseline. |
| `DRY_RUN_PLANNER` | Validates the plan, wave ordering, and resource locks without executing any steps. |
| `COUNTERFACTUAL_SIMULATION` | Applies controlled input, tool-result, or seed overrides inside the isolated sandbox. |

### Isolation & Honest Classification

Every replay instantiates a fresh `ReplayHarness` (`InMemoryKernelCollection`, `PendingApprovalStore({ forceInMemory: true })`, `FrozenSimulationClock`, `SeededPrng`, `RecordedLlmTransport`, and fresh registry/kernel/coordinator instances) and verifies zero overlap with production singletons. `REPLAY_SIDE_EFFECT_BLOCKLIST` and `assertNoProductionDbAccess()` fail closed on prohibited capabilities or production database targets.

Responses explicitly declare one of 7 `executionKind` values:
- `GENUINE_EXECUTION_REPLAY` when `PURE_RECORDED_REPLAY` executes a recorded plan through `ReplayHarness`.
- `POLICY_RE_EVALUATION` when a plan is re-executed against overridden governance/routing policy.
- `DRY_RUN_EXECUTION` when only validation, wave ordering, and conflict checks run (zero mutations).
- `COUNTERFACTUAL_SIMULATION` when alternative inputs/tool outcomes execute through downstream steps.
- `SNAPSHOT_COMPARISON_ONLY` when an older trace lacks a stored plan definition.
- `INSUFFICIENT_REPLAY_EVIDENCE` when required evidence is absent under strict mode or dry-run without a plan.
- `REPLAY_FAILED` when replay fails or is blocked by an isolation violation.

`ReplayComparator` classifies diffs into `GENUINE_DIVERGENCE`, `EXPECTED_NONDETERMINISTIC`, `MISSING_HISTORICAL_EVIDENCE`, or `UNSUPPORTED_REPLAY_OPERATION`. `CausalDiagnosticsEngine` merges spans, audits, outbox events, receipts, ledger rows, and approvals into a single timeline separating observed facts from hypotheses.
