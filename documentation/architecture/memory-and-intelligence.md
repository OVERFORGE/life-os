# Memory & Intelligence

LifeOS combines deterministic state modeling (how you are doing right now) with a bitemporal personal memory ledger (what has been true about your life over time). Both remain strictly **read-only advisory context**—they never mutate tasks, goals, or schedules directly.

## World Model V2 & Adaptive State

The state pipeline lives in `packages/execution-kernel/src/telemetry/` and `packages/execution-kernel/src/worldv2/`.

- **Telemetry ingestion:** `TelemetryIngestionService` and `ObservationMapper` read a rolling 14-day window of `DailyLog`, `Task`, `Goal`, and `LifeEra` records and normalize them into bounded `[0, 1]` signals (such as sleep deprivation, energy deficit, stress, task velocity, and cadence drift). `TelemetryQuality` calculates an overall confidence score based on coverage and staleness.
- **Life State (`LifeStateEngine`):** Evaluates six sovereign states—`Burnout`, `Recovery`, `HighMomentum`, `FocusedExecution`, `Stable`, and `Stagnant`—weighted by the user's active context mode (for example, `sprint`, `sanctuary`, or `sabbatical`).
- **Cognitive State (`CognitiveStateEngine`):** Tracks 24-hour `cognitiveLoad`, `stress`, `energy`, and `focusReadiness`. Users can configure their check-in interval in settings (1–4 hours), and micro-check-ins blend smoothly into the estimate via EMA weighting.
- **Goal Intelligence (`GoalIntelligenceEngine` / `GoalPressureEngineV2`):** Evaluates goal tension across urgency, friction, capacity match, momentum, and strategic alignment alongside task completion and blockage pressure.
- **World Model (`WorldModelV2`):** Aggregates these evaluations into a deterministic snapshot cached briefly via `WorldModelBridge` to inform Aven, the Cockpit, and scheduling decisions.

> **Note:** Feature-level insights in `apps/web/features/insights/` still power historical Life Phase compression (`PhaseHistory`) and Life Era segmentation (`LifeEra`) for the Vitals and Trajectory views. Consolidating these two layers further is tracked in the [Roadmap](../planning/roadmap.md).

## Bitemporal Personal Memory

Personal memory lives in `packages/execution-kernel/src/memory/` and runs entirely on MongoDB alongside the existing Outbox and Inngest stack—no separate graph database is required.

```mermaid
flowchart TB
    Src["1. Source Archive (MemorySourceRecord, incognito-gated)"] --> Ledger["2. Canonical Ledger (PersonalMemory V2, MemoryEntity, MemoryEdge)"]
    Ledger --> Proj["3. Rebuildable Projections (Atlas $vectorSearch, $text BM25, Ego-Graph, Timeline, CoreMemoryBlock)"]
    Ledger --> Cons["4. Async Consolidation (MemoryConsolidationEngine)"]
    Cons --> Ledger
    Proj --> Ret["5. Hybrid RRF Retriever + MemoryRetrievalSnapshot"]
    Ret --> WM["WorldModelV2 & Aven (Live state always overrides memory)"]
```

1. **Source Archive (`MemorySourceRecord`):** Immutable provenance excerpts with hashes, timestamps, and privacy tiers.
2. **Canonical Ledger (`PersonalMemory` V2):** Tracks *when something happened* vs. *when the system learned it* (bitemporal `[validFrom, validTo)` and transaction axes), an `epistemicKind` (distinguishing explicit user statements from tentative inferences), open `topicTags`, `sourceQuote` grounding, and resolved `MemoryEntity` / `MemoryEdge` records.
3. **Derived Projections:** Atlas `$vectorSearch` (384-dim embeddings), MongoDB `$text` (BM25), 1–2 hop ego-graphs (`MemoryGraphProjectionService`), unified life timeline (`MemoryTimelineProjectionService`), and budgeted working-context blocks (`CoreMemoryBlock`).
4. **Async Consolidation (`MemoryConsolidationEngine`):** Runs in the background to detect staleness, merge duplicates, quarantine uncorroborated inferences, and synthesize recurring patterns without English regex heuristics.
5. **Hybrid Retrieval & Causal Firewall:** Combines vector, keyword, temporal, and graph signals via Reciprocal Rank Fusion (RRF) and pins results into a `MemoryRetrievalSnapshot` for reproducibility. Authoritative live tasks, goals, and logs always override historical memory.

## Privacy, Deletion & Ordering

- **Pre-egress scrubbing:** `SecretScrubber` strips API keys, bearer tokens, private keys, password assignments, and sensitive identifiers locally before cloud LLM calls or storage.
- **Hard privacy gates:** Conversations marked `incognito` produce zero memory writes or reads. Items marked `private_local_only` are excluded from cloud LLM prompts.
- **Safe deletion without ghosts:** Deleting a single memory writes a hash-only `MemorySuppressionTombstone` so future re-extraction from retained chat history cannot recreate it. Full privacy purges remove memories, sources, entities, edges, jobs, snapshots, tombstones, and caches.
- **Causal ordering:** `DurableMemoryJobQueue` reuses `PartitionLeaseModel` with monotonic per-user `causalSeq` counters so concurrent workers process turns strictly in order.
- **Single-pass capture:** `SemanticIntentInterpreter` extracts memory signals inside its existing LLM pass, avoiding extra latency or secondary classifiers.
