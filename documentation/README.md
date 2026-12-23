# LifeOS Documentation

Welcome to the LifeOS engineering and product docs. These guides describe how the system actually works today, the principles contributors are expected to keep, and what is planned next.

## Architecture

Deep dives into how requests, state, memory, telemetry, and background jobs move through the system.

- [System Overview](./architecture/system-overview.md) — End-to-end architecture, monorepo boundaries, and main entry points.
- [Execution Kernel](./architecture/execution-kernel.md) — Request lifecycle, `ExecutionCoordinator`, capability boundary, HMAC approvals, transactional outbox, and canonical consumers.
- [Memory & Intelligence](./architecture/memory-and-intelligence.md) — World Model V2, cognitive state and goal pressure engines, life eras, and the bitemporal personal memory system.
- [Observability & Replay](./architecture/observability-and-replay.md) — End-to-end tracing, live streaming, causal graphs, the admin dashboard, and isolated deterministic replay.
- [Simulation](./architecture/simulation.md) — Running multi-day scenarios and fault injection against the real kernel with full production isolation.
- [Infrastructure & Deployment](./architecture/infrastructure-and-deployment.md) — Oracle Cloud Docker/Caddy setup, external services, CI/CD workflows, and security posture.

## Product & Design

How LifeOS behaves across web, desktop, and mobile, and the visual language they share.

- [Platforms & Surfaces](./product/platforms-and-surfaces.md) — Web workspaces, Electron desktop windows and local voice, and the Android-first Expo mobile app.
- [Design System](./product/design-system.md) — The *Warm Intelligence* dark palette, typography scale, Aven Fluid Torus identity, and UI interaction rules.

## Planning & Standards

Invariants that protect the codebase and an honest view of what remains to be built.

- [Architectural Principles](./planning/architectural-principles.md) — Core engineering rules and the 16 AST invariants enforced by CI.
- [Roadmap](./planning/roadmap.md) — Current baseline, store release checklist, and upcoming engineering improvements.
