# Platforms & Surfaces

LifeOS shares one backend kernel, API layer, and SSE invalidation bus across three client surfaces: Web, Desktop, and Mobile.

## Web App (`apps/web`)

The Next.js App Router application serves seven primary workspaces alongside Settings and the internal admin diagnostics console:

| Workspace | Route | Role |
| --- | --- | --- |
| **Cockpit** | `/dashboard` | Calm daily orientation: greeting, cadence & clarity, shielded time, continuous stream, central Aven orb & command pill, contextual decisions, energy/rhythm curve, and focus tasks. |
| **Aven** | `/aven` | Full conversational interface with streaming responses, voice mode, and structured proposal cards. |
| **Timeline** | `/calendar` | Day and week schedule blocks, live time needle, and task placement. |
| **Execute** | `/tasks` | Active task list, dependencies, and focus execution flow. |
| **Trajectory** | `/trajectory` | Strategic goals, supporting habits, milestones, and goal load. |
| **Vitals** | `/vitals` | Sleep, energy/mood rhythm, physical activity, life phases/eras, gym, and nutrition views. |
| **Memory** | `/memory` | Inspect, search, correct, export, and delete personal memories and timelines. |
| **Settings** | `/settings` | Account & password management, active devices (capped at 5), check-in cadence (1–4h), wake-word preferences, voice models, and provider integrations. |
| **Observability** | `/admin/observability` | Admin-only trace waterfall, causal graph, error/event explorers, simulation comparator, and replay tool. |

State synchronization combines a two-tier user-scoped client cache (`apps/web/lib/clientCache.ts`), TanStack Query, and live SSE invalidation (`/api/surface/events`).

## Desktop App (`apps/desktop`)

The Electron desktop app wraps `apps/web` with a native OS footprint built around three windows:

- **Main window (`1280×850`):** Frameless dark obsidian window with custom top navigation drag bar, minimize/maximize/close controls, and system tray hide-on-close.
- **Dynamic HUD overlay (`/hud`):** Transparent, always-on-top `640×460` top-center overlay for quick Aven interaction and live voice/status cues. Suppressed automatically on `/aven` routes.
- **Tray nudge window (`/tray`):** Non-focus-stealing bottom-right `384px` card for wake checks, check-in pulses, and timely block starts.

Desktop-specific capabilities include:

- Loopback OAuth sign-in bridge (`127.0.0.1` ports for prod/dev isolation) and `lifeos://` deep links.
- System tray status menu with quick access to the Spotlight HUD.
- Optional **local voice stack** (`apps/desktop/src/main/localVoice.ts`): local `whisper.cpp` STT, `kokoro-js` ONNX TTS, and the native Rust wake-word detector (`aven-wake-detector.exe`).
- Single-instance lock and offline fallback screen with automatic retry.

## Mobile App (`apps/mobile`)

The Expo / React Native companion app is **Android-first** for its initial release and uses a minimal **3+1 Split Luminous Dock**:

- **Cockpit** — Greeting, cadence state & shielded time, continuous stream, Aven orb & quick chat box, shortcuts, energy/daily rhythm (1D / 2D / 7D / 14D), goal load, and focus tasks.
- **Day** — Unified view with **Flow** (day/week schedule blocks with custom date/time/duration pickers), **Tasks**, and **Goals** (active goals + supporting habits).
- **Explore** — Clean entry hub for **Vitals** (Overview, Gym, Nutrition), **Memory**, and **Alarms & Wake**.
- **Detached Aven Orb** — Floating bottom-right orb launching Aven chat or voice directly.
- **Top bar** — Activity Pulse (Attention & Activity) and avatar button opening Settings.

### Android Native Capabilities

- Home-screen Glance widget with quick task actions and WorkManager offline replay (`LifeOsQueueReplayWorker`).
- Quick Settings tile (`AvenQuickTileService`) for rapid Aven access.
- Intelligent Alarms & Wake flow backed by Firebase Cloud Messaging (FCM) sync and Notifee notifications, allowing Aven to schedule alarms and infer wake-up without asking for manual sleep duration math.

### iOS Support Status

The shared TypeScript/React Native codebase, Expo permissions (`Info.plist`), audio session handling, and local notification caps are maintained for iOS. Native iOS extensions (WidgetKit, Dynamic Island ActivityKit, iOS wake-word engine, and App Store release) are deferred until after the Android launch.
