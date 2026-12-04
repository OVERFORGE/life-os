"use client";

/**
 * clientCache.ts
 *
 * Unified, user-scoped two-tier client cache (in-memory Map + localStorage)
 * providing synchronous frame-0 reads, explicit per-domain TTLs, and
 * synchronous tag/prefix invalidation on mutations or reactive SSE events.
 */

export interface CacheTTLConfig {
  /** Freshness window in milliseconds (skip background refetch if within ttlMs). */
  ttlMs: number;
  /** Maximum age in milliseconds before cached data is evicted completely. */
  maxAgeMs: number;
}

export const CACHE_TTLS = {
  dashboard: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  world: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  assistant: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  surface: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  calendar: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  tasks: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  telemetry: { ttlMs: 180_000, maxAgeMs: 1_800_000 }, // 3m fresh / 30m max
  goals: { ttlMs: 300_000, maxAgeMs: 3_600_000 }, // 5m fresh / 60m max
  conversations: { ttlMs: 120_000, maxAgeMs: 86_400_000 }, // 2m fresh / 24h max
  memory: { ttlMs: 300_000, maxAgeMs: 3_600_000 }, // 5m fresh / 60m max
  settings: { ttlMs: 600_000, maxAgeMs: 86_400_000 }, // 10m fresh / 24h max
  sessions: { ttlMs: 30_000, maxAgeMs: 300_000 }, // 30s fresh / 5m max
  vitals: { ttlMs: 120_000, maxAgeMs: 1_800_000 }, // 2m fresh / 30m max
  activity: { ttlMs: 300_000, maxAgeMs: 3_600_000 }, // 5m fresh / 60m max
  gym: { ttlMs: 300_000, maxAgeMs: 7 * 86_400_000 }, // 5m fresh / 7d max
  nutrition: { ttlMs: 180_000, maxAgeMs: 7 * 86_400_000 }, // 3m fresh / 7d max
} as const satisfies Record<string, CacheTTLConfig>;

interface StoredEnvelope<T = unknown> {
  v: 1;
  data: T;
  cachedAt: number;
  ttlMs: number;
  maxAgeMs: number;
  tags: string[];
}

export interface CacheEntryResult<T> {
  data: T;
  cachedAt: number;
  isFresh: boolean;
}

const STORAGE_PREFIX = "lifeos_cache:v1:";
const LAST_USER_KEY = "lifeos_cache:last_user_id";
const MEMORY_CACHE_PREFIX = "lifeos_memory_cache_v1";
const OFFLINE_QUEUE_PREFIX = "lifeos_offline_queue:v1:";

const memoryMap = new Map<string, StoredEnvelope>();
const invalidationListeners = new Set<(tags: string[]) => void>();
const clearListeners = new Set<() => void>();

let activeUserId: string | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function getActiveCacheScope(): string {
  if (activeUserId) return activeUserId;
  if (!isBrowser()) return "anon";
  try {
    const saved = window.localStorage.getItem(LAST_USER_KEY);
    if (saved && saved.trim()) {
      activeUserId = saved.trim();
      return activeUserId;
    }
  } catch {
    // Ignore storage access errors
  }
  return "anon";
}

function buildStorageKey(logicalKey: string, scope = getActiveCacheScope()): string {
  return `${STORAGE_PREFIX}${scope}:${logicalKey}`;
}

function parseLogicalKey(storageKey: string, scope: string): string | null {
  const prefix = `${STORAGE_PREFIX}${scope}:`;
  if (!storageKey.startsWith(prefix)) return null;
  return storageKey.slice(prefix.length);
}

/**
 * Sets the active user scope. If switching from a different authenticated user,
 * evicts the previous user's local cache synchronously to prevent cross-account leakage.
 */
export function setActiveCacheUser(userId: string | null): void {
  const next = userId && userId.trim() ? userId.trim() : null;
  if (!next) return;

  const prev = activeUserId || (isBrowser() ? window.localStorage.getItem(LAST_USER_KEY) : null);
  if (prev && prev !== "anon" && prev !== next) {
    clearAllClientCache();
  }
  activeUserId = next;
  if (isBrowser()) {
    try {
      window.localStorage.setItem(LAST_USER_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }
}

export function getCacheEntry<T>(logicalKey: string): CacheEntryResult<T> | null {
  if (!isBrowser()) return null;
  const scope = getActiveCacheScope();
  const storageKey = buildStorageKey(logicalKey, scope);
  const now = Date.now();

  let env = memoryMap.get(storageKey) as StoredEnvelope<T> | undefined;
  if (!env) {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredEnvelope<T>;
      if (!parsed || parsed.v !== 1 || typeof parsed.cachedAt !== "number") {
        window.localStorage.removeItem(storageKey);
        return null;
      }
      env = parsed;
      memoryMap.set(storageKey, env);
    } catch {
      return null;
    }
  }

  const age = now - env.cachedAt;
  if (age > env.maxAgeMs) {
    memoryMap.delete(storageKey);
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
    return null;
  }

  return {
    data: env.data,
    cachedAt: env.cachedAt,
    isFresh: age < env.ttlMs,
  };
}

export function getCachedData<T>(logicalKey: string): T | null {
  return getCacheEntry<T>(logicalKey)?.data ?? null;
}

function evictOldestCacheEntries(count: number): void {
  if (!isBrowser()) return;
  const candidates: Array<{ key: string; cachedAt: number }> = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(STORAGE_PREFIX)) continue;
      let cachedAt = 0;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || "{}") as Partial<StoredEnvelope>;
        cachedAt = typeof parsed.cachedAt === "number" ? parsed.cachedAt : 0;
      } catch {
        cachedAt = 0;
      }
      candidates.push({ key: k, cachedAt });
    }
    candidates.sort((a, b) => a.cachedAt - b.cachedAt);
    for (const item of candidates.slice(0, count)) {
      memoryMap.delete(item.key);
      window.localStorage.removeItem(item.key);
    }
  } catch {
    // Ignore eviction errors
  }
}

export function setCacheEntry<T>(
  logicalKey: string,
  data: T,
  opts: { ttlMs: number; maxAgeMs: number; tags: string[] }
): void {
  if (!isBrowser() || data === undefined) return;
  const scope = getActiveCacheScope();
  const storageKey = buildStorageKey(logicalKey, scope);
  const env: StoredEnvelope<T> = {
    v: 1,
    data,
    cachedAt: Date.now(),
    ttlMs: opts.ttlMs,
    maxAgeMs: opts.maxAgeMs,
    tags: opts.tags,
  };
  memoryMap.set(storageKey, env);

  const serialized = JSON.stringify(env);
  try {
    window.localStorage.setItem(storageKey, serialized);
  } catch {
    // Likely QuotaExceededError — evict oldest entries and retry once
    evictOldestCacheEntries(8);
    try {
      window.localStorage.setItem(storageKey, serialized);
    } catch {
      // Memory map still retains the value for this session
    }
  }
}

export function removeCacheEntry(logicalKey: string): void {
  if (!isBrowser()) return;
  const scope = getActiveCacheScope();
  const storageKey = buildStorageKey(logicalKey, scope);
  memoryMap.delete(storageKey);
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore
  }
}

export function invalidateCacheByTags(tags: string[]): void {
  if (!isBrowser() || tags.length === 0) return;
  const tagSet = new Set(tags);
  const invalidateAll = tagSet.has("all");

  for (const [storageKey, env] of Array.from(memoryMap.entries())) {
    if (invalidateAll || env.tags.some((t) => tagSet.has(t))) {
      memoryMap.delete(storageKey);
    }
  }

  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(STORAGE_PREFIX)) continue;
      if (invalidateAll) {
        keysToDelete.push(k);
        continue;
      }
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || "{}") as Partial<StoredEnvelope>;
        if (Array.isArray(parsed.tags) && parsed.tags.some((t) => tagSet.has(t))) {
          keysToDelete.push(k);
        }
      } catch {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage iteration errors
  }

  for (const listener of invalidationListeners) {
    try {
      listener(tags);
    } catch {
      // Keep listeners isolated
    }
  }
}

export function invalidateCacheByPrefix(prefix: string): void {
  if (!isBrowser() || !prefix) return;
  const scope = getActiveCacheScope();
  const fullPrefix = `${STORAGE_PREFIX}${scope}:${prefix}`;

  for (const storageKey of Array.from(memoryMap.keys())) {
    if (storageKey.startsWith(fullPrefix)) {
      memoryMap.delete(storageKey);
    }
  }

  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(fullPrefix)) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore
  }
}

export function clearAllClientCache(): void {
  memoryMap.clear();
  if (isBrowser()) {
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (
          k &&
          (k.startsWith(STORAGE_PREFIX) ||
            k.startsWith(MEMORY_CACHE_PREFIX) ||
            k.startsWith(OFFLINE_QUEUE_PREFIX) ||
            k === "lifeos_active_conversation_id")
        ) {
          keysToDelete.push(k);
        }
      }
      for (const k of keysToDelete) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // Ignore
    }
  }

  for (const listener of clearListeners) {
    try {
      listener();
    } catch {
      // Ignore
    }
  }
}

export function getClientCacheStats(): { entryCount: number; estimatedBytes: number } {
  if (!isBrowser()) return { entryCount: 0, estimatedBytes: 0 };
  let entryCount = 0;
  let estimatedBytes = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || (!k.startsWith(STORAGE_PREFIX) && !k.startsWith(MEMORY_CACHE_PREFIX))) {
        continue;
      }
      entryCount++;
      const val = window.localStorage.getItem(k) || "";
      estimatedBytes += (k.length + val.length) * 2;
    }
  } catch {
    // Ignore
  }
  return { entryCount, estimatedBytes };
}

export function listCachedKeysForScope(): string[] {
  if (!isBrowser()) return [];
  const scope = getActiveCacheScope();
  const out: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      const logical = parseLogicalKey(k, scope);
      if (logical) out.push(logical);
    }
  } catch {
    // Ignore
  }
  return out;
}

export function subscribeCacheInvalidation(listener: (tags: string[]) => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export function subscribeCacheClear(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}
