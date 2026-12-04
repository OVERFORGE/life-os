"use client";

/**
 * offlineSyncQueue.ts
 *
 * User-scoped, localStorage-backed offline mutation queue for Gym, Nutrition,
 * and Vitals. Mutations executed while offline (or on network failure) are
 * persisted locally, coalesced by key where appropriate, and replayed FIFO
 * when connectivity returns.
 */

import { getActiveCacheScope, invalidateCacheByTags } from "./clientCache";

export type OfflineDomain = "gym" | "nutrition" | "vitals";

export interface QueuedOfflineMutation {
  id: string;
  domain: OfflineDomain;
  endpoint: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  coalesceKey?: string;
  invalidateTags: string[];
  createdAt: number;
  meta?: Record<string, unknown>;
}

const QUEUE_PREFIX = "lifeos_offline_queue:v1:";
const queueListeners = new Set<() => void>();
let activeFlushPromise: Promise<{ synced: number; remaining: number }> | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function getQueueStorageKey(): string {
  return `${QUEUE_PREFIX}${getActiveCacheScope()}`;
}

function notifyQueueListeners(): void {
  for (const listener of queueListeners) {
    try {
      listener();
    } catch {
      // Keep listeners isolated
    }
  }
}

function writeOfflineQueue(items: QueuedOfflineMutation[]): void {
  if (!isBrowser()) return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(getQueueStorageKey());
    } else {
      window.localStorage.setItem(getQueueStorageKey(), JSON.stringify(items));
    }
  } catch {
    // Ignore storage write errors
  }
  notifyQueueListeners();
}

export function getOfflineQueue(): QueuedOfflineMutation[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(getQueueStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getPendingOfflineCount(domain?: OfflineDomain): number {
  const queue = getOfflineQueue();
  if (!domain) return queue.length;
  return queue.filter((q) => q.domain === domain).length;
}

export function subscribeOfflineQueue(listener: () => void): () => void {
  queueListeners.add(listener);
  return () => {
    queueListeners.delete(listener);
  };
}

export function enqueueOfflineMutation(
  item: Omit<QueuedOfflineMutation, "id" | "createdAt">
): QueuedOfflineMutation {
  const entry: QueuedOfflineMutation = {
    ...item,
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };

  const current = getOfflineQueue();
  if (entry.coalesceKey) {
    const idx = current.findIndex((q) => q.coalesceKey === entry.coalesceKey);
    if (idx !== -1) {
      current[idx] = entry;
      writeOfflineQueue(current);
      return entry;
    }
  }

  writeOfflineQueue([...current, entry]);
  return entry;
}

export async function flushOfflineQueue(): Promise<{ synced: number; remaining: number }> {
  if (!isBrowser()) return { synced: 0, remaining: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { synced: 0, remaining: getOfflineQueue().length };
  }
  if (activeFlushPromise) return activeFlushPromise;

  activeFlushPromise = (async () => {
    let queue = getOfflineQueue();
    if (queue.length === 0) return { synced: 0, remaining: 0 };

    let synced = 0;
    const syncedTags = new Set<string>();

    while (queue.length > 0) {
      if (typeof navigator !== "undefined" && !navigator.onLine) break;
      const head = queue[0];
      try {
        const res = await fetch(head.endpoint, {
          method: head.method,
          headers:
            head.body !== undefined ? { "Content-Type": "application/json" } : undefined,
          body: head.body !== undefined ? JSON.stringify(head.body) : undefined,
        });

        if (res.ok || (head.method === "DELETE" && res.status === 404)) {
          queue = queue.slice(1);
          writeOfflineQueue(queue);
          synced++;
          for (const t of head.invalidateTags || []) syncedTags.add(t);
        } else if (res.status >= 400 && res.status < 500) {
          // Permanent client validation error; drop so queue does not wedge forever
          queue = queue.slice(1);
          writeOfflineQueue(queue);
        } else {
          // 5xx server error: stop and retry later
          break;
        }
      } catch {
        // Network still unreachable: stop flushing and keep remaining items
        break;
      }
    }

    if (synced > 0) {
      if (syncedTags.size > 0) {
        invalidateCacheByTags(Array.from(syncedTags));
      }
      try {
        window.dispatchEvent(
          new CustomEvent("lifeos:offline-synced", {
            detail: { synced, remaining: queue.length },
          })
        );
      } catch {
        // Ignore
      }
    }

    return { synced, remaining: queue.length };
  })().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}

export async function submitWithOfflineFallback<T = any>(opts: {
  domain: OfflineDomain;
  endpoint: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  coalesceKey?: string;
  invalidateTags: string[];
  meta?: Record<string, unknown>;
}): Promise<{ ok: boolean; queuedOffline: boolean; data?: T; error?: string }> {
  const isOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  if (isOffline) {
    enqueueOfflineMutation({
      domain: opts.domain,
      endpoint: opts.endpoint,
      method: opts.method,
      body: opts.body,
      coalesceKey: opts.coalesceKey,
      invalidateTags: opts.invalidateTags,
      meta: opts.meta,
    });
    invalidateCacheByTags(opts.invalidateTags);
    return { ok: true, queuedOffline: true };
  }

  try {
    const res = await fetch(opts.endpoint, {
      method: opts.method,
      headers:
        opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    if (res.ok) {
      let data: T | undefined;
      try {
        data = (await res.json()) as T;
      } catch {
        data = undefined;
      }
      invalidateCacheByTags(opts.invalidateTags);
      return { ok: true, queuedOffline: false, data };
    }

    if (res.status >= 500) {
      enqueueOfflineMutation({
        domain: opts.domain,
        endpoint: opts.endpoint,
        method: opts.method,
        body: opts.body,
        coalesceKey: opts.coalesceKey,
        invalidateTags: opts.invalidateTags,
        meta: opts.meta,
      });
      invalidateCacheByTags(opts.invalidateTags);
      return { ok: true, queuedOffline: true };
    }

    let errMsg = `Request failed (${res.status})`;
    try {
      const errJson = await res.json();
      errMsg = errJson?.error || errJson?.message || errMsg;
    } catch {
      // Ignore parse error
    }
    return { ok: false, queuedOffline: false, error: errMsg };
  } catch {
    enqueueOfflineMutation({
      domain: opts.domain,
      endpoint: opts.endpoint,
      method: opts.method,
      body: opts.body,
      coalesceKey: opts.coalesceKey,
      invalidateTags: opts.invalidateTags,
      meta: opts.meta,
    });
    invalidateCacheByTags(opts.invalidateTags);
    return { ok: true, queuedOffline: true };
  }
}
