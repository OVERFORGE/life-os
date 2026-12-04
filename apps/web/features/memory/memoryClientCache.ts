"use client";

import {
  EntityDossierPayload,
  MemoryGraphPayload,
  MemoryItem,
  MemoryOverviewPayload,
  MemoryTimelineEntry,
  ReviewInboxPayload,
} from "./types";
import {
  getActiveCacheScope,
  subscribeCacheClear,
  subscribeCacheInvalidation,
} from "@/lib/clientCache";

export interface MemoryCacheState {
  overview: MemoryOverviewPayload | null;
  overviewAt: number;
  memories: MemoryItem[] | null;
  memoriesAt: number;
  review: ReviewInboxPayload | null;
  reviewAt: number;
  graphs: Record<string, MemoryGraphPayload>;
  graphsAt: Record<string, number>;
  graphPositions: Record<string, Record<string, { x: number; y: number }>>;
  timelines: Record<string, MemoryTimelineEntry[]>;
  timelinesAt: Record<string, number>;
  dossiers: Record<string, EntityDossierPayload>;
  dossiersAt: Record<string, number>;
}

const STORAGE_KEY_BASE = "lifeos_memory_cache_v1";
const CACHE_TTL_MS = 5 * 60_000;

function getScopedStorageKey(): string {
  return `${STORAGE_KEY_BASE}:${getActiveCacheScope()}`;
}

function createEmptyState(): MemoryCacheState {
  return {
    overview: null,
    overviewAt: 0,
    memories: null,
    memoriesAt: 0,
    review: null,
    reviewAt: 0,
    graphs: {},
    graphsAt: {},
    graphPositions: {},
    timelines: {},
    timelinesAt: {},
    dossiers: {},
    dossiersAt: {},
  };
}

let state: MemoryCacheState = createEmptyState();
let hydratedFromStorage = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<any>>();

function hydrateFromStorage(): void {
  if (hydratedFromStorage || typeof window === "undefined") return;
  hydratedFromStorage = true;
  try {
    const raw =
      window.localStorage.getItem(getScopedStorageKey()) ||
      window.localStorage.getItem(STORAGE_KEY_BASE);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<MemoryCacheState>;
    state = {
      ...createEmptyState(),
      ...parsed,
      graphs: parsed.graphs || {},
      graphsAt: parsed.graphsAt || {},
      graphPositions: parsed.graphPositions || {},
      timelines: parsed.timelines || {},
      timelinesAt: parsed.timelinesAt || {},
      dossiers: parsed.dossiers || {},
      dossiersAt: parsed.dossiersAt || {},
    };
  } catch {
    // Ignore storage read errors
  }
}

function schedulePersist(): void {
  if (typeof window === "undefined") return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      window.localStorage.setItem(getScopedStorageKey(), JSON.stringify(state));
    } catch {
      // Ignore quota / private browsing errors
    }
  }, 150);
}

export function clearMemoryClientCache(): void {
  state = createEmptyState();
  hydratedFromStorage = false;
  inFlight.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(getScopedStorageKey());
      window.localStorage.removeItem(STORAGE_KEY_BASE);
    } catch {
      // Ignore
    }
  }
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore
    }
  }
}

if (typeof window !== "undefined") {
  subscribeCacheClear(() => {
    state = createEmptyState();
    hydratedFromStorage = false;
    inFlight.clear();
  });
  subscribeCacheInvalidation((tags) => {
    if (tags.includes("all") || tags.includes("memory")) {
      clearMemoryClientCache();
    }
  });
}

function notify(): void {
  schedulePersist();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Keep subscribers isolated
    }
  }
}

export function hydrateMemoryCacheFromStorage(): void {
  const wasHydrated = hydratedFromStorage;
  hydrateFromStorage();
  if (!wasHydrated) {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Keep subscribers isolated
      }
    }
  }
}

export function getMemoryCacheSnapshot(): MemoryCacheState {
  return state;
}

export function subscribeMemoryCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function makeGraphKey(scope: string, focalId: string, includePast: boolean): string {
  return `${scope}:${focalId || ""}:${includePast ? "1" : "0"}`;
}

export function makeTimelineKey(domain: string, includeSuperseded: boolean): string {
  return `${domain || ""}:${includeSuperseded ? "1" : "0"}`;
}

export function saveGraphPositions(
  key: string,
  positions: Record<string, { x: number; y: number }>
): void {
  hydrateFromStorage();
  state = {
    ...state,
    graphPositions: {
      ...state.graphPositions,
      [key]: positions,
    },
  };
  schedulePersist();
}

export function getGraphPositions(
  key: string
): Record<string, { x: number; y: number }> | undefined {
  return state.graphPositions[key];
}

function dedupeSingleFlight<T>(key: string, runner: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = runner().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

export async function fetchOverview(force = false): Promise<MemoryOverviewPayload | null> {
  hydrateFromStorage();
  if (!force && state.overview && Date.now() - state.overviewAt < CACHE_TTL_MS) {
    return state.overview;
  }
  return dedupeSingleFlight("overview", async () => {
    const res = await fetch("/api/memory/overview");
    const json = await res.json();
    if (res.ok && json?.ok) {
      state = {
        ...state,
        overview: json.data,
        overviewAt: Date.now(),
      };
      notify();
      return json.data as MemoryOverviewPayload;
    }
    return state.overview;
  });
}

export async function fetchMemories(
  query = "",
  domain = "",
  force = false
): Promise<MemoryItem[]> {
  hydrateFromStorage();
  const isDefaultList = !query.trim() && !domain;
  if (
    isDefaultList &&
    !force &&
    state.memories &&
    Date.now() - state.memoriesAt < CACHE_TTL_MS
  ) {
    return state.memories;
  }
  const key = `memories:${query.trim()}:${domain}`;
  return dedupeSingleFlight(key, async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("search", query.trim());
    if (domain) params.set("domain", domain);
    const qs = params.toString();
    const res = await fetch(qs ? `/api/memory?${qs}` : "/api/memory");
    const json = await res.json();
    if (res.ok && json?.ok) {
      const items = (json.data?.memories || []) as MemoryItem[];
      if (isDefaultList) {
        state = {
          ...state,
          memories: items,
          memoriesAt: Date.now(),
        };
        notify();
      }
      return items;
    }
    return isDefaultList && state.memories ? state.memories : [];
  });
}

export async function fetchGraph(
  scope: "all" | "direct" | "extended",
  focalId = "",
  includePast = false,
  force = false
): Promise<MemoryGraphPayload | null> {
  hydrateFromStorage();
  const key = makeGraphKey(scope, focalId, includePast);
  const cached = state.graphs[key];
  const cachedAt = state.graphsAt[key] || 0;
  if (!force && cached && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cached;
  }
  return dedupeSingleFlight(`graph:${key}`, async () => {
    const params = new URLSearchParams();
    if (scope === "all") {
      params.set("mode", "all");
    } else {
      if (focalId) params.set("focalEntityId", focalId);
      params.set("hops", scope === "extended" ? "2" : "1");
    }
    params.set("includePast", String(includePast));
    const res = await fetch(`/api/memory/graph?${params.toString()}`);
    const json = await res.json();
    if (res.ok && json?.ok) {
      const payload = json.data as MemoryGraphPayload;
      state = {
        ...state,
        graphs: { ...state.graphs, [key]: payload },
        graphsAt: { ...state.graphsAt, [key]: Date.now() },
      };
      notify();
      return payload;
    }
    return cached || null;
  });
}

export async function fetchTimeline(
  domain = "",
  includeSuperseded = true,
  force = false
): Promise<MemoryTimelineEntry[]> {
  hydrateFromStorage();
  const key = makeTimelineKey(domain, includeSuperseded);
  const cached = state.timelines[key];
  const cachedAt = state.timelinesAt[key] || 0;
  if (!force && cached && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cached;
  }
  return dedupeSingleFlight(`timeline:${key}`, async () => {
    const params = new URLSearchParams();
    if (domain) params.set("domain", domain);
    params.set("includeSuperseded", String(includeSuperseded));
    params.set("limit", "100");
    const res = await fetch(`/api/memory/timeline?${params.toString()}`);
    const json = await res.json();
    if (res.ok && json?.ok) {
      const items = (json.data?.items || []) as MemoryTimelineEntry[];
      state = {
        ...state,
        timelines: { ...state.timelines, [key]: items },
        timelinesAt: { ...state.timelinesAt, [key]: Date.now() },
      };
      notify();
      return items;
    }
    return cached || [];
  });
}

export async function fetchReview(force = false): Promise<ReviewInboxPayload | null> {
  hydrateFromStorage();
  if (!force && state.review && Date.now() - state.reviewAt < CACHE_TTL_MS) {
    return state.review;
  }
  return dedupeSingleFlight("review", async () => {
    const res = await fetch("/api/memory/review");
    const json = await res.json();
    if (res.ok && json?.ok) {
      const payload = json.data as ReviewInboxPayload;
      state = {
        ...state,
        review: payload,
        reviewAt: Date.now(),
      };
      notify();
      return payload;
    }
    return state.review;
  });
}

export async function fetchDossier(
  entityId: string,
  force = false
): Promise<EntityDossierPayload | null> {
  hydrateFromStorage();
  const cached = state.dossiers[entityId];
  const cachedAt = state.dossiersAt[entityId] || 0;
  if (!force && cached && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cached;
  }
  return dedupeSingleFlight(`dossier:${entityId}`, async () => {
    const res = await fetch(`/api/memory/entities/${encodeURIComponent(entityId)}`);
    const json = await res.json();
    if (res.ok && json?.ok) {
      const payload = json.data as EntityDossierPayload;
      state = {
        ...state,
        dossiers: { ...state.dossiers, [entityId]: payload },
        dossiersAt: { ...state.dossiersAt, [entityId]: Date.now() },
      };
      notify();
      return payload;
    }
    return cached || null;
  });
}

export function prefetchDossier(entityId: string): void {
  if (!entityId) return;
  void fetchDossier(entityId, false).catch(() => {});
}

export function prefetchAllMemoryViews(): void {
  void Promise.allSettled([
    fetchOverview(false),
    fetchMemories("", "", false),
    fetchGraph("all", "", false, false),
    fetchTimeline("", true, false),
    fetchReview(false),
  ]);
}

function captureSnapshot(): MemoryCacheState {
  hydrateFromStorage();
  return state;
}

function restoreSnapshot(prev: MemoryCacheState): void {
  state = prev;
  notify();
}

export function optimisticApproveReviewMemory(
  memoryId: string,
  editedContent?: string
): () => void {
  const prev = captureSnapshot();
  const target = prev.review?.pendingMemories.find((m) => m.memoryId === memoryId);
  const nextPending = (prev.review?.pendingMemories || []).filter(
    (m) => m.memoryId !== memoryId
  );
  const verifiedItem: MemoryItem | null = target
    ? {
        ...target,
        content: editedContent ? editedContent : target.content,
        lifecycleStatus: "verified",
      }
    : null;

  const nextMemories =
    verifiedItem && prev.memories
      ? [verifiedItem, ...prev.memories.filter((m) => m.memoryId !== memoryId)]
      : prev.memories;

  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        quarantinedCount: Math.max(0, prev.overview.quarantinedCount - 1),
        reviewCount: Math.max(0, prev.overview.reviewCount - 1),
        stats: {
          ...prev.overview.stats,
          activeMemories: prev.overview.stats.activeMemories + (target ? 1 : 0),
        },
      }
    : null;

  state = {
    ...prev,
    review: prev.review
      ? { ...prev.review, pendingMemories: nextPending }
      : null,
    memories: nextMemories,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticDismissReviewMemory(memoryId: string): () => void {
  const prev = captureSnapshot();
  const nextPending = (prev.review?.pendingMemories || []).filter(
    (m) => m.memoryId !== memoryId
  );
  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        quarantinedCount: Math.max(0, prev.overview.quarantinedCount - 1),
        reviewCount: Math.max(0, prev.overview.reviewCount - 1),
      }
    : null;

  state = {
    ...prev,
    review: prev.review
      ? { ...prev.review, pendingMemories: nextPending }
      : null,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticResolveAmbiguousEntity(entityId: string): () => void {
  const prev = captureSnapshot();
  const nextAmbiguous = (prev.review?.ambiguousEntities || []).filter(
    (e) => e.entityId !== entityId
  );
  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        ambiguousEntityCount: Math.max(0, prev.overview.ambiguousEntityCount - 1),
        reviewCount: Math.max(0, prev.overview.reviewCount - 1),
      }
    : null;

  state = {
    ...prev,
    review: prev.review
      ? { ...prev.review, ambiguousEntities: nextAmbiguous }
      : null,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticAddMemory(tempItem: MemoryItem): () => void {
  const prev = captureSnapshot();
  const nextMemories = prev.memories ? [tempItem, ...prev.memories] : [tempItem];
  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        stats: {
          ...prev.overview.stats,
          activeMemories: prev.overview.stats.activeMemories + 1,
        },
        recentHighlights: [tempItem, ...prev.overview.recentHighlights].slice(0, 8),
      }
    : null;

  state = {
    ...prev,
    memories: nextMemories,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticUpdateMemory(updated: MemoryItem): () => void {
  const prev = captureSnapshot();
  const nextMemories = prev.memories
    ? updated.isArchived
      ? prev.memories.filter((m) => m.memoryId !== updated.memoryId)
      : prev.memories.map((m) => (m.memoryId === updated.memoryId ? updated : m))
    : null;

  const nextTimelines: Record<string, MemoryTimelineEntry[]> = {};
  for (const [k, list] of Object.entries(prev.timelines)) {
    nextTimelines[k] = list.map((entry) =>
      entry.kind === "memory" && entry.id === updated.memoryId
        ? {
            ...entry,
            title: updated.summary || entry.title,
            description: updated.content,
            lifecycleStatus: updated.lifecycleStatus,
          }
        : entry
    );
  }

  const nextDossiers: Record<string, EntityDossierPayload> = {};
  for (const [k, d] of Object.entries(prev.dossiers)) {
    nextDossiers[k] = {
      ...d,
      memories: updated.isArchived
        ? d.memories.filter((m) => m.memoryId !== updated.memoryId)
        : d.memories.map((m) => (m.memoryId === updated.memoryId ? updated : m)),
    };
  }

  const wasActiveInList = Boolean(
    prev.memories?.some((m) => m.memoryId === updated.memoryId && !m.isArchived)
  );
  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        stats: {
          ...prev.overview.stats,
          activeMemories:
            updated.isArchived && wasActiveInList
              ? Math.max(0, prev.overview.stats.activeMemories - 1)
              : prev.overview.stats.activeMemories,
        },
        recentHighlights: updated.isArchived
          ? prev.overview.recentHighlights.filter((m) => m.memoryId !== updated.memoryId)
          : prev.overview.recentHighlights.map((m) =>
              m.memoryId === updated.memoryId ? updated : m
            ),
      }
    : null;

  state = {
    ...prev,
    memories: nextMemories,
    timelines: nextTimelines,
    dossiers: nextDossiers,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticDeleteMemory(memoryId: string): () => void {
  const prev = captureSnapshot();
  const wasActive = Boolean(
    prev.memories?.some((m) => m.memoryId === memoryId && !m.isArchived)
  );
  const nextMemories = prev.memories
    ? prev.memories.filter((m) => m.memoryId !== memoryId)
    : null;

  const nextTimelines: Record<string, MemoryTimelineEntry[]> = {};
  for (const [k, list] of Object.entries(prev.timelines)) {
    nextTimelines[k] = list.filter(
      (entry) => !(entry.kind === "memory" && entry.id === memoryId)
    );
  }

  const nextDossiers: Record<string, EntityDossierPayload> = {};
  for (const [k, d] of Object.entries(prev.dossiers)) {
    nextDossiers[k] = {
      ...d,
      memories: d.memories.filter((m) => m.memoryId !== memoryId),
    };
  }

  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        stats: {
          ...prev.overview.stats,
          activeMemories: wasActive
            ? Math.max(0, prev.overview.stats.activeMemories - 1)
            : prev.overview.stats.activeMemories,
        },
        recentHighlights: prev.overview.recentHighlights.filter(
          (m) => m.memoryId !== memoryId
        ),
      }
    : null;

  state = {
    ...prev,
    memories: nextMemories,
    timelines: nextTimelines,
    dossiers: nextDossiers,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}

export function optimisticRemoveEntity(entityId: string): () => void {
  const prev = captureSnapshot();

  const nextGraphs: Record<string, MemoryGraphPayload> = {};
  for (const [k, g] of Object.entries(prev.graphs)) {
    nextGraphs[k] = {
      ...g,
      nodes: g.nodes.filter((n) => n.entityId !== entityId),
      edges: g.edges.filter(
        (e) => e.fromEntityId !== entityId && e.toEntityId !== entityId
      ),
      availableEntities: g.availableEntities.filter((e) => e.entityId !== entityId),
    };
  }

  const nextDossiers = { ...prev.dossiers };
  delete nextDossiers[entityId];

  const nextOverview = prev.overview
    ? {
        ...prev.overview,
        topPeople: prev.overview.topPeople.filter((p) => p.entityId !== entityId),
        topProjects: prev.overview.topProjects.filter((p) => p.entityId !== entityId),
      }
    : null;

  state = {
    ...prev,
    graphs: nextGraphs,
    dossiers: nextDossiers,
    overview: nextOverview,
  };
  notify();
  return () => restoreSnapshot(prev);
}
