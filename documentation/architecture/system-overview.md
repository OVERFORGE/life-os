# System Overview

LifeOS is built around a single continuous feedback loop:

```text
Understand -> Observe -> Analyze -> Adapt -> Execute -> Learn
```

Every client surface (web, desktop, mobile) and simulation run talks to the same unified backend and execution kernel. Older parallel pipelines (such as the legacy `KernelEngine` runtime) have been retired and removed.

## End-to-End Flow

```mermaid
flowchart TD
    Clients["Web / Desktop / Mobile / Simulation"] --> API["Next.js API Routes (apps/web/app/api)"]
    API --> CS["ConversationService"]
    API --> RMH["routeMutationHelper"]
    API --> APR["POST /api/approvals/[approvalId]/respond"]
    API --> AUTO["POST /api/automation/run"]

    CS --> SUP["Supervisor.processRequest()"]
    SUP --> EC["ExecutionCoordinator"]
    EC --> LG["LifeOSOrchestrationGraph (LangGraph)"]
    LG --> KCS["KernelCapabilityService"]
    RMH --> KCS
    APR --> KCS

    KCS --> AD["Domain Adapters & ExternalCapabilityRouter"]
    AD --> DB["MongoDB + OutboxStorageService"]
    DB --> IG["Inngest / SimOutboxDrain"]
    IG --> CR["ConsumerRegistry (9 Canonical Consumers)"]
    CR --> PROJ["Projections, Memory, Telemetry & SSE"]
    PROJ --> WM["WorldModelV2 (Read-Only Context)"]
    WM --> LG
    PROJ --> Clients
```

## Monorepo Boundaries

LifeOS enforces strict separation between the core domain kernel and the delivery applications:

- **`packages/execution-kernel`** owns orchestration, capability governance, memory, telemetry, World Model V2, simulation, replay, and all 62 Mongoose models (`packages/execution-kernel/src/server/db/models/`). It must never import from `apps/web` or use `@/` app aliases.
- **`apps/web`** hosts the Next.js UI, thin authenticated API route handlers, Inngest background endpoints, and one-line compatibility shims for legacy model import paths. App-specific runtime hooks are injected into the kernel through `KernelAppBindings`.
- **`apps/desktop`** wraps the web app in Electron with frameless chrome, a transparent always-on-top `/hud` window, a non-focus-stealing `/tray` nudge window, system tray controls, and optional local voice models.
- **`apps/mobile`** is an Expo React Native companion app communicating with the same HTTP APIs and SSE event stream.
- **`packages/design-system`** holds shared *Warm Intelligence* tokens and UI primitives.

## Main Entry Points

| Endpoint | Purpose |
| --- | --- |
| `POST /api/conversation` | Streams conversational turns through `ConversationService`, `Supervisor`, and `ExecutionCoordinator`. |
| `/api/tasks/*`, `/api/goals/*` | CRUD mutations routed through `executeRouteMutation()` into `KernelCapabilityService`. |
| `POST /api/approvals/[approvalId]/respond` | Verifies HMAC signatures and resumes or rejects paused human-in-the-loop proposals. |
| `POST /api/automation/run` | Runs scheduled automation workflows under a dedicated trace context. |
| `GET /api/surface/events` | Server-Sent Events (SSE) stream for live cross-device cache invalidation and ambient updates. |
| `/api/inngest` | Hosts durable background functions for outbox dispatch and memory processing. |
| `/api/admin/observability/*` | Admin-only tracing, error analysis, event explorer, simulation comparison, and replay endpoints. |
| `GET /api/health` | Container and deployment health check. |

## Related Docs

- [Execution Kernel](./execution-kernel.md) for orchestration, approvals, and outbox details.
- [Memory & Intelligence](./memory-and-intelligence.md) for World Model V2 and personal memory.
- [Observability & Replay](./observability-and-replay.md) for tracing and diagnostics.
