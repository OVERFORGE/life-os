# LifeOS

LifeOS is an adaptive personal operating system for human execution built by The Executioners (ExE). Instead of acting like another task list, calendar, or standalone chatbot, it connects daily planning, goals, energy and sleep telemetry, bitemporal personal memory, and its AI companion **Aven** into one unified runtime.

## Monorepo Layout

| Path | Description |
| --- | --- |
| `apps/web` | Next.js App Router frontend and backend API routes (deployed to Oracle Cloud via Docker + Caddy). |
| `apps/desktop` | Electron desktop shell with frameless main window, floating `/hud` overlay, `/tray` nudge window, and optional local voice stack (`whisper.cpp` + `kokoro-js`). |
| `apps/mobile` | Expo / React Native companion app (Android-first) with Glance widget, Quick Settings tile, intelligent alarms, and FCM sync. |
| `packages/execution-kernel` | Core TypeScript runtime: orchestration, capability execution, Mongoose models, World Model V2, personal memory, outbox consumers, simulation, and deterministic replay. |
| `packages/design-system` | Shared *Warm Intelligence* design tokens and UI primitives. |
| `tools/aven-wake-detector` | Native Rust daemon for local on-device wake-word detection. |

## Quick Start

**Prerequisites:** Node.js 22+, `pnpm` 10.27+, and a MongoDB database (local or MongoDB Atlas).

1. Install dependencies:
   ```bash
   pnpm install
   ```

2. Configure environment variables:
   Copy `.env.example` to `.env` (and `.env.local` in `apps/web` if needed) and fill in your MongoDB URI, NextAuth secret, Google OAuth credentials, and LLM provider keys (`GROQ_API_KEY`, `GEMINI_API_KEY`).

3. Start development:
   ```bash
   # Web + Electron desktop together
   pnpm dev

   # Web app only
   pnpm dev:web

   # Mobile app (Expo)
   pnpm dev:mobile
   ```

## Common Commands

| Command | Purpose |
| --- | --- |
| `pnpm build` | Build the Next.js web application. |
| `pnpm build-desktop` | Package the Windows Electron desktop installer. |
| `pnpm run verify:architecture` | Run the 16-rule AST semantic architecture scanner. |
| `pnpm run typecheck:all` | Typecheck web, desktop (main + renderer), mobile, design system, and kernel. |
| `pnpm run test:coordinator` | Run execution coordinator and architecture tests. |
| `pnpm run test:replay` | Run deterministic replay and isolation tests. |
| `pnpm run test:sim-parity` | Run simulation runtime parity tests. |
| `pnpm run test:observability` | Run tracing, causal graph, and dashboard tests. |
| `pnpm run test:memory-core` | Run personal memory core unit tests. |
| `pnpm run verify:hardening` | Run the full architecture, typecheck, and hardening suite. |

## Documentation

All project documentation lives in [`documentation/`](./documentation/README.md):

- **Architecture:** [System Overview](./documentation/architecture/system-overview.md) · [Execution Kernel](./documentation/architecture/execution-kernel.md) · [Memory & Intelligence](./documentation/architecture/memory-and-intelligence.md) · [Observability & Replay](./documentation/architecture/observability-and-replay.md) · [Simulation](./documentation/architecture/simulation.md) · [Infrastructure & Deployment](./documentation/architecture/infrastructure-and-deployment.md)
- **Product & Design:** [Platforms & Surfaces](./documentation/product/platforms-and-surfaces.md) · [Design System](./documentation/product/design-system.md)
- **Planning & Standards:** [Architectural Principles](./documentation/planning/architectural-principles.md) · [Roadmap](./documentation/planning/roadmap.md)
