"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import type {
  IInteractionSurfaceProjection,
  ISurfaceActionEnvelope,
  IKernelExecutionResult,
  SurfaceActionType,
} from "@life-os/execution-kernel";
import { useSession } from "next-auth/react";
import { broadcastStateChange, updateTrayStatus } from "@/lib/desktopBridge";
import { TabSyncCoordinator } from "@/features/runtime/services/TabSyncCoordinator";

function computeClientActionIdempotencyKey(
  userId: string,
  actionType: SurfaceActionType,
  entityId: string,
  seed: string
): string {
  const bucket = Math.floor(Date.now() / 10_000);
  const raw = `${userId}:${actionType}:${entityId}:${seed}:${bucket}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = (hash << 5) - hash + raw.charCodeAt(i);
    hash |= 0;
  }
  return `idemp_web_${Math.abs(hash).toString(16)}_${bucket.toString(36)}`;
}

interface SessionUserWithId {
  id?: string;
  name?: string | null;
  email?: string | null;
}

export type SurfaceSyncStatus = "IDLE" | "SYNCING" | "RECONCILING" | "OFFLINE";

export function useInteractionSurface() {
  const { data: session, status } = useSession();
  const user = session?.user as SessionUserWithId | undefined;
  const isAuthenticated = status === "authenticated" && Boolean(user?.id);
  const userId = user?.id || "usr_web_client";
  const lastHydratedAtRef = useRef<number>(0);

  const [projection, setProjection] = useState<IInteractionSurfaceProjection | null>(null);
  const [syncStatus, setSyncStatus] = useState<SurfaceSyncStatus>("IDLE");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Sync state to native Desktop System Tray if running under desktop runtime
  useEffect(() => {
    if (projection?.activeExecution) {
      const exec = projection.activeExecution;
      const remainingMins = Math.max(0, Math.ceil(exec.remainingSeconds / 60));
      updateTrayStatus({
        title: exec.title,
        tooltip:
          exec.status === "PAUSED"
            ? `LifeOS — Paused: ${exec.title}`
            : `LifeOS — Active: ${exec.title} (${remainingMins}m left)`,
      });
    } else {
      updateTrayStatus({
        title: "LifeOS",
        tooltip: "LifeOS: Calm",
      });
    }
  }, [projection]);

  // 1. Authoritative Hydration (replaces duplicate EventSource stream)
  const hydrate = useCallback(async () => {
    if (!isAuthenticated) return;
    lastHydratedAtRef.current = Date.now();
    try {
      setSyncStatus("SYNCING");
      const res = await fetch("/api/surface/state", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json?.data) {
          setProjection(json.data);
          setErrorMessage(null);
        }
        setSyncStatus("IDLE");
      } else if (res.status === 401) {
        setSyncStatus("IDLE");
      } else {
        setSyncStatus("OFFLINE");
      }
    } catch (err) {
      console.warn("[useInteractionSurface] Hydration failed:", err);
      setSyncStatus("OFFLINE");
    }
  }, [isAuthenticated]);

  // 2. Subscribe to shared reactive invalidations + visibility-aware fallback poll
  useEffect(() => {
    if (!isAuthenticated) return;

    queueMicrotask(() => {
      void hydrate();
    });

    const onInvalidate = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      const tags: string[] = Array.isArray(detail?.tags) ? detail.tags : [];
      if (
        tags.length === 0 ||
        tags.includes("surface") ||
        tags.includes("tasks") ||
        tags.includes("dashboard") ||
        tags.includes("all")
      ) {
        void hydrate();
      }
    };

    const onProjectionSync = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (detail?.projection) {
        setProjection(detail.projection);
        setSyncStatus("IDLE");
      }
    };

    const onFocus = () => {
      if (Date.now() - lastHydratedAtRef.current < 15_000) return;
      void hydrate();
    };

    window.addEventListener("lifeos:invalidate", onInvalidate);
    window.addEventListener("lifeos:projection_sync", onProjectionSync);
    window.addEventListener("focus", onFocus);

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void hydrate();
    }, 180_000);

    return () => {
      window.removeEventListener("lifeos:invalidate", onInvalidate);
      window.removeEventListener("lifeos:projection_sync", onProjectionSync);
      window.removeEventListener("focus", onFocus);
      clearInterval(timer);
    };
  }, [hydrate, isAuthenticated]);

  // 3. Dispatch Action through Sovereign Kernel Gateway
  const dispatchAction = useCallback(
    async <T extends SurfaceActionType>(
      actionType: T,
      entityId: string,
      payload: ISurfaceActionEnvelope<T>["payload"]
    ): Promise<IKernelExecutionResult | null> => {
      if (!projection) return null;

      setSyncStatus("SYNCING");
      setErrorMessage(null);

      const seed =
        projection.activeExecution?.idempotencySeed ||
        entityId ||
        "surface";

      const idempotencyKey = computeClientActionIdempotencyKey(
        userId,
        actionType,
        entityId,
        seed
      );

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setSyncStatus("OFFLINE");
        setErrorMessage("Offline: LifeOS is in read-only mode to prevent state conflict.");
        return null;
      }

      const envelope: ISurfaceActionEnvelope<T> = {
        sourceSurface: "WEB_STICKY_BAR",
        actionType,
        entityId,
        timestampMs: Date.now(),
        idempotencyKey,
        observedProjectionVersion: projection.projectionVersion,
        payload,
        clientSessionToken: "web_session",
      };

      try {
        const res = await fetch("/api/kernel/dispatch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-timezone": Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          },
          body: JSON.stringify(envelope),
        });

        if (res.ok) {
          const json = await res.json();
          const result: IKernelExecutionResult = json?.data;

          if (result?.reprojection) {
            setProjection(result.reprojection);
          }

          if (result?.outcome === "RECONCILIATION_REQUIRED") {
            setSyncStatus("RECONCILING");
            setErrorMessage(result.errorMessage || "Reconciliation required");
          } else {
            setSyncStatus("IDLE");
            const tags = ["surface", "tasks", "dashboard"];
            TabSyncCoordinator.getInstance().broadcastInvalidation(tags, Date.now());
            void broadcastStateChange({ tags, deliverySeq: Date.now() });
          }

          return result;
        } else {
          setSyncStatus("OFFLINE");
          setErrorMessage(`Dispatch failed with HTTP ${res.status}`);
          return null;
        }
      } catch (err: unknown) {
        console.error("[useInteractionSurface] Dispatch network error:", err);
        setSyncStatus("OFFLINE");
        const message = err instanceof Error ? err.message : "Network offline";
        setErrorMessage(message);
        return null;
      }
    },
    [projection, userId]
  );

  return {
    projection,
    syncStatus,
    errorMessage,
    refresh: hydrate,
    dispatchAction,
    startExecution: (entityId: string, plannedDurationMinutes?: number) =>
      dispatchAction("start_execution", entityId, {
        startedAtMs: Date.now(),
        plannedDurationMinutes,
      }),
    completeTask: (entityId: string, completionNote?: string) =>
      dispatchAction("complete_task", entityId, {
        completedAtMs: Date.now(),
        completionNote,
      }),
    deferExecution: (entityId: string, deferMinutes: number = 15, mode?: "extend" | "defer") =>
      dispatchAction("defer_execution", entityId, {
        deferMinutes,
        mode,
        reason: `Deferred ${deferMinutes}m from web bar`,
      } as any),
    pauseExecution: (entityId: string) =>
      dispatchAction("pause_execution", entityId, {
        pausedAtMs: Date.now(),
      }),
    resumeExecution: (entityId: string) =>
      dispatchAction("resume_execution", entityId, {
        resumedAtMs: Date.now(),
      }),
    cancelExecution: (entityId: string, reason?: string) =>
      dispatchAction("cancel_execution", entityId, {
        cancelledAtMs: Date.now(),
        reason,
      }),
    compensateLastAction: (undoToken: string) =>
      dispatchAction("compensate_last_action", undoToken, {
        undoToken,
        compensatedAtMs: Date.now(),
      }),
  };
}
