/**
 * useLifeOSReactiveStream.ts
 * 
 * LifeOS Step 3 V2.2 — Application Delivery Integration
 * React hook connecting UI components to reactive stream invalidations,
 * multi-tab Web Locks leader election, and selective SWR cache rehydration.
 */

"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  TabSyncCoordinator,
  TabRole,
} from "../services/TabSyncCoordinator";

export type SWRMutateFn = (
  filter: (key: any) => boolean,
  data?: any,
  opts?: { revalidate?: boolean }
) => Promise<any> | void;

// Safe SWR revalidation caller (falls back to global/custom mutate or CustomEvent)
function invokeSafeMutate(
  filter: (key: any) => boolean,
  customMutate?: SWRMutateFn
): void {
  if (customMutate) {
    customMutate(filter, undefined, { revalidate: true });
    return;
  }
  if (typeof window !== "undefined") {
    const win = window as any;
    if (typeof win.__swrMutate === "function") {
      win.__swrMutate(filter, undefined, { revalidate: true });
    }
  }
}

export interface ReactiveStreamState {
  role: TabRole;
  isConnected: boolean;
  isDegraded: boolean;
  lastDeliverySeq: number;
  lastInvalidationAt: Date | null;
}

export function useLifeOSReactiveStream(options?: {
  endpoint?: string;
  userId?: string;
  enabled?: boolean;
  onInvalidateTags?: (tags: string[]) => void;
  onProjectionSync?: (projection: any) => void;
  customMutate?: SWRMutateFn;
}) {
  const endpoint = options?.endpoint || "/api/surface/events";
  const sseEnabled =
    (options?.enabled ?? true) && process.env.NEXT_PUBLIC_ENABLE_SSE !== "false";
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const streamUserIdRef = useRef<string | null>(options?.userId ?? null);
  if (options?.userId !== undefined) {
    streamUserIdRef.current = options.userId;
  }

  const [state, setState] = useState<ReactiveStreamState>({
    role: "FOLLOWER",
    isConnected: false,
    isDegraded: false,
    lastDeliverySeq: 0,
    lastInvalidationAt: null,
  });

  const eventSourceRef = useRef<EventSource | null>(null);
  const coordinatorRef = useRef<TabSyncCoordinator | null>(null);

  const handleInvalidation = useCallback(
    (tags: string[], deliverySeq: number) => {
      setState((prev) => ({
        ...prev,
        lastDeliverySeq: Math.max(prev.lastDeliverySeq, deliverySeq),
        lastInvalidationAt: new Date(),
      }));

      // Trigger SWR rehydration for each matching tag
      for (const tag of tags) {
        invokeSafeMutate(
          (key: any) => {
            if (typeof key === "string" && key.includes(tag)) return true;
            if (Array.isArray(key) && key.includes(tag)) return true;
            return false;
          },
          optionsRef.current?.customMutate
        );
      }

      // Also dispatch DOM event for broader cache listening
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("lifeos:invalidate", {
            detail: {
              tags,
              deliverySeq,
              userId: optionsRef.current?.userId ?? streamUserIdRef.current,
            },
          })
        );
      }

      optionsRef.current?.onInvalidateTags?.(tags);
    },
    []
  );

  const handleResyncRequired = useCallback(() => {
    // Full snapshot rehydration: revalidate all active SWR queries
    invokeSafeMutate(() => true, optionsRef.current?.customMutate);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("lifeos:resync_required"));
    }
  }, []);

  const openLeaderStream = useCallback(() => {
    if (typeof window === "undefined" || !sseEnabled) return;

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    try {
      const es = new EventSource(endpoint);
      eventSourceRef.current = es;

      es.onopen = () => {
        setState((prev) => ({
          ...prev,
          isConnected: true,
          isDegraded: false,
        }));
      };

      es.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === "INVALIDATE" && Array.isArray(payload.tags)) {
            const seq = payload.deliverySeq || 0;
            coordinatorRef.current?.broadcastInvalidation(payload.tags, seq);
          }
        } catch {
          // Ignore comments or keep-alive pings
        }
      };

      es.addEventListener("projection_sync", (event: any) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.projection) {
            optionsRef.current?.onProjectionSync?.(payload.projection);
            if (typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("lifeos:projection_sync", {
                  detail: { projection: payload.projection },
                })
              );
            }
          }
        } catch {}
      });

      es.addEventListener("system.resync_required", () => {
        coordinatorRef.current?.broadcastResync();
      });

      es.addEventListener("system.connected", (event: any) => {
        try {
          const payload = JSON.parse(event.data);
          if (typeof payload?.userId === "string" && payload.userId.length > 0) {
            streamUserIdRef.current = payload.userId;
          }
        } catch {}
      });

      es.onerror = () => {
        setState((prev) => ({ ...prev, isConnected: false }));
      };
    } catch (err) {
      console.warn("[useLifeOSReactiveStream] Failed to open EventSource:", err);
    }
  }, [endpoint, sseEnabled]);

  useEffect(() => {
    if (!sseEnabled) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      setState((prev) => (prev.isConnected ? { ...prev, isConnected: false } : prev));
      return;
    }

    const coordinator = TabSyncCoordinator.getInstance();
    coordinatorRef.current = coordinator;

    const unInvalidate = coordinator.onInvalidation((tags, seq) => {
      handleInvalidation(tags, seq);
    });

    const unResync = coordinator.onResync(() => {
      handleResyncRequired();
    });

    coordinator.initialize({
      onLeaderElected: () => {
        setState((prev) => ({ ...prev, role: "LEADER", isDegraded: false }));
        openLeaderStream();
      },
      onFollowerDegraded: () => {
        setState((prev) => ({ ...prev, role: "DEGRADED_FOLLOWER", isDegraded: true }));
      },
    });

    const currentRole = coordinator.getRole();
    const currentDegraded = coordinator.isDegraded();
    setState((prev) => {
      if (prev.role === currentRole && prev.isDegraded === currentDegraded) return prev;
      return {
        ...prev,
        role: currentRole,
        isDegraded: currentDegraded,
      };
    });

    // Follower Degraded Mode: Rehydrate on tab focus if degraded
    const onFocus = () => {
      if (coordinator.isDegraded()) {
        handleResyncRequired();
      }
    };
    window.addEventListener("focus", onFocus);

    return () => {
      unInvalidate();
      unResync();
      window.removeEventListener("focus", onFocus);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [endpoint, sseEnabled, openLeaderStream, handleInvalidation, handleResyncRequired]);

  return state;
}
