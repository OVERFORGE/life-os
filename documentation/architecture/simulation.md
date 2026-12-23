# Simulation

LifeOS ships a built-in simulation runtime so engineers can test multi-day behavior, conversational turns, and infrastructure faults against the **exact same orchestration kernel and outbox consumers** used in production—without touching production data or firing real side effects.

## Runtime Components

Located in `packages/execution-kernel/src/simulation/`:

- **`SimulationRuntimeAdapter`** wraps `ExecutionCoordinator` and `RequestContext` with `environment: "simulation"` and emits full simulation traces (`surface: "simulation"`).
- **`FrozenSimulationClock`** provides deterministic, monotonic time control and rejects backward clock jumps.
- **`SeededPrng`** provides reproducible Mulberry32 randomness for repeatable persona runs.
- **`RecordedLlmTransport`** supports `recorded_replay` (fails closed on cache miss), `deterministic_fixture`, and explicitly guarded `live_llm`.
- **`SimulationPolicy`** controls human-in-the-loop approval behavior during automated runs (`AUTO_APPROVE_LOW_RISK`, `SCRIPTED_APPROVE`, `SCRIPTED_REJECT`, `EXPIRE_ALL`, `DENY_ALL`).
- **`InMemoryDeliveryCaptureSink`** captures SSE events, messages, and notifications in memory so nothing is sent to real user devices.
- **`ChaosFaultInjector`** injects real runtime faults (`PROVIDER_TIMEOUT`, `DB_WRITE_FAILURE`, `OUTBOX_PERSISTENCE_FAILURE`, `CONSUMER_CRASH`, `UNKNOWN_EXTERNAL_OUTCOME`) with tracked trigger counts and history.

## Fail-Closed Isolation

Two independent guards keep simulations strictly isolated from production:

1. **`assertSimulationEnvironmentIsolated()`** blocks simulation execution against production database targets.
2. **`assertIsolatedFromProduction()`** ensures `SimulationRuntimeAdapter` never falls back to production singletons (`ExecutionCoordinator.getInstance()`, `PendingApprovalStore.getInstance()`); by default it constructs fresh isolated instances with `forceInMemory: true` and `InMemoryKernelCollection`.
3. **`ExternalCapabilityRouter.guardBeforeDispatch()`** blocks real external side effects (emails, calendar writes, storage writes, webhooks, push notifications, media playback) whenever `environment` is `"simulation"` or `"replay"`.

## Database & Consumer Parity

Database-backed simulations (`apps/web/simulation/`) target a dedicated `lifeos_simulation` database rather than the production cluster database:

- **`simConnection.ts`** binds core domain, memory, trace, approval, audit, and replay snapshot models onto the isolated simulation connection.
- **`simOutboxDrain.ts`** registers all **9 canonical consumers** (including `MemoryEvidenceConsumer` with injected simulation models), matching production outbox behavior.
- **`simCleanupManifest.ts`** tracks and cleans up every simulation collection and verifies zero residual records after each run.

## Running Simulation Suites

```bash
# Runtime parity, fault injection, and isolation checks
pnpm run test:sim-parity

# Isolated MongoDB longitudinal simulation tests
pnpm run test:sim-isolation

# Formula, baseline, energy, goal pressure, state/era, and anomaly matrix tests
pnpm run test:v1-pipeline
```
