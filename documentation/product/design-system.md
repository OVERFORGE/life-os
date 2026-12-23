# Design System

LifeOS uses the **Warm Intelligence** design language across Web, Desktop, and Mobile: a calm, strict dark-mode environment designed for long hours of focus with zero blue-light harshness or generic "AI chatbot" tropes.

Shared tokens live in `packages/design-system/`.

## Color Palette

| Role | Token / Name | Hex | Usage |
| --- | --- | --- | --- |
| Optical Floor | Deep Void | `#0B0B0C` | Frameless window margins and transparent HUD underlays. |
| Primary Canvas | Smoked Obsidian | `#111113` | Main app background across all surfaces. |
| Surface Base | Card Basalt | `#17171A` | Standard cards, schedule blocks, and task containers. |
| Surface Elevated | Elevated Slate | `#1E1F24` | Slide-over drawers, menus, and command palette. |
| Surface High | Active Basalt | `#282930` | Hover states, active pills, and selected rows. |
| Border Subtle | Hairline 1px | `#23242A` | Structural container borders (replaces heavy drop shadows). |
| Border Interactive | Hover Border | `#32343D` | Hover outlines and active form borders. |
| Text Primary | Parchment White | `#F7F5F0` | Headings, active labels, and primary metrics. |
| Text Secondary | Champagne Grey | `#C5C2BA` | Supporting text, column headers, and secondary labels. |
| Text Muted | Weathered Stone | `#85827A` | Metadata, micro labels, timestamps, and shortcut hints. |
| Brand Highlight | Warm Champagne | `#F5E6C8` | Focal glow, italicized greeting name, and Aven inner core. |
| Brand Accent | Radiant Amber | `#D98B2B` | Live time needle, voice waveform, primary CTAs, and active indicators. |
| Semantic Positive | Organic Sage | `#6B8E7B` | Balanced vitals, completed items, and online sync dots. |
| Semantic Caution | Disruption Amber | `#E68A35` | Conflicts, overruns, and attention banners. |
| Semantic Error | Coral Danger | `#E85656` | Destructive confirmations and failed actions. |

## Typography

- **UI & Display (`Geist`):** All natural language, greetings, headings, cards, dialogue, and buttons.
- **Telemetry & Monospace (`JetBrains Mono`):** Timestamps, percentages, durations, axis labels, and hotkey badges (`⌘K`, `⌘B`). Always render numbers with tabular numerals (`tnum`).

The Desktop Cockpit canvas pairs Smoked Obsidian with a subtle `36px` hairline coordinate grid (`rgba(255, 255, 255, 0.035)`).

## Aven Visual Identity: The Fluid Torus

Aven is represented as a continuous luminous amber ring (`#F5E6C8` -> `#D98B2B`) rendered as a large ambient centerpiece on Cockpit/Voice screens and a compact glyph in navigation chrome.

It communicates four states:

1. **Idle:** Slow, gentle breathing pulse.
2. **Listening:** Expanding sound-reactive amber waveform driven by local mic input.
3. **Processing:** Smooth orbital motion along the ring perimeter.
4. **Responding:** Subtle luminance pulse synced with streaming output.

## Interaction & Style Rules

- **Strict dark mode:** No light/alabaster canvases.
- **Borders over shadows:** Prefer `1px` `#23242A` borders and surface elevation tiers instead of heavy drop shadows.
- **No purple AI gradients or gamification:** Avoid neon violet clichés, confetti, and streak-anxiety badges.
- **Zero technical jargon in consumer UI:** Surface calm, plain human language; keep internal kernel and trace details inside `/admin/observability`.
- **Offline read-only dignity:** When offline, cached schedules and tasks remain readable under a non-blocking amber banner, and mutation controls disable gracefully.
- **Six-state action lifecycle:** Consequential proposals follow `Proposed -> Awaiting Confirmation -> Executing -> Completed | Failed | Cancelled`. Never display a checkmark before authoritative confirmation returns from the kernel.
