# Architectural Principles

These principles keep LifeOS predictable, safe, and maintainable as features evolve across web, desktop, and mobile.

## Core Principles

1. **One authoritative mutation boundary.** Only `KernelCapabilityService` commits domain mutations. AI agents, LangGraph nodes, specialists, and API routes must propose or delegate actions—never write authoritative state behind the kernel's back.
2. **Semantic reasoning over brittle heuristics.** User intent, memory extraction, and temporal commands are interpreted semantically by the LLM layer (`SemanticIntentInterpreter`), not by hardcoded English keyword lists or regex routing.
3. **Honest outcomes and compensation.** Never fabricate `{ compensated: true }`, `100/100` health scores, or fake success checkmarks. Uncertain outcomes surface as `OUTCOME_UNKNOWN`, append-only operations report `APPEND_ONLY`, and missing data renders explicitly as unavailable.
4. **Strict package boundaries.** `packages/execution-kernel` owns domain logic and Mongoose models and must never import from `apps/web` or use `@/` app aliases. Runtime app hooks are injected via `KernelAppBindings`.
5. **Privacy by construction.** Audio wake-word detection runs locally on-device, `SecretScrubber` strips secrets before cloud LLM calls, incognito conversations never touch memory, and traces redact credentials and internal reasoning blocks.
6. **Tenant isolation everywhere.** Every database query, cache key, vector lookup, outbox event, and approval record is strictly scoped by `userId`.

## CI-Enforced Architecture Rules

LifeOS enforces 16 static AST rules via `scripts/verify-semantic-architecture.ts`. Run it locally anytime with:

```bash
pnpm run verify:architecture
```

| Rule | Guard |
| --- | --- |
| Rule 1 | Restricted imports in `Supervisor.ts` to keep orchestration decoupled. |
| Rule 2 | No prose-keyword action coercion. |
| Rule 3 | No hardcoded capability string whitelists outside `CapabilityRegistry`. |
| Rule 4 | No non-deterministic idempotency keys. |
| Rule 5 | No production benchmark-plan fallbacks. |
| Rule 6 | No imports of deprecated intent routers. |
| Rule 7 | No local system timezone leakage (always pass explicit user timezone). |
| Rule 8 | No secondary intent classification outside `SemanticIntentInterpreter`. |
| Rule 9 | No semantic parsing inside the delivery/SSE tier. |
| Rule 10 | No legacy `FastPathExecutor` usage in production code. |
| Rule 11 | No heuristic NL regexes inside planner, verifier, goal handlers, or interpreter. |
| Rule 12 | No fabricated numeric defaults in `ContextProjectionEngine`. |
| Rule 13 | API route auth and tenant-scoping guard. |
| Rule 14 | API and dispatch handler outbox parity. |
| Rule 15 | No NL regexes in the memory pipeline; legacy memory paths stay isolated. |
| Rule 16 | Package boundary enforcement (`execution-kernel` cannot import `apps/web` or `@/`). |

### Exception Governance

Temporary exceptions are tracked in `.architectural-exceptions.json`. The scanner caps exceptions at **5 entries maximum**, requires a rationale and approver, and fails CI automatically once any exception's `approvedUntil` date expires.
