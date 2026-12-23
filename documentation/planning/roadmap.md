# Roadmap

This document tracks what LifeOS already ships today, what remains before broader pre-alpha/store release, and the engineering improvements planned next.

## Current Baseline

- **Unified execution architecture:** Single orchestration path (`Supervisor -> ExecutionCoordinator -> KernelCapabilityService`), HMAC-signed human approvals, honest compensation semantics, and durable L2 action audits. Legacy `KernelEngine` runtime is retired and removed.
- **Transactional outbox & reactivity:** Standalone-safe outbox fencing with 9 canonical consumers, per-consumer idempotency ledgers, Inngest workers, and live SSE invalidation across clients.
- **Bitemporal personal memory & World Model V2:** Five-layer MongoDB memory pipeline with Atlas vector + BM25 hybrid retrieval, entity/edge graphs, privacy scrubbing, suppression tombstones, and read-only `WorldModelV2` state projections.
- **Observability, simulation & replay:** Nested trace correlation across HTTP, approvals, automation, and async consumers; admin diagnostics dashboard at `/admin/observability`; isolated `lifeos_simulation` runtime with 9/9 consumer parity; and 4-mode deterministic replay engine.
- **Production deployment:** Live on Oracle Cloud VM via Docker Compose (`lifeos-web`, `lifeos-caddy`, `lifeos-autoheal`) with automatic HTTPS and GitHub Actions CI/CD.
- **Client apps:** Web app (7 workspaces + Settings + Admin), Electron desktop app (Main, `/hud`, `/tray`, optional local `whisper.cpp` + `kokoro-js` + Rust wake word), and Android-first Expo mobile app (3+1 dock, Day/Explore/Vitals/Memory, Glance widget, intelligent alarms, FCM sync).

## Pre-Alpha & Android Release Checklist

These external and hardware items remain before Play Store submission:

- **EAS & Android release signing:** Supply upload keystore credentials and verify R8-minified `.aab` builds on EAS Linux builders.
- **Physical device QA sweep (Android 14–16):** Run end-to-end flows on real hardware covering Glance widget buttons, WorkManager offline replay, killed-app Notifee actions, Quick Settings tile, wake-word battery impact, Google Sign-In OAuth, voice barge-in, and camera meal scans.
- **Accessibility pass:** Complete TalkBack verification across Cockpit, Day, Aven chat/voice, Vitals, Gym, Nutrition, Memory, and Settings.
- **Production vault & secret hygiene:** Rotate production secrets, restrict Android API keys by package + SHA-1, and ensure encrypted credential vault entries are migrated.

## Planned Engineering Improvements

- **Decompose `ExternalCapabilityAdapter.ts`:** Split the large single file into focused per-provider adapter modules behind `ExternalCapabilityRouter`.
- **Unify Insights & World Model layers:** Continue consolidating legacy feature-level Life Phase/Era calculations (`apps/web/features/insights/`) with `WorldModelV2`.
- **Desktop UI polish:**
  - Import `@life-os/design-system` CSS tokens cleanly across `apps/web` to eliminate legacy hardcoded colors.
  - Wire full live search into the `⌘K` Command Palette.
  - Register Electron's global shortcut (`Ctrl+Alt+Space`) to match Settings copy.
  - Align `Sidebar.tsx` number-key shortcuts so keys `2`–`5` push directly to their current workspaces without intermediate redirects.
- **Horizontal trace streaming:** Replace the per-instance in-memory `traceLiveEventBus` ring buffer with a shared pub/sub backend when scaling beyond a single Node instance.
- **iOS native parity (post-Android launch):** Add WidgetKit extension, Dynamic Island ActivityKit live activities, iOS wake-word support, and App Store release verification.
- **Long-term local-first & portability:** Expand portable JSONL/Markdown memory exports and explore optional local-first offline sync layers on top of the canonical ledger.
