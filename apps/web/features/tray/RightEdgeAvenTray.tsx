"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertCircle,
  Check,
  Clock,
  Moon,
  Play,
  Sparkles,
  Sun,
  X,
  Zap,
} from "lucide-react";
import {
  broadcastStateChange,
  setTrayNudgeVisible,
  subscribeStateChanged,
  subscribeSystemWakeCheck,
} from "@/lib/desktopBridge";
import { TabSyncCoordinator } from "@/features/runtime/services/TabSyncCoordinator";
import { invalidateCacheByTags } from "@/lib/clientCache";
import type { TrayPromptItem } from "@/app/api/tray/pending/route";

type LocalFeedbackPrompt = {
  kind: "POST_TASK_EFFORT_FEEDBACK";
  id: string;
  taskId: string;
  taskTitle: string;
};

type ActiveTrayPrompt = (TrayPromptItem | LocalFeedbackPrompt) & {
  isPreview?: boolean;
};

type DevPreviewKind = "ENERGY_STRESS_PULSE" | "MORNING_WAKE_CHECKIN" | "EOD_REFLECTION";

interface ScaleOption {
  value: number;
  label: string;
}

const SLEEP_HOURS_OPTIONS = [5, 6, 7, 8, 9];

const SLEEP_QUALITY_OPTIONS: ScaleOption[] = [
  { value: 1, label: "Rough" },
  { value: 2, label: "Light" },
  { value: 3, label: "Okay" },
  { value: 4, label: "Good" },
  { value: 5, label: "Deep" },
];

const ENERGY_OPTIONS: ScaleOption[] = [
  { value: 1, label: "Drained" },
  { value: 2, label: "Low" },
  { value: 3, label: "Steady" },
  { value: 4, label: "Sharp" },
  { value: 5, label: "Peak" },
];

const STRESS_OPTIONS: ScaleOption[] = [
  { value: 1, label: "Calm" },
  { value: 2, label: "Easy" },
  { value: 3, label: "Tense" },
  { value: 4, label: "Heavy" },
  { value: 5, label: "Maxed" },
];

const TASK_DRAIN_OPTIONS: ScaleOption[] = [
  { value: 1, label: "Light" },
  { value: 2, label: "Easy" },
  { value: 3, label: "Solid" },
  { value: 4, label: "Hard" },
  { value: 5, label: "Heavy" },
];

const EOD_MOOD_OPTIONS: ScaleOption[] = [
  { value: 1, label: "Low" },
  { value: 2, label: "Flat" },
  { value: 3, label: "Okay" },
  { value: 4, label: "Good" },
  { value: 5, label: "Great" },
];

function notifyCrossWindowSync(
  tags: string[],
  extraEvent?: string,
  extraData?: unknown
) {
  const seq = Date.now();
  invalidateCacheByTags(tags);
  try {
    TabSyncCoordinator.getInstance().broadcastInvalidation(tags, seq);
  } catch {}
  void broadcastStateChange({
    tags,
    deliverySeq: seq,
    event: extraEvent,
    data: extraData,
  });
}

function broadcastPreviewCleared(kind?: string) {
  void broadcastStateChange({
    tags: [],
    deliverySeq: Date.now(),
    event: "lifeos:dev-tray-preview-cleared",
    data: { kind: kind || null },
  });
  try {
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      const ch = new BroadcastChannel("lifeos_dev_preview");
      ch.postMessage({ type: "lifeos:dev-tray-preview-cleared", kind: kind || null });
      ch.close();
    }
  } catch {}
}

export interface RightEdgeAvenTrayProps {
  inlinePreviewKind?: DevPreviewKind | null;
  onDismissInlinePreview?: () => void;
}

export function RightEdgeAvenTray({
  inlinePreviewKind,
  onDismissInlinePreview,
}: RightEdgeAvenTrayProps = {}) {
  const [prompt, setPrompt] = useState<ActiveTrayPrompt | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dismissedUntil, setDismissedUntil] = useState<Record<string, number>>({});

  // Morning wake state
  const [sleepHours, setSleepHours] = useState<number>(7);
  const [sleepManuallyAdjusted, setSleepManuallyAdjusted] = useState(false);
  const [showSleepAdjust, setShowSleepAdjust] = useState(false);
  const [sleepQuality, setSleepQuality] = useState<number | null>(null);
  const [morningEnergy, setMorningEnergy] = useState<number | null>(null);

  // Energy & Stress pulse state
  const [pulseEnergy, setPulseEnergy] = useState<number | null>(null);
  const [pulseStress, setPulseStress] = useState<number | null>(null);

  // Post-task effort feedback state
  const [taskDifficulty, setTaskDifficulty] = useState<number | null>(null);
  const [postTaskEnergy, setPostTaskEnergy] = useState<number | null>(null);

  // EOD reflection state
  const [eodEnergy, setEodEnergy] = useState<number | null>(null);
  const [eodMood, setEodMood] = useState<number | null>(null);
  const [eodStrain, setEodStrain] = useState<number | null>(null);

  const cardRef = useRef<HTMLDivElement>(null);
  const nextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedRef = useRef<Record<string, number>>({});
  const devPreviewRef = useRef<DevPreviewKind | null>(null);
  dismissedRef.current = dismissedUntil;

  const resetFormInputs = useCallback(() => {
    setSleepQuality(null);
    setMorningEnergy(null);
    setPulseEnergy(null);
    setPulseStress(null);
    setTaskDifficulty(null);
    setPostTaskEnergy(null);
    setEodEnergy(null);
    setEodMood(null);
    setEodStrain(null);
    setErrorMsg(null);
  }, []);

  const hideTrayCleanly = useCallback(() => {
    setPrompt(null);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      void setTrayNudgeVisible(false);
    }, 220);
  }, []);

  const dismissPreview = useCallback(
    (kind?: string) => {
      devPreviewRef.current = null;
      hideTrayCleanly();
      broadcastPreviewCleared(kind);
      onDismissInlinePreview?.();
    },
    [hideTrayCleanly, onDismissInlinePreview]
  );

  const fetchPending = useCallback(async () => {
    if (devPreviewRef.current !== null) return;

    if (nextTimerRef.current) {
      clearTimeout(nextTimerRef.current);
      nextTimerRef.current = null;
    }

    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await fetch("/api/tray/pending", {
        cache: "no-store",
        headers: { "x-timezone": tz },
      });
      if (devPreviewRef.current !== null) return;
      if (!res.ok) {
        if (res.status === 401) {
          hideTrayCleanly();
        }
        return;
      }

      const data = await res.json();
      if (devPreviewRef.current !== null) return;

      const candidate: TrayPromptItem | null = data?.activePrompt ?? null;
      const now = Date.now();

      if (candidate) {
        let alreadyCompletedWake = false;
        if (candidate.kind === "MORNING_WAKE_CHECKIN") {
          try {
            alreadyCompletedWake =
              localStorage.getItem("lifeos_last_wake_checkin_date") === candidate.date;
          } catch {}
        }
        const until = dismissedRef.current[candidate.id] || 0;
        if (until > now || alreadyCompletedWake) {
          hideTrayCleanly();
        } else {
          if (hideTimerRef.current) {
            clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
          setPrompt((prev) => {
            if (prev?.id !== candidate.id) {
              resetFormInputs();
              if (candidate.kind === "MORNING_WAKE_CHECKIN") {
                setSleepHours(candidate.suggestedSleepHours || candidate.defaultSleepHours || 7);
                setSleepManuallyAdjusted(false);
                setShowSleepAdjust(!candidate.suggestedSleepHours);
              }
            }
            return candidate;
          });
          setQueuedCount(Number(data?.queuedCount || 0));
        }
      } else {
        setPrompt((prev) =>
          prev?.kind === "POST_TASK_EFFORT_FEEDBACK" || prev?.isPreview ? prev : null
        );
        setQueuedCount(0);
      }

      const nextAt =
        typeof data?.nextCheckAtUtc === "number" ? data.nextCheckAtUtc : now + 60_000;
      const delayMs = Math.max(5_000, Math.min(60_000, nextAt - now));
      nextTimerRef.current = setTimeout(() => {
        void fetchPending();
      }, delayMs);
    } catch {
      nextTimerRef.current = setTimeout(() => {
        void fetchPending();
      }, 30_000);
    }
  }, [hideTrayCleanly, resetFormInputs]);

  const applyDevPreview = useCallback(
    (kind: DevPreviewKind | null) => {
      if (!kind) {
        devPreviewRef.current = null;
        hideTrayCleanly();
        void fetchPending();
        return;
      }

      devPreviewRef.current = kind;
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      resetFormInputs();
      const today = new Date().toISOString().slice(0, 10);

      if (kind === "ENERGY_STRESS_PULSE") {
        void setTrayNudgeVisible(true, 280);
        setPrompt({
          kind: "ENERGY_STRESS_PULSE",
          id: "dev_preview_pulse",
          date: today,
          slotIndex: 1,
          scheduledAtUtc: Date.now(),
          snoozeCount: 0,
          isPreview: true,
        });
      } else if (kind === "MORNING_WAKE_CHECKIN") {
        void setTrayNudgeVisible(true, 360);
        setSleepHours(7);
        setPrompt({
          kind: "MORNING_WAKE_CHECKIN",
          id: "dev_preview_morning",
          date: today,
          hasSession: false,
          slotIndex: 0,
          defaultSleepHours: 7,
          isPreview: true,
        });
      } else if (kind === "EOD_REFLECTION") {
        void setTrayNudgeVisible(true, 410);
        setPrompt({
          kind: "EOD_REFLECTION",
          id: "dev_preview_eod",
          date: today,
          isPreview: true,
        });
      }
    },
    [fetchPending, hideTrayCleanly, resetFormInputs]
  );

  // Measure card height and show Electron tray window cleanly without stealing focus
  useEffect(() => {
    if (!prompt) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        void setTrayNudgeVisible(false);
      }, 220);
      return;
    }

    const measureAndShow = () => {
      const h = cardRef.current?.offsetHeight;
      void setTrayNudgeVisible(true, h ? h + 20 : 320);
    };

    // Call synchronously so hidden BrowserWindows (where rAF is paused) still unhide immediately
    measureAndShow();
    const timer = setTimeout(measureAndShow, 50);
    let ro: ResizeObserver | null = null;
    if (cardRef.current && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measureAndShow());
      ro.observe(cardRef.current);
    }

    return () => {
      clearTimeout(timer);
      ro?.disconnect();
    };
  }, [prompt, errorMsg]);

  // Initial load + OS wake check + cross-window state invalidations + Dev Preview listener
  useEffect(() => {
    void fetchPending();

    const unsubWake = subscribeSystemWakeCheck(() => {
      void fetchPending();
    });

    const unsubState = subscribeStateChanged((payload) => {
      if (payload?.event === "lifeos:dev-tray-preview") {
        const kind = (payload.data as { kind?: DevPreviewKind | null })?.kind ?? null;
        applyDevPreview(kind);
        return;
      }

      if (payload?.event === "lifeos:task-feedback-prompt" && payload.data) {
        if (devPreviewRef.current !== null) return;
        const d = payload.data as { taskId?: string; taskTitle?: string };
        if (d.taskId) {
          resetFormInputs();
          setPrompt({
            kind: "POST_TASK_EFFORT_FEEDBACK",
            id: `feedback_${d.taskId}`,
            taskId: d.taskId,
            taskTitle: d.taskTitle || "Focus task",
          });
          return;
        }
      }
      void fetchPending();
    });

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        bc = new BroadcastChannel("lifeos_dev_preview");
        bc.onmessage = (event) => {
          if (event.data?.type === "lifeos:dev-tray-preview") {
            applyDevPreview(event.data.kind ?? null);
          }
        };
      }
    } catch {}

    const onLocalInvalidate = () => {
      void fetchPending();
    };
    const onWindowDevPreview = (event: Event) => {
      const kind = (event as CustomEvent)?.detail?.kind ?? null;
      applyDevPreview(kind);
    };
    window.addEventListener("lifeos:invalidate", onLocalInvalidate);
    window.addEventListener("lifeos:dev-tray-preview", onWindowDevPreview);

    let es: EventSource | null = null;
    try {
      if (typeof window !== "undefined" && typeof EventSource !== "undefined") {
        es = new EventSource("/api/surface/events");
        es.onmessage = () => {
          void fetchPending();
        };
      }
    } catch {}

    return () => {
      unsubWake();
      unsubState();
      bc?.close();
      es?.close();
      window.removeEventListener("lifeos:invalidate", onLocalInvalidate);
      window.removeEventListener("lifeos:dev-tray-preview", onWindowDevPreview);
      if (nextTimerRef.current) clearTimeout(nextTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
    };
  }, [applyDevPreview, fetchPending, resetFormInputs]);

  useEffect(() => {
    if (inlinePreviewKind !== undefined) {
      applyDevPreview(inlinePreviewKind);
    }
  }, [inlinePreviewKind, applyDevPreview]);

  const markDismissedAndGlide = useCallback(
    (id: string, durationMs: number) => {
      const until = Date.now() + durationMs;
      dismissedRef.current = { ...dismissedRef.current, [id]: until };
      setDismissedUntil((prev) => ({ ...prev, [id]: until }));
      hideTrayCleanly();
    },
    [hideTrayCleanly]
  );

  const scheduleFollowUpFetch = useCallback(() => {
    if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
    followUpTimerRef.current = setTimeout(() => {
      void fetchPending();
    }, 1200);
  }, [fetchPending]);

  const dismissTemporarily = (id: string, minutes = 30) => {
    if (prompt?.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }
    markDismissedAndGlide(id, minutes * 60_000);
  };

  // --- Optimistic Handlers (Instant Glide-Away + Background Sync) ---

  const handleMorningSubmit = () => {
    if (!prompt || prompt.kind !== "MORNING_WAKE_CHECKIN") return;
    if (sleepQuality === null && morningEnergy === null) {
      setErrorMsg("Pick your sleep quality or energy first.");
      return;
    }

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    const snapshot = {
      id: prompt.id,
      date: prompt.date,
      sleepHours,
      sleepManuallyAdjusted,
      hasSuggested: Boolean(prompt.suggestedSleepHours),
      sleepQuality,
      morningEnergy,
    };

    markDismissedAndGlide(snapshot.id, 120_000);

    void (async () => {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const res = await fetch("/api/daily-session/wake", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-timezone": tz,
          },
          body: JSON.stringify({
            date: snapshot.date,
            wakeTimestampUtc: Date.now(),
            timezone: tz,
            ...(snapshot.sleepManuallyAdjusted || !snapshot.hasSuggested
              ? {
                  sleepHours: snapshot.sleepHours,
                  ...(snapshot.sleepManuallyAdjusted ? { sleepSource: "MANUAL_EDIT" } : {}),
                }
              : {}),
            ...(snapshot.sleepQuality !== null
              ? { sleepQuality: snapshot.sleepQuality }
              : {}),
            ...(snapshot.morningEnergy !== null
              ? { morningEnergy: snapshot.morningEnergy }
              : {}),
          }),
        });
        if (!res.ok) {
          console.warn("[RightEdgeAvenTray] Morning check-in failed:", res.status);
          return;
        }
        const longUntil = Date.now() + 18 * 60 * 60_000;
        dismissedRef.current = { ...dismissedRef.current, [snapshot.id]: longUntil };
        setDismissedUntil((prev) => ({ ...prev, [snapshot.id]: longUntil }));
        try {
          localStorage.setItem("lifeos_last_wake_checkin_date", snapshot.date);
        } catch {}
        notifyCrossWindowSync([
          "dashboard",
          "world",
          "daily-log",
          "telemetry",
          "surface",
        ]);
        scheduleFollowUpFetch();
      } catch (e) {
        console.warn("[RightEdgeAvenTray] Morning check-in error:", e);
      }
    })();
  };

  const handleTaskEndAction = (
    actionType: "complete_task" | "defer_execution",
    extendMinutes?: number
  ) => {
    if (!prompt || prompt.kind !== "TASK_END_CHECKIN") return;
    const entityId = prompt.occurrenceId || prompt.taskId || "";
    if (!entityId) return;

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    markDismissedAndGlide(prompt.id, 120_000);
    void (async () => {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const bucket = Math.floor(Date.now() / 10_000);
        await fetch("/api/kernel/dispatch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-timezone": tz,
          },
          body: JSON.stringify({
            sourceSurface: "DESKTOP_TRAY_NUDGE",
            actionType,
            entityId,
            timestampMs: Date.now(),
            idempotencyKey: `idemp_tray_end_${actionType}_${entityId}_${bucket}`,
            observedProjectionVersion: 1,
            clientSessionToken: "desktop_tray",
            payload:
              actionType === "complete_task"
                ? { endedAtMs: Date.now() }
                : { deferMinutes: extendMinutes || 15, mode: "extend" },
          }),
        });
        notifyCrossWindowSync(["surface", "dashboard", "tasks", "timeline"]);
      } catch {}
    })();
  };

  const handleTaskAction = (
    actionType: "start_execution" | "defer_execution",
    deferMinutes?: number
  ) => {
    if (!prompt || prompt.kind !== "TASK_START_PROMPT") return;
    const entityId = prompt.occurrenceId || prompt.taskId || "";
    if (!entityId) return;

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    const snapshot = {
      id: prompt.id,
      plannedDurationMinutes: prompt.plannedDurationMinutes,
    };

    markDismissedAndGlide(snapshot.id, 120_000);

    void (async () => {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const bucket = Math.floor(Date.now() / 10_000);
        const res = await fetch("/api/kernel/dispatch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-timezone": tz,
          },
          body: JSON.stringify({
            sourceSurface: "DESKTOP_TRAY_NUDGE",
            actionType,
            entityId,
            timestampMs: Date.now(),
            idempotencyKey: `idemp_tray_${actionType}_${entityId}_${bucket}`,
            observedProjectionVersion: 1,
            clientSessionToken: "desktop_tray",
            payload:
              actionType === "start_execution"
                ? {
                    startedAtMs: Date.now(),
                    plannedDurationMinutes: snapshot.plannedDurationMinutes,
                  }
                : {
                    deferMinutes: deferMinutes || 15,
                    mode: "defer",
                    reason: `Deferred ${deferMinutes || 15}m from Aven Tray`,
                  },
          }),
        });
        if (!res.ok) {
          console.warn("[RightEdgeAvenTray] Task action failed:", res.status);
          return;
        }
        notifyCrossWindowSync(["surface", "tasks", "dashboard", "telemetry"]);
        scheduleFollowUpFetch();
      } catch (e) {
        console.warn("[RightEdgeAvenTray] Task action error:", e);
      }
    })();
  };

  const handlePulseSubmit = (action: "complete" | "snooze" | "skip") => {
    if (!prompt || prompt.kind !== "ENERGY_STRESS_PULSE") return;
    if (action === "complete" && pulseEnergy === null) {
      setErrorMsg("Pick your current energy level first.");
      return;
    }

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    const snapshot = {
      id: prompt.id,
      date: prompt.date,
      slotIndex: prompt.slotIndex,
      pulseEnergy,
      pulseStress,
    };

    markDismissedAndGlide(snapshot.id, 120_000);

    void (async () => {
      try {
        const res = await fetch("/api/checkins/respond", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: snapshot.date,
            slotIndex: snapshot.slotIndex,
            action,
            ...(action === "complete"
              ? {
                  energy: snapshot.pulseEnergy,
                  ...(snapshot.pulseStress !== null
                    ? { strain: snapshot.pulseStress }
                    : {}),
                }
              : {}),
          }),
        });
        if (!res.ok) {
          console.warn("[RightEdgeAvenTray] Pulse submit failed:", res.status);
          return;
        }
        notifyCrossWindowSync([
          "dashboard",
          "world",
          "daily-log",
          "telemetry",
          "surface",
        ]);
        scheduleFollowUpFetch();
      } catch (e) {
        console.warn("[RightEdgeAvenTray] Pulse submit error:", e);
      }
    })();
  };

  const handleTaskFeedbackSubmit = (skip = false) => {
    if (!prompt || prompt.kind !== "POST_TASK_EFFORT_FEEDBACK") return;
    if (skip) {
      if (prompt.isPreview) {
        dismissPreview(prompt.kind);
      } else {
        markDismissedAndGlide(prompt.id, 120_000);
        scheduleFollowUpFetch();
      }
      return;
    }
    if (taskDifficulty === null) {
      setErrorMsg("Pick how draining that felt first.");
      return;
    }

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    const snapshot = {
      id: prompt.id,
      taskId: prompt.taskId,
      taskDifficulty,
      postTaskEnergy,
    };

    markDismissedAndGlide(snapshot.id, 120_000);

    void (async () => {
      try {
        const res = await fetch("/api/tasks/energy-feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId: snapshot.taskId,
            taskDifficulty: snapshot.taskDifficulty,
            ...(snapshot.postTaskEnergy !== null
              ? { currentEnergy: snapshot.postTaskEnergy }
              : {}),
          }),
        });
        if (!res.ok) {
          console.warn("[RightEdgeAvenTray] Task feedback failed:", res.status);
          return;
        }
        notifyCrossWindowSync([
          "dashboard",
          "world",
          "tasks",
          "learning",
          "telemetry",
          "surface",
        ]);
        scheduleFollowUpFetch();
      } catch (e) {
        console.warn("[RightEdgeAvenTray] Task feedback error:", e);
      }
    })();
  };

  const handleEodSubmit = () => {
    if (!prompt || prompt.kind !== "EOD_REFLECTION") return;
    if (eodEnergy === null && eodMood === null && eodStrain === null) {
      setErrorMsg("Pick your energy, mood, or stress level first.");
      return;
    }

    if (prompt.isPreview) {
      dismissPreview(prompt.kind);
      return;
    }

    const snapshot = {
      id: prompt.id,
      date: prompt.date,
      eodEnergy,
      eodMood,
      eodStrain,
    };

    markDismissedAndGlide(snapshot.id, 120_000);

    void (async () => {
      try {
        const res = await fetch("/api/daily-session/sleep", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: snapshot.date,
            ...(snapshot.eodEnergy !== null
              ? { eodEnergy: snapshot.eodEnergy }
              : {}),
            ...(snapshot.eodMood !== null ? { eodMood: snapshot.eodMood } : {}),
            ...(snapshot.eodStrain !== null
              ? { eodStrain: snapshot.eodStrain }
              : {}),
          }),
        });
        if (!res.ok) {
          console.warn("[RightEdgeAvenTray] EOD submit failed:", res.status);
          return;
        }
        notifyCrossWindowSync([
          "dashboard",
          "world",
          "daily-log",
          "telemetry",
          "surface",
        ]);
        scheduleFollowUpFetch();
      } catch (e) {
        console.warn("[RightEdgeAvenTray] EOD submit error:", e);
      }
    })();
  };

  const renderWordScale = (
    label: string,
    options: ScaleOption[],
    value: number | null,
    onChange: (n: number) => void,
    tone: "warm" | "cool" | "sage" = "warm"
  ) => {
    const activeStyle =
      tone === "cool"
        ? "bg-[#232730] text-[#E6EEF5] ring-1 ring-white/20 shadow-sm"
        : tone === "sage"
          ? "bg-[#202924] text-[#D7EAE0] ring-1 ring-[#6B8E7B]/50 shadow-sm"
          : "bg-[#27231D] text-[#F7E7CE] ring-1 ring-[#E29D52]/55 shadow-sm";

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-stone-300">{label}</span>
        </div>
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
          {options.map((opt) => {
            const active = value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  onChange(opt.value);
                }}
                className={`py-1.5 px-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? activeStyle
                    : "text-stone-400 hover:text-stone-200 hover:bg-white/[0.04]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      id="aven-tray-root"
      data-tray-root
      className="fixed inset-0 flex items-end justify-end pointer-events-none bg-transparent overflow-hidden"
    >
      <AnimatePresence>
        {prompt && (
          <motion.div
            key={prompt.id}
            ref={cardRef}
            initial={{ x: "110%", opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "110%", opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
            className="pointer-events-auto relative w-[366px] mr-3 mb-2 rounded-2xl bg-[#151518]/96 backdrop-blur-2xl border border-white/[0.08] shadow-[-12px_16px_48px_rgba(0,0,0,0.6)] overflow-hidden text-[#F7F5F0]"
          >
            <div className="px-4 py-3.5 space-y-3.5">
              {/* Top Bar */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="shrink-0 flex items-center justify-center">
                    {prompt.kind === "MORNING_WAKE_CHECKIN" ? (
                      <Sun size={14} className="text-[#E29D52]" />
                    ) : prompt.kind === "TASK_START_PROMPT" ? (
                      <Sparkles size={14} className="text-[#E29D52]" />
                    ) : prompt.kind === "TASK_END_CHECKIN" ? (
                      <Clock size={14} className="text-[#E29D52]" />
                    ) : prompt.kind === "ENERGY_STRESS_PULSE" ? (
                      <Zap size={14} className="text-[#7AA2B8]" />
                    ) : prompt.kind === "POST_TASK_EFFORT_FEEDBACK" ? (
                      <Activity size={14} className="text-[#6B8E7B]" />
                    ) : (
                      <Moon size={14} className="text-[#F5E6C8]" />
                    )}
                  </span>
                  <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#F7F5F0] truncate">
                    {prompt.kind === "MORNING_WAKE_CHECKIN"
                      ? "How did you sleep?"
                      : prompt.kind === "TASK_START_PROMPT"
                        ? "Ready to start?"
                        : prompt.kind === "TASK_END_CHECKIN"
                          ? "Wrapping up?"
                          : prompt.kind === "ENERGY_STRESS_PULSE"
                            ? "Quick check-in"
                            : prompt.kind === "POST_TASK_EFFORT_FEEDBACK"
                              ? "How draining was that?"
                              : "Winding down for tonight?"}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {prompt.isPreview && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-white/[0.06] text-stone-400">
                      Preview
                    </span>
                  )}
                  {queuedCount > 0 && !prompt.isPreview && (
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-white/[0.05] text-stone-400"
                      title={`${queuedCount} more queued`}
                    >
                      +{queuedCount}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissTemporarily(prompt.id, 30)}
                    className="p-1 rounded-lg text-stone-500 hover:text-[#F7F5F0] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    aria-label="Hide tray"
                    title="Dismiss"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {/* Morning Wake Check-in */}
              {prompt.kind === "MORNING_WAKE_CHECKIN" && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    {prompt.suggestedSleepHours && !showSleepAdjust ? (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0E0F12] border border-[#E29D52]/25">
                        <div className="flex flex-col">
                          <span className="text-xs font-semibold text-[#F7E7CE]">
                            Slept {Math.floor(prompt.suggestedSleepHours)}h{" "}
                            {Math.round((prompt.suggestedSleepHours % 1) * 60)}m
                          </span>
                          {prompt.suggestedSleepTime && prompt.suggestedWakeTime && (
                            <span className="text-[10px] font-mono text-stone-400">
                              {prompt.suggestedSleepTime} – {prompt.suggestedWakeTime}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowSleepAdjust(true)}
                          className="px-2 py-1 rounded-lg text-[10px] font-medium text-[#E29D52] hover:bg-[#E29D52]/10 transition-colors cursor-pointer"
                        >
                          Adjust
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-stone-300 block">
                            Sleep duration
                          </span>
                          {prompt.suggestedSleepHours && (
                            <button
                              type="button"
                              onClick={() => {
                                setSleepHours(prompt.suggestedSleepHours!);
                                setSleepManuallyAdjusted(false);
                                setShowSleepAdjust(false);
                              }}
                              className="text-[10px] text-stone-400 hover:text-[#F7E7CE] cursor-pointer"
                            >
                              Use detected
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
                          {SLEEP_HOURS_OPTIONS.map((hrs) => (
                            <button
                              key={hrs}
                              type="button"
                              onClick={() => {
                                setSleepHours(hrs);
                                setSleepManuallyAdjusted(true);
                              }}
                              className={`py-1.5 rounded-lg text-[11px] font-mono font-medium transition-all cursor-pointer ${
                                Math.round(sleepHours) === hrs
                                  ? "bg-[#27231D] text-[#F7E7CE] ring-1 ring-[#E29D52]/55"
                                  : "text-stone-400 hover:text-stone-200 hover:bg-white/[0.04]"
                              }`}
                            >
                              {hrs}h{hrs === 9 ? "+" : ""}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {renderWordScale(
                    "Sleep quality",
                    SLEEP_QUALITY_OPTIONS,
                    sleepQuality,
                    setSleepQuality,
                    "warm"
                  )}
                  {renderWordScale(
                    "Morning energy",
                    ENERGY_OPTIONS,
                    morningEnergy,
                    setMorningEnergy,
                    "sage"
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => dismissTemporarily(prompt.id, 30)}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-stone-400 hover:text-[#F7F5F0] hover:bg-white/[0.05] transition-colors cursor-pointer"
                    >
                      Not now
                    </button>
                    <button
                      type="button"
                      onClick={handleMorningSubmit}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#F0AF62] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Check size={13} />
                      <span>Start day</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Task Start Prompt */}
              {prompt.kind === "TASK_START_PROMPT" && (
                <div className="space-y-3">
                  <div className="px-3 py-2.5 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
                    <div className="text-[13px] font-medium text-[#F7F5F0] truncate">
                      {prompt.title}
                    </div>
                    <div className="text-[11px] font-mono text-stone-400 mt-0.5 flex items-center gap-1.5">
                      <Clock size={11} className="text-[#E29D52]" />
                      <span>{prompt.plannedDurationMinutes}m block</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleTaskAction("defer_execution", 15)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0E0F12] hover:bg-white/[0.06] border border-white/[0.06] text-xs text-stone-300 transition-colors cursor-pointer"
                      >
                        +15m
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTaskAction("defer_execution", 30)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0E0F12] hover:bg-white/[0.06] border border-white/[0.06] text-xs text-stone-300 transition-colors cursor-pointer"
                      >
                        +30m
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTaskAction("start_execution")}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#F0AF62] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Play size={12} className="fill-current" />
                      <span>Start</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Task End-of-Block Check-In */}
              {prompt.kind === "TASK_END_CHECKIN" && (
                <div className="space-y-3">
                  <div className="px-3 py-2.5 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
                    <div className="text-[13px] font-medium text-[#F7F5F0] truncate">
                      {prompt.title}
                    </div>
                    <div className="text-[11px] font-mono text-stone-400 mt-0.5 flex items-center gap-1.5">
                      <Clock size={11} className="text-[#E29D52]" />
                      <span>{prompt.elapsedMinutes}m elapsed · time&apos;s up</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      {[15, 30, 60].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleTaskEndAction("defer_execution", m)}
                          className="px-2 py-1.5 rounded-lg bg-[#0E0F12] hover:bg-white/[0.06] border border-white/[0.06] text-xs text-stone-300 transition-colors cursor-pointer"
                        >
                          +{m}m
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTaskEndAction("complete_task")}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#F0AF62] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Check size={12} />
                      <span>Done</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Energy & Stress Pulse */}
              {prompt.kind === "ENERGY_STRESS_PULSE" && (
                <div className="space-y-3">
                  {renderWordScale(
                    "How is your energy?",
                    ENERGY_OPTIONS,
                    pulseEnergy,
                    setPulseEnergy,
                    "warm"
                  )}
                  {renderWordScale(
                    "Stress level (optional)",
                    STRESS_OPTIONS,
                    pulseStress,
                    setPulseStress,
                    "cool"
                  )}

                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handlePulseSubmit("snooze")}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0E0F12] hover:bg-white/[0.06] border border-white/[0.06] text-[11px] text-stone-300 transition-colors cursor-pointer"
                      >
                        +30m
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePulseSubmit("skip")}
                        className="px-2 py-1.5 rounded-lg text-[11px] text-stone-400 hover:text-[#F7F5F0] transition-colors cursor-pointer"
                      >
                        Skip
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePulseSubmit("complete")}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#F0AF62] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Check size={13} />
                      <span>Log pulse</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Post-Task Effort Feedback */}
              {prompt.kind === "POST_TASK_EFFORT_FEEDBACK" && (
                <div className="space-y-3">
                  <div className="text-[11px] text-stone-400 truncate">
                    Finished:{" "}
                    <span className="text-stone-200 font-medium">
                      {prompt.taskTitle}
                    </span>
                  </div>
                  {renderWordScale(
                    "Effort",
                    TASK_DRAIN_OPTIONS,
                    taskDifficulty,
                    setTaskDifficulty,
                    "sage"
                  )}
                  {renderWordScale(
                    "Energy now (optional)",
                    ENERGY_OPTIONS,
                    postTaskEnergy,
                    setPostTaskEnergy,
                    "warm"
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleTaskFeedbackSubmit(true)}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-stone-400 hover:text-[#F7F5F0] transition-colors cursor-pointer"
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTaskFeedbackSubmit(false)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#6B8E7B] hover:bg-[#7CA18D] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Check size={13} />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              )}

              {/* EOD Reflection */}
              {prompt.kind === "EOD_REFLECTION" && (
                <div className="space-y-3">
                  {renderWordScale(
                    "Energy right now",
                    ENERGY_OPTIONS,
                    eodEnergy,
                    setEodEnergy,
                    "warm"
                  )}
                  {renderWordScale(
                    "Overall mood",
                    EOD_MOOD_OPTIONS,
                    eodMood,
                    setEodMood,
                    "warm"
                  )}
                  {renderWordScale(
                    "Overall stress",
                    STRESS_OPTIONS,
                    eodStrain,
                    setEodStrain,
                    "cool"
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => dismissTemporarily(prompt.id, 45)}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-stone-400 hover:text-[#F7F5F0] transition-colors cursor-pointer"
                    >
                      Not yet
                    </button>
                    <button
                      type="button"
                      onClick={handleEodSubmit}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#F0AF62] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Check size={13} />
                      <span>Close day</span>
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#E8857A] bg-[#E85656]/10 border border-[#E85656]/25 rounded-lg px-2.5 py-1.5">
                  <AlertCircle size={12} className="shrink-0" />
                  <span className="truncate">{errorMsg}</span>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
