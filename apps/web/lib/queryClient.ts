import { QueryClient } from "@tanstack/react-query";
import {
  CACHE_TTLS,
  getCacheEntry,
  setCacheEntry,
} from "./clientCache";
import { queryKeys } from "./queryKeys";

let clientInstance: QueryClient | null = null;
const attachedClients = new WeakSet<QueryClient>();

interface CacheMeta {
  cacheKey: string;
  ttlMs: number;
  maxAgeMs: number;
  tags: string[];
}

export function queryKeyToCacheMeta(queryKey: readonly unknown[]): CacheMeta | null {
  if (!Array.isArray(queryKey) || queryKey.length === 0) return null;

  if (queryKey[0] === "telemetry" && queryKey[1] === "energy-history" && typeof queryKey[2] === "string") {
    return {
      cacheKey: `telemetry:energy-history:v2:${queryKey[2]}`,
      ...CACHE_TTLS.telemetry,
      tags: ["telemetry", "dashboard", "world", "daily-log"],
    };
  }

  if (queryKey[0] === "tasks" && queryKey[1] === "today-focus") {
    return {
      cacheKey: "tasks:today-focus",
      ...CACHE_TTLS.tasks,
      tags: ["tasks", "dashboard", "surface"],
    };
  }

  if (queryKey[0] !== "lifeos") return null;
  const domain = queryKey[1];

  switch (domain) {
    case "dashboard":
      return {
        cacheKey: "query:dashboard",
        ...CACHE_TTLS.dashboard,
        tags: ["dashboard", "surface"],
      };
    case "tasks":
      return {
        cacheKey: "query:tasks",
        ...CACHE_TTLS.tasks,
        tags: ["tasks", "dashboard", "calendar", "surface"],
      };
    case "world":
      return {
        cacheKey: "query:world",
        ...CACHE_TTLS.world,
        tags: ["world", "dashboard"],
      };
    case "assistant":
      return {
        cacheKey: "query:assistant",
        ...CACHE_TTLS.assistant,
        tags: ["assistant", "dashboard"],
      };
    case "goals":
      return {
        cacheKey: "goals:list",
        ...CACHE_TTLS.goals,
        tags: ["goals", "dashboard", "world"],
      };
    case "settings":
      return {
        cacheKey: "query:settings",
        ...CACHE_TTLS.settings,
        tags: ["settings"],
      };
    default:
      return null;
  }
}

const HYDRATABLE_KEYS: Array<readonly unknown[]> = [
  queryKeys.dashboard(),
  queryKeys.tasks(),
  queryKeys.world(),
  queryKeys.assistant(),
  queryKeys.goals(),
  queryKeys.settings(),
  queryKeys.todayFocus(),
  queryKeys.energyHistory("1d"),
  queryKeys.energyHistory("2d"),
  queryKeys.energyHistory("7d"),
  queryKeys.energyHistory("14d"),
];

/**
 * Hydrates known TanStack Query caches from persistent localStorage cache
 * and subscribes to query updates so successful fetches write through synchronously.
 */
export function attachQueryCachePersistence(queryClient: QueryClient): void {
  if (typeof window === "undefined") return;

  // Hydrate immediately (supports re-hydration if user scope changed)
  for (const key of HYDRATABLE_KEYS) {
    const meta = queryKeyToCacheMeta(key);
    if (!meta) continue;
    const entry = getCacheEntry(meta.cacheKey);
    if (entry && entry.data !== undefined) {
      const existing = queryClient.getQueryData(key);
      if (existing === undefined) {
        queryClient.setQueryData(key, entry.data, { updatedAt: entry.cachedAt });
      }
    }
  }

  if (attachedClients.has(queryClient)) return;
  attachedClients.add(queryClient);

  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action?.type !== "success") return;
    const query = event.query;
    if (query.state.status !== "success" || query.state.data === undefined) return;
    const meta = queryKeyToCacheMeta(query.queryKey);
    if (!meta) return;
    setCacheEntry(meta.cacheKey, query.state.data, {
      ttlMs: meta.ttlMs,
      maxAgeMs: meta.maxAgeMs,
      tags: meta.tags,
    });
  });
}

export function getQueryClient(): QueryClient {
  if (typeof window === "undefined") {
    return createQueryClient();
  }
  if (!clientInstance) {
    clientInstance = createQueryClient();
    attachQueryCachePersistence(clientInstance);
  }
  return clientInstance;
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 120_000, // 2 minutes fresh
        gcTime: 30 * 60_000, // 30 minutes in memory
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}
