"use client";

import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Bed,
  Moon,
  Sun,
  Smile,
  Compass,
  Brain,
  Dumbbell,
  Footprints,
  Hourglass,
  Shield,
  Download,
  Plus,
  ChevronRight,
  Droplet,
  Utensils,
  Sparkles,
  Settings,
  ArrowRight,
  X,
  CloudOff,
} from "lucide-react";
import { getTodayDateString } from "@/utils/date";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByTags,
  setCacheEntry,
} from "@/lib/clientCache";
import {
  getOfflineQueue,
  getPendingOfflineCount,
  submitWithOfflineFallback,
  subscribeOfflineQueue,
} from "@/lib/offlineSyncQueue";
import { GymProtocolPanel } from "@/features/vitals/GymProtocolPanel";
import { NutritionHubPanel } from "@/features/vitals/NutritionHubPanel";
import { PhasesAndErasPanel } from "@/features/insights/PhasesAndErasPanel";
import { formatMonthSpan, getPhaseMeta } from "@/features/insights/humanizePhases";
import type { PhysicalActivityItem } from "@/app/api/vitals/activity/route";

/* ---------------- Types ---------------- */

interface EnergyCheckinItem {
  timestampUtc: number;
  energy: number;
  mood?: number;
  strain?: number;
  source?: string;
}

interface DailyLogData {
  date?: string;
  mental?: {
    mood?: number;
    energy?: number;
    stress?: number;
    anxiety?: number;
    focus?: number;
    notes?: string;
    energyCheckins?: EnergyCheckinItem[];
  };
  sleep?: {
    hours?: number;
    quality?: number;
    sleepTime?: string;
    wakeTime?: string;
  };
  physical?: {
    gym?: boolean;
    workoutType?: string;
    calories?: number;
    meals?: number;
    dietNote?: string;
    steps?: number;
    bodyFeeling?: string;
    painNote?: string;
  };
  reflection?: {
    win?: string;
    mistake?: string;
    learned?: string;
    bothering?: string;
  };
  signals?: Record<string, any>;
}

interface ActivityPayload {
  googleFitConnected: boolean;
  minWalkMinutes: number;
  activities: PhysicalActivityItem[];
  summary: {
    totalCount: number;
    gymCount: number;
    walkCount: number;
    totalMinutes: number;
  };
}

const ENERGY_WORDS: Record<number, string> = {
  1: "Drained",
  2: "Low",
  3: "Steady",
  4: "Sharp",
  5: "Peak",
};

const STRESS_WORDS: Record<number, string> = {
  1: "Calm",
  2: "Mild",
  3: "Moderate",
  4: "Elevated",
  5: "High",
};

const MOOD_WORDS: Record<number, string> = {
  1: "Low",
  2: "Off",
  3: "Neutral",
  4: "Good",
  5: "Great",
};

const SLEEP_QUALITY_WORDS: Record<number, string> = {
  1: "Poor",
  2: "Light",
  3: "Okay",
  4: "Good",
  5: "Deep",
};

function energyLabel(score?: number | null): string {
  if (!score || !Number.isFinite(score)) return "—";
  const clamped = Math.max(1, Math.min(5, Math.round(score)));
  return ENERGY_WORDS[clamped] || "Steady";
}

function stressLabel(score?: number | null): string {
  if (!score || !Number.isFinite(score)) return "—";
  const clamped = Math.max(1, Math.min(5, Math.round(score)));
  return STRESS_WORDS[clamped] || "Calm";
}

function moodLabel(score?: number | null): string {
  if (!score || !Number.isFinite(score)) return "—";
  const clamped = Math.max(1, Math.min(5, Math.round(score)));
  return MOOD_WORDS[clamped] || "Neutral";
}

function sleepQualityLabel(score?: number | null): string {
  if (!score || !Number.isFinite(score)) return "—";
  const clamped = Math.max(1, Math.min(5, Math.round(score)));
  return SLEEP_QUALITY_WORDS[clamped] || "Okay";
}

function formatShortTime(tsMs: number): string {
  try {
    return new Date(tsMs).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatActivityWhen(iso: string, todayStr: string): string {
  try {
    const d = new Date(iso);
    const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
    const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (dStr === todayStr) return `Today · ${timeStr}`;

    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    const yStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(
      yest.getDate()
    ).padStart(2, "0")}`;
    if (dStr === yStr) return `Yesterday · ${timeStr}`;

    const dayStr = d.toLocaleDateString("en-US", { weekday: "short" });
    return `${dayStr} · ${timeStr}`;
  } catch {
    return "";
  }
}

function toLocalDateIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function getBiologicalTodayDateString(rolloverHour = 4): string {
  const now = new Date();
  if (now.getHours() < rolloverHour) {
    now.setDate(now.getDate() - 1);
  }
  return toLocalDateIso(now);
}

export default function VitalsPage() {
  const router = useRouter();
  const todayStr = useMemo(() => getBiologicalTodayDateString(4), []);

  const [activeView, setActiveView] = useState<"overview" | "gym" | "nutrition" | "phases">("overview");
  const [timeframe, setTimeframe] = useState<"today" | "7d" | "30d">("today");

  const [isOnline, setIsOnline] = useState(true);
  const [pendingGymCount, setPendingGymCount] = useState(0);
  const [pendingNutritionCount, setPendingNutritionCount] = useState(0);

  const [todayLog, setTodayLog] = useState<DailyLogData>({});
  const [historyLogs, setHistoryLogs] = useState<DailyLogData[]>([]);
  const [activityData, setActivityData] = useState<ActivityPayload | null>(null);
  const [energyHistory, setEnergyHistory] = useState<any>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [routines, setRoutines] = useState<any[]>([]);
  const [gyms, setGyms] = useState<any[]>([]);
  const [nutritionLog, setNutritionLog] = useState<any | null>(null);
  const [foodLibrary, setFoodLibrary] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [healthContext, setHealthContext] = useState<any>(null);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [eras, setEras] = useState<any[]>([]);
  const [phases, setPhases] = useState<any[]>([]);

  const [isCheckInOpen, setIsCheckInOpen] = useState(false);
  const [isSleepHistoryOpen, setIsSleepHistoryOpen] = useState(false);
  const [isEditingSleep, setIsEditingSleep] = useState(false);
  const [editSleepTime, setEditSleepTime] = useState("");
  const [editWakeTime, setEditWakeTime] = useState("");
  const [isSavingSleep, setIsSavingSleep] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [hydrationCount, setHydrationCount] = useState<number>(0);

  const [checkinForm, setCheckinForm] = useState<{
    sleepHours: number | "";
    sleepTime: string;
    wakeTime: string;
    sleepQuality: number | "";
    morningEnergy: number | "";
    moodScore: number | "";
    stressScore: number | "";
    moodNote: string;
    breakfastNote: string;
    reflectionWin: string;
    reflectionBothering: string;
  }>({
    sleepHours: "",
    sleepTime: "",
    wakeTime: "",
    sleepQuality: "",
    morningEnergy: "",
    moodScore: "",
    stressScore: "",
    moodNote: "",
    breakfastNote: "",
    reflectionWin: "",
    reflectionBothering: "",
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const syncCheckinFormFromLog = useCallback((d: DailyLogData) => {
    const waterVal = d.signals?.water ?? d.signals?.hydration;
    if (typeof waterVal === "number") {
      setHydrationCount(Math.min(8, Math.max(0, waterVal)));
    }
    setCheckinForm((prev) => ({
      ...prev,
      sleepHours: d.sleep?.hours ?? prev.sleepHours,
      sleepTime: d.sleep?.sleepTime || prev.sleepTime,
      wakeTime: d.sleep?.wakeTime || prev.wakeTime,
      sleepQuality: d.sleep?.quality ?? prev.sleepQuality,
      morningEnergy: d.mental?.energy ?? prev.morningEnergy,
      moodScore: d.mental?.mood ?? prev.moodScore,
      stressScore: d.mental?.stress ?? prev.stressScore,
      moodNote: d.mental?.notes ?? prev.moodNote,
      breakfastNote: d.physical?.dietNote ?? prev.breakfastNote,
      reflectionWin: d.reflection?.win ?? prev.reflectionWin,
      reflectionBothering: d.reflection?.bothering ?? prev.reflectionBothering,
    }));
  }, []);

  // Read ?view=gym|nutrition|phases on mount without SSR mismatch or synchronous effect setState
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "gym" || v === "nutrition" || v === "phases" || v === "overview") {
      queueMicrotask(() => setActiveView(v));
    }
  }, []);

  const switchView = (view: "overview" | "gym" | "nutrition" | "phases") => {
    setActiveView(view);
    if (typeof window !== "undefined") {
      const url = view === "overview" ? "/vitals" : `/vitals?view=${view}`;
      window.history.replaceState(null, "", url);
    }
  };

  const refreshQueueCounts = useCallback(() => {
    setPendingGymCount(getPendingOfflineCount("gym"));
    setPendingNutritionCount(getPendingOfflineCount("nutrition"));
  }, []);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    refreshQueueCounts();

    const cToday = getCacheEntry<DailyLogData>("vitals:today");
    if (cToday?.data) {
      setTodayLog(cToday.data);
      syncCheckinFormFromLog(cToday.data);
    }

    const cHistory = getCacheEntry<DailyLogData[]>("vitals:history");
    if (cHistory?.data) setHistoryLogs(cHistory.data);

    const cActivity = getCacheEntry<ActivityPayload>("vitals:activity");
    if (cActivity?.data) setActivityData(cActivity.data);

    const cEnergy = getCacheEntry<any>("vitals:energy-1d");
    if (cEnergy?.data) setEnergyHistory(cEnergy.data);

    const cSessions = getCacheEntry<any[]>("gym:sessions");
    if (cSessions?.data) setSessions(cSessions.data);

    const cRoutines = getCacheEntry<any[]>("gym:routines");
    if (cRoutines?.data) setRoutines(cRoutines.data);

    const cInv = getCacheEntry<any>("gym:inventory");
    if (cInv?.data?.userGyms) setGyms(cInv.data.userGyms);

    const cNut = getCacheEntry<any>(`nutrition:log:${todayStr}`);
    if (cNut?.data) setNutritionLog(cNut.data);

    const cLib = getCacheEntry<any[]>("nutrition:library");
    if (cLib?.data) setFoodLibrary(cLib.data);

    const cTpl = getCacheEntry<any[]>("nutrition:templates");
    if (cTpl?.data) setTemplates(cTpl.data);

    const cHealth = getCacheEntry<any>("vitals:health-context");
    if (cHealth?.data) setHealthContext(cHealth.data);

    const cUser = getCacheEntry<any>("settings:user");
    if (cUser?.data) setUserProfile(cUser.data);

    const cEras = getCacheEntry<any[]>("vitals:eras");
    if (cEras?.data) setEras(cEras.data);

    const cPhases = getCacheEntry<any[]>("vitals:phases");
    if (cPhases?.data) setPhases(cPhases.data);
  }, [todayStr, refreshQueueCounts, syncCheckinFormFromLog]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const unsubQueue = subscribeOfflineQueue(refreshQueueCounts);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      unsubQueue();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refreshQueueCounts]);

  const loadData = useCallback(
    async (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;

      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const daysParam = timeframe === "30d" ? 30 : 7;

      const tasks: Array<Promise<void>> = [];

      const need = (key: string) => force || !getCacheEntry(key)?.isFresh;

      if (need("vitals:today")) {
        tasks.push(
          fetch("/api/daily-log/today")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d && !d.error) {
                setTodayLog(d);
                syncCheckinFormFromLog(d);
                setCacheEntry("vitals:today", d, {
                  ...CACHE_TTLS.vitals,
                  tags: ["daily-log", "vitals", "dashboard"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("vitals:history")) {
        tasks.push(
          fetch("/api/daily-log/dashboard")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (Array.isArray(d)) {
                setHistoryLogs(d);
                setCacheEntry("vitals:history", d, {
                  ...CACHE_TTLS.vitals,
                  tags: ["daily-log", "vitals"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need(`vitals:activity-${timeframe}`)) {
        tasks.push(
          fetch(`/api/vitals/activity?days=${daysParam}&timezone=${encodeURIComponent(tz)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.ok) {
                setActivityData(d);
                setCacheEntry(`vitals:activity-${timeframe}`, d, {
                  ...CACHE_TTLS.activity,
                  tags: ["activity", "gym", "vitals", "health"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need(`vitals:energy-${timeframe}`)) {
        const energyRange = timeframe === "today" ? "1d" : timeframe;
        tasks.push(
          fetch(`/api/telemetry/energy-history?range=${energyRange}&timezone=${encodeURIComponent(tz)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d) {
                setEnergyHistory(d);
                setCacheEntry(`vitals:energy-${timeframe}`, d, {
                  ...CACHE_TTLS.telemetry,
                  tags: ["telemetry", "daily-log", "vitals", "dashboard"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("gym:sessions")) {
        tasks.push(
          fetch("/api/gym/session")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (Array.isArray(d)) {
                setSessions(d);
                setCacheEntry("gym:sessions", d, {
                  ...CACHE_TTLS.gym,
                  tags: ["gym", "vitals", "activity"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("gym:routines")) {
        tasks.push(
          fetch("/api/gym/routines")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (Array.isArray(d)) {
                setRoutines(d);
                setCacheEntry("gym:routines", d, {
                  ...CACHE_TTLS.gym,
                  tags: ["gym", "vitals"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("gym:inventory")) {
        tasks.push(
          fetch("/api/gym/inventory")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d) {
                setGyms(d.userGyms || []);
                setCacheEntry("gym:inventory", d, {
                  ...CACHE_TTLS.gym,
                  tags: ["gym", "vitals"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need(`nutrition:log:${todayStr}`)) {
        tasks.push(
          fetch(`/api/nutrition/log?date=${todayStr}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.success) {
                const nextLog = d.log || {
                  date: todayStr,
                  meals: [],
                  dailyTotals: { calories: 0, protein: 0, carbs: 0, fats: 0 },
                };
                setNutritionLog(nextLog);
                setCacheEntry(`nutrition:log:${todayStr}`, nextLog, {
                  ...CACHE_TTLS.nutrition,
                  tags: ["nutrition", "vitals", "daily-log"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("nutrition:library")) {
        tasks.push(
          fetch("/api/nutrition/library")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.foods && Array.isArray(d.foods)) {
                setFoodLibrary(d.foods);
                setCacheEntry("nutrition:library", d.foods, {
                  ...CACHE_TTLS.nutrition,
                  tags: ["nutrition", "vitals"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("nutrition:templates")) {
        tasks.push(
          fetch("/api/nutrition/templates")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.templates && Array.isArray(d.templates)) {
                setTemplates(d.templates);
                setCacheEntry("nutrition:templates", d.templates, {
                  ...CACHE_TTLS.nutrition,
                  tags: ["nutrition", "vitals"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("vitals:health-context")) {
        tasks.push(
          fetch("/api/health/context")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.success && d.data) {
                setHealthContext(d.data);
                setCacheEntry("vitals:health-context", d.data, {
                  ...CACHE_TTLS.vitals,
                  tags: ["health", "vitals", "nutrition"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("vitals:eras")) {
        tasks.push(
          fetch("/api/insights/eras")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.eras && Array.isArray(d.eras)) {
                setEras(d.eras);
                setCacheEntry("vitals:eras", d.eras, {
                  ...CACHE_TTLS.vitals,
                  tags: ["insights", "vitals", "daily-log"],
                });
              }
            })
            .catch(() => {})
        );
      }

      if (need("vitals:phases")) {
        tasks.push(
          fetch("/api/insights/phases")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.timeline && Array.isArray(d.timeline)) {
                setPhases(d.timeline);
                setCacheEntry("vitals:phases", d.timeline, {
                  ...CACHE_TTLS.vitals,
                  tags: ["insights", "vitals", "daily-log"],
                });
              }
            })
            .catch(() => {})
        );
      }

      await Promise.allSettled(tasks);
    },
    [todayStr, timeframe, syncCheckinFormFromLog]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useReactiveInvalidation({
    tags: ["daily-log", "dashboard", "world", "nutrition", "health", "gym", "telemetry", "activity", "insights", "all"],
    onInvalidate: () => {
      void loadData(true);
    },
  });

  useEffect(() => {
    const onOfflineSynced = () => {
      refreshQueueCounts();
      void loadData(true);
    };
    window.addEventListener("lifeos:offline-synced", onOfflineSynced);
    return () => window.removeEventListener("lifeos:offline-synced", onOfflineSynced);
  }, [loadData, refreshQueueCounts]);

  /* ---------------- Hydration Click ---------------- */
  const handleSetHydration = async (count: number) => {
    setHydrationCount(count);
    const updatedToday: DailyLogData = {
      ...todayLog,
      signals: { ...(todayLog.signals || {}), water: count },
    };
    setTodayLog(updatedToday);
    setCacheEntry("vitals:today", updatedToday, {
      ...CACHE_TTLS.vitals,
      tags: ["daily-log", "vitals", "dashboard"],
    });

    const res = await submitWithOfflineFallback({
      domain: "vitals",
      endpoint: "/api/signals/log",
      method: "POST",
      body: { date: todayStr, key: "water", value: count },
      coalesceKey: `hydration:${todayStr}`,
      invalidateTags: ["daily-log", "vitals", "dashboard"],
    });
    showToast(
      res.queuedOffline
        ? `Hydration logged: ${count} glasses (saved offline)`
        : `Hydration logged: ${count} glasses`
    );
  };

  /* ---------------- Submit Check-in Form ---------------- */
  const handleSaveCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const sleepPayload: Record<string, any> = { morningQualityScale: 5 };
      if (checkinForm.sleepHours !== "" && Number.isFinite(Number(checkinForm.sleepHours))) {
        sleepPayload.hours = Number(checkinForm.sleepHours);
      }
      if (checkinForm.sleepTime) sleepPayload.sleepTime = checkinForm.sleepTime;
      if (checkinForm.wakeTime) sleepPayload.wakeTime = checkinForm.wakeTime;
      if (checkinForm.sleepQuality !== "" && Number.isFinite(Number(checkinForm.sleepQuality))) {
        sleepPayload.quality = Number(checkinForm.sleepQuality);
      }

      const mentalPayload: Record<string, any> = { scaleVersion: 5 };
      if (checkinForm.morningEnergy !== "" && Number.isFinite(Number(checkinForm.morningEnergy))) {
        mentalPayload.energy = Number(checkinForm.morningEnergy);
      }
      if (checkinForm.moodScore !== "" && Number.isFinite(Number(checkinForm.moodScore))) {
        mentalPayload.mood = Number(checkinForm.moodScore);
      }
      if (checkinForm.stressScore !== "" && Number.isFinite(Number(checkinForm.stressScore))) {
        mentalPayload.stress = Number(checkinForm.stressScore);
      }
      if (checkinForm.moodNote) mentalPayload.notes = checkinForm.moodNote;

      const payload: Record<string, any> = {};
      if (Object.keys(sleepPayload).length > 1) payload.sleep = sleepPayload;
      if (Object.keys(mentalPayload).length > 1) payload.mental = mentalPayload;
      if (checkinForm.breakfastNote) {
        payload.physical = { dietNote: checkinForm.breakfastNote };
      }
      if (checkinForm.reflectionWin || checkinForm.reflectionBothering) {
        payload.reflection = {
          ...(checkinForm.reflectionWin ? { win: checkinForm.reflectionWin } : {}),
          ...(checkinForm.reflectionBothering
            ? { bothering: checkinForm.reflectionBothering }
            : {}),
        };
      }

      const optimisticToday: DailyLogData = {
        ...todayLog,
        date: todayStr,
        ...(payload.sleep ? { sleep: { ...(todayLog.sleep || {}), ...payload.sleep } } : {}),
        ...(payload.mental ? { mental: { ...(todayLog.mental || {}), ...payload.mental } } : {}),
        ...(payload.physical
          ? { physical: { ...(todayLog.physical || {}), ...payload.physical } }
          : {}),
        ...(payload.reflection
          ? { reflection: { ...(todayLog.reflection || {}), ...payload.reflection } }
          : {}),
      };
      setTodayLog(optimisticToday);
      setCacheEntry("vitals:today", optimisticToday, {
        ...CACHE_TTLS.vitals,
        tags: ["daily-log", "vitals", "dashboard"],
      });

      const res = await submitWithOfflineFallback({
        domain: "vitals",
        endpoint: "/api/daily-log/today",
        method: "POST",
        body: payload,
        coalesceKey: `daily_log:${todayStr}`,
        invalidateTags: ["daily-log", "vitals", "telemetry", "dashboard", "world"],
      });

      if (res.ok) {
        invalidateCacheByTags(["daily-log", "vitals", "telemetry", "dashboard", "world"]);
        setIsCheckInOpen(false);
        showToast(res.queuedOffline ? "Check-in saved offline" : "Check-in saved");
        if (!res.queuedOffline) {
          void loadData(true);
        }
      } else {
        showToast(res.error || "Error saving check-in");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  /* ---------------- Export Wellbeing Archive ---------------- */
  const handleExportWellbeing = () => {
    const exportBundle = {
      exportTimestamp: new Date().toISOString(),
      userTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      todayLog,
      recentHistory: historyLogs,
      recentActivity: activityData?.activities || [],
      todayNutrition: nutritionLog,
      healthContext,
    };

    const blob = new Blob([JSON.stringify(exportBundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lifeos-vitals-${todayStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Vitals exported");
  };

  /* ---------------- Derived Sleep Telemetry (Real Only, Timeframe-Aware) ---------------- */
  const sleepHorizon = useMemo(() => {
    const windowDays = timeframe === "30d" ? 30 : 7;
    const days: { dayLetter: string; dateStr: string; hours: number | null; isToday: boolean }[] =
      [];
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const anchor = new Date(ty, (tm || 1) - 1, td || 1);

    for (let i = windowDays - 1; i >= 0; i--) {
      const d = new Date(anchor);
      d.setDate(anchor.getDate() - i);
      const iso = toLocalDateIso(d);
      const dayLetter = ["S", "M", "T", "W", "T", "F", "S"][d.getDay()];

      let hours: number | null = null;
      if (iso === todayStr) {
        hours = typeof todayLog.sleep?.hours === "number" ? todayLog.sleep.hours : null;
      } else {
        const found = historyLogs.find((h) => h.date === iso);
        hours = typeof found?.sleep?.hours === "number" ? found.sleep.hours : null;
      }

      days.push({
        dayLetter,
        dateStr: iso,
        hours,
        isToday: iso === todayStr,
      });
    }

    const logged = days.filter((d) => d.hours !== null) as Array<{ hours: number }>;
    if (logged.length === 0) {
      return { days, avgDisplay: "No data", avgHours: null as number | null, loggedCount: 0 };
    }
    const avg = logged.reduce((acc, c) => acc + c.hours, 0) / logged.length;
    const avgH = Math.floor(avg);
    const avgM = Math.round((avg - avgH) * 60);
    return { days, avgDisplay: `${avgH}h ${avgM}m`, avgHours: avg, loggedCount: logged.length };
  }, [historyLogs, todayLog, todayStr, timeframe]);

  const todayNaps = useMemo(() => {
    const raw = (todayLog.sleep as any)?.naps;
    if (!Array.isArray(raw)) return [] as Array<{ durationMinutes?: number | null; startUtc?: number; endUtc?: number | null }>;
    return raw.filter((n: any) => n && !n.promotedToMainSleep);
  }, [todayLog]);

  const totalNapMinutes = useMemo(() => {
    return todayNaps.reduce((acc, n) => {
      if (typeof n.durationMinutes === "number" && n.durationMinutes > 0) return acc + n.durationMinutes;
      if (typeof n.startUtc === "number" && typeof n.endUtc === "number" && n.endUtc > n.startUtc) {
        return acc + Math.round((n.endUtc - n.startUtc) / 60_000);
      }
      return acc;
    }, 0);
  }, [todayNaps]);

  const sleepHoursDisplay = useMemo(() => {
    if (timeframe !== "today") {
      if (sleepHorizon.avgHours === null) return "—";
      const hrs = Math.floor(sleepHorizon.avgHours);
      const mins = Math.round((sleepHorizon.avgHours - hrs) * 60);
      return `${hrs}h ${mins.toString().padStart(2, "0")}m`;
    }
    const hVal = todayLog.sleep?.hours;
    if (typeof hVal !== "number" || !Number.isFinite(hVal)) return "—";
    const hrs = Math.floor(hVal);
    const mins = Math.round((hVal - hrs) * 60);
    return `${hrs}h ${mins.toString().padStart(2, "0")}m`;
  }, [todayLog, timeframe, sleepHorizon]);

  const sleepRangeDisplay = useMemo(() => {
    if (timeframe !== "today") {
      if (sleepHorizon.loggedCount === 0) return "No nights logged";
      const label = timeframe === "7d" ? "7-day avg" : "30-day avg";
      return `${label} · ${sleepHorizon.loggedCount} ${sleepHorizon.loggedCount === 1 ? "night" : "nights"}`;
    }
    const asleep = todayLog.sleep?.sleepTime;
    const awake = todayLog.sleep?.wakeTime;
    if (asleep && awake) return `${asleep} – ${awake}`;
    if (asleep) return `Bed ${asleep}`;
    if (awake) return `Woke ${awake}`;
    return "Not logged";
  }, [todayLog, timeframe, sleepHorizon]);

  /* ---------------- Derived Energy, Stress & Mood Telemetry (Real Only) ---------------- */
  const energyCheckinsToday = useMemo(() => {
    const raw = Array.isArray(todayLog.mental?.energyCheckins)
      ? [...todayLog.mental!.energyCheckins]
      : [];
    return raw.sort((a, b) => b.timestampUtc - a.timestampUtc);
  }, [todayLog]);

  const latestEnergyScore = useMemo(() => {
    if (timeframe !== "today") {
      const windowDays = timeframe === "30d" ? 30 : 7;
      const dates = new Set(sleepHorizon.days.slice(-windowDays).map((d) => d.dateStr));
      const vals: number[] = [];
      for (const h of historyLogs) {
        if (h?.date && dates.has(h.date) && typeof h.mental?.energy === "number") {
          vals.push(h.mental.energy);
        }
      }
      if (typeof todayLog.mental?.energy === "number" && !historyLogs.some((h) => h.date === todayStr)) {
        vals.push(todayLog.mental.energy);
      }
      if (vals.length > 0) return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
    }
    if (energyCheckinsToday.length > 0) return energyCheckinsToday[0].energy;
    if (typeof todayLog.mental?.energy === "number") return todayLog.mental.energy;
    const pct = energyHistory?.summary?.currentEnergyPct;
    if (typeof pct === "number") return Math.max(1, Math.min(5, Math.round((pct / 100) * 4 + 1)));
    return null;
  }, [energyCheckinsToday, todayLog, energyHistory, timeframe, sleepHorizon, historyLogs, todayStr]);

  const latestStressScore = useMemo(() => {
    if (timeframe !== "today") {
      const windowDays = timeframe === "30d" ? 30 : 7;
      const dates = new Set(sleepHorizon.days.slice(-windowDays).map((d) => d.dateStr));
      const vals: number[] = [];
      for (const h of historyLogs) {
        if (h?.date && dates.has(h.date) && typeof h.mental?.stress === "number") {
          vals.push(h.mental.stress);
        }
      }
      if (vals.length > 0) return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
    }
    const withStrain = energyCheckinsToday.find((c) => typeof c.strain === "number");
    if (withStrain?.strain) return withStrain.strain;
    if (typeof todayLog.mental?.stress === "number") return todayLog.mental.stress;
    return null;
  }, [energyCheckinsToday, todayLog, timeframe, sleepHorizon, historyLogs]);

  const latestMoodScore = useMemo(() => {
    if (timeframe !== "today") {
      const windowDays = timeframe === "30d" ? 30 : 7;
      const dates = new Set(sleepHorizon.days.slice(-windowDays).map((d) => d.dateStr));
      const vals: number[] = [];
      for (const h of historyLogs) {
        if (h?.date && dates.has(h.date) && typeof h.mental?.mood === "number") {
          vals.push(h.mental.mood);
        }
      }
      if (vals.length > 0) return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
    }
    const withMood = energyCheckinsToday.find((c) => typeof c.mood === "number");
    if (withMood?.mood) return withMood.mood;
    if (typeof todayLog.mental?.mood === "number") return todayLog.mental.mood;
    return null;
  }, [energyCheckinsToday, todayLog, timeframe, sleepHorizon, historyLogs]);

  /* ---------------- Merged Physical Activity (Backend + Offline Queue) ---------------- */
  const mergedActivities = useMemo<PhysicalActivityItem[]>(() => {
    const base = activityData?.activities || [];
    const queuedGym: PhysicalActivityItem[] = getOfflineQueue()
      .filter((q) => q.domain === "gym" && q.endpoint === "/api/gym/session" && q.method === "POST")
      .map((q) => {
        const b = (q.body || {}) as any;
        const iso = new Date(q.createdAt).toISOString();
        return {
          id: q.id,
          source: "offline",
          kind: "gym",
          title: b.splitDayName || b.workoutType || "Gym Session",
          startTimeIso: iso,
          dateOnly: iso.slice(0, 10),
          durationMinutes: Math.max(1, Math.round((b.durationSeconds || 0) / 60)),
          exercisesCount: Array.isArray(b.exercises) ? b.exercises.length : 0,
          pendingSync: true,
        };
      });

    return [...queuedGym, ...base].sort(
      (a, b) => new Date(b.startTimeIso).getTime() - new Date(a.startTimeIso).getTime()
    );
  }, [activityData, pendingGymCount]);

  const activityCounts = useMemo(() => {
    const gymCount = mergedActivities.filter((a) => a.kind === "gym").length;
    const walkCount = mergedActivities.filter((a) => a.kind === "walk").length;
    return { gymCount, walkCount };
  }, [mergedActivities]);

  const calorieTarget =
    userProfile?.targetCalories || userProfile?.maintenanceCalories || 2200;

  const formattedTodayDate = useMemo(() => {
    const [y, m, d] = todayStr.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  }, [todayStr]);

  const topSummarySentence = useMemo(() => {
    const parts: string[] = [];
    if (sleepHoursDisplay !== "—") {
      parts.push(`${sleepHoursDisplay} sleep`);
    }
    if (latestEnergyScore !== null) {
      parts.push(`${energyLabel(latestEnergyScore)} energy`);
    }
    if (latestStressScore !== null) {
      parts.push(`${stressLabel(latestStressScore)} stress`);
    }
    if (mergedActivities.length > 0) {
      parts.push(
        `${activityCounts.gymCount} ${activityCounts.gymCount === 1 ? "workout" : "workouts"}`
      );
    }
    if (parts.length === 0) {
      return "Log a check-in, workout, or meal to see your vitals.";
    }
    if (timeframe === "7d") {
      return `7-day avg: ${parts.join(" · ")}`;
    }
    if (timeframe === "30d") {
      return `30-day avg: ${parts.join(" · ")}`;
    }
    return parts.join(" · ");
  }, [
    sleepHoursDisplay,
    latestEnergyScore,
    latestStressScore,
    mergedActivities.length,
    activityCounts,
    timeframe,
  ]);

  const phaseSummary = useMemo(() => {
    const latestEra = eras.length > 0 ? eras[eras.length - 1] : null;
    const latestPhase = phases.length > 0 ? phases[phases.length - 1] : null;
    const rawState =
      latestPhase?.phase || latestPhase?.state || latestEra?.dominantState || null;
    const currentMeta = rawState ? getPhaseMeta(rawState) : null;

    const rawEnergy =
      latestEra?.summaryVector?.avgCapacity ??
      latestPhase?.intelligence?.scores?.energy ??
      latestPhase?.avgCapacity ??
      null;
    const avgEnergyPct =
      typeof rawEnergy === "number" && Number.isFinite(rawEnergy)
        ? Math.round((rawEnergy > 1 ? Math.min(100, rawEnergy) : Math.max(0, Math.min(1, rawEnergy)) * 100))
        : null;

    const rawStability = latestEra?.stability ?? latestPhase?.confidence ?? null;
    const stabilityPct =
      typeof rawStability === "number" && Number.isFinite(rawStability)
        ? Math.round((rawStability > 1 ? Math.min(100, rawStability) : Math.max(0, Math.min(1, rawStability)) * 100))
        : null;

    const recentPhases = phases.slice(-8);
    const totalDays = recentPhases.reduce(
      (sum, p) => sum + Math.max(1, Number(p?.durationDays) || 1),
      0
    );

    return {
      latestEra,
      latestPhase,
      currentMeta,
      avgEnergyPct,
      stabilityPct,
      recentPhases,
      totalDays,
    };
  }, [eras, phases]);

  return (
    <div className="flex-1 h-full w-full overflow-y-auto bg-[#111113] text-[#F7F5F0] custom-h-scrollbar font-sans selection:bg-[#D98B2B]/30 select-none">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 bg-[#17171A] border border-[#D98B2B]/60 text-[#F7F5F0] text-xs px-4 py-2.5 rounded-full shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
          <Sparkles size={13} className="text-[#D98B2B]" />
          <span>{toastMessage}</span>
        </div>
      )}

      <div className="max-w-[1280px] mx-auto px-6 py-6 md:py-8 flex flex-col gap-6">
        {/* TOP BAR */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
          <div className="flex items-center gap-6 flex-wrap">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-[#D98B2B] shadow-[0_0_8px_#D98B2B]" />
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-[#F7F5F0]">
                Vitals
              </h1>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-medium text-[#ffb86c]">
                  <CloudOff size={11} />
                  Offline
                </span>
              )}
            </div>

            <div className="flex items-center bg-[#17171A] border border-[#23242A] p-1 rounded-full text-xs">
              <button
                type="button"
                onClick={() => switchView("overview")}
                className={`px-3.5 py-1.5 rounded-full font-medium transition-all cursor-pointer ${
                  activeView === "overview"
                    ? "bg-[#23242A] text-[#F7F5F0] shadow-sm font-semibold"
                    : "text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                onClick={() => switchView("gym")}
                className={`px-3.5 py-1.5 rounded-full font-medium transition-all cursor-pointer ${
                  activeView === "gym"
                    ? "bg-[#23242A] text-[#D98B2B] shadow-sm font-semibold"
                    : "text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                Gym Protocol
              </button>
              <button
                type="button"
                onClick={() => switchView("nutrition")}
                className={`px-3.5 py-1.5 rounded-full font-medium transition-all cursor-pointer ${
                  activeView === "nutrition"
                    ? "bg-[#23242A] text-[#D98B2B] shadow-sm font-semibold"
                    : "text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                Nutrition Hub
              </button>
              <button
                type="button"
                onClick={() => switchView("phases")}
                className={`px-3.5 py-1.5 rounded-full font-medium transition-all cursor-pointer ${
                  activeView === "phases"
                    ? "bg-[#23242A] text-[#D98B2B] shadow-sm font-semibold"
                    : "text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                Phases &amp; Eras
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center bg-[#17171A] border border-[#23242A] p-1 rounded-full text-xs">
              {(["today", "7d", "30d"] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                    timeframe === tf
                      ? "bg-[#23242A] text-[#F7F5F0] font-medium"
                      : "text-[#85827A] hover:text-[#F7F5F0]"
                  }`}
                >
                  {tf === "today" ? "Today" : tf === "7d" ? "7 Days" : "30 Days"}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIsCheckInOpen(true)}
              className="px-4 py-1.5 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold flex items-center gap-1.5 transition-all shadow-md active:scale-95 cursor-pointer"
            >
              <Plus size={14} className="stroke-[2.5]" />
              <span>Check In</span>
            </button>
          </div>
        </div>

        {/* ========================================================= */}
        {/* VIEW 1: OVERVIEW                                          */}
        {/* ========================================================= */}
        {activeView === "overview" && (
          <div className="flex flex-col gap-6">
            {/* SUMMARY BANNER */}
            <div className="relative w-full bg-[#17171A] border border-[#23242A] rounded-2xl p-5 md:p-6 overflow-hidden shadow-xl">
              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-7 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles size={14} className="text-[#D98B2B]" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#D98B2B]">
                      {timeframe === "today" ? "Today" : timeframe === "7d" ? "Last 7 Days" : "Last 30 Days"}
                    </span>
                    {timeframe === "today" && (
                      <span className="text-xs text-[#85827A]">· {formattedTodayDate}</span>
                    )}
                  </div>
                  <p className="text-sm md:text-[15px] text-[#F7F5F0] font-medium leading-snug truncate">
                    {topSummarySentence}
                  </p>
                </div>

                <div className="lg:col-span-5 grid grid-cols-3 gap-3 border-t lg:border-t-0 lg:border-l border-[#23242A] pt-4 lg:pt-0 lg:pl-6">
                  {/* SLEEP */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 text-xs text-[#85827A]">
                      <span className="uppercase text-[11px] font-semibold tracking-wider">
                        Sleep
                      </span>
                      <Moon size={12} className="text-[#D98B2B]" />
                    </div>
                    <div className="text-base md:text-lg font-bold text-[#F7F5F0]">
                      {sleepHoursDisplay}
                    </div>
                    <div className="text-[11px] text-[#85827A] font-mono">
                      {sleepRangeDisplay}
                    </div>
                  </div>

                  {/* ENERGY */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 text-xs text-[#85827A]">
                      <span className="uppercase text-[11px] font-semibold tracking-wider">
                        Energy
                      </span>
                      <Sun size={12} className="text-[#D98B2B]" />
                    </div>
                    <div className="text-base md:text-lg font-bold text-[#F7F5F0]">
                      {energyLabel(latestEnergyScore)}
                    </div>
                    <div className="text-[11px] text-[#85827A] font-mono">
                      {latestEnergyScore !== null ? `${latestEnergyScore} / 5` : "Not logged"}
                    </div>
                  </div>

                  {/* STRESS */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 text-xs text-[#85827A]">
                      <span className="uppercase text-[11px] font-semibold tracking-wider">
                        Stress
                      </span>
                      <Smile size={12} className="text-[#D98B2B]" />
                    </div>
                    <div className="text-base md:text-lg font-bold text-[#F7F5F0]">
                      {stressLabel(latestStressScore)}
                    </div>
                    <div className="text-[11px] text-[#85827A] font-mono">
                      {latestStressScore !== null ? `${latestStressScore} / 5` : "Not logged"}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 2x3 CORE TELEMETRY CARDS */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 md:auto-rows-[312px] gap-6">
              {/* CARD 1: Sleep & Rest */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#32343D] transition-colors shadow-lg">
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Bed size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Sleep &amp; Rest</h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[#85827A] font-medium">
                        {timeframe === "today" ? formattedTodayDate : timeframe === "7d" ? "7D Avg" : "30D Avg"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditSleepTime(checkinForm.sleepTime || "00:00");
                          setEditWakeTime(checkinForm.wakeTime || "07:30");
                          setIsEditingSleep((v) => !v);
                        }}
                        className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-medium text-[#D98B2B] transition cursor-pointer"
                      >
                        {isEditingSleep ? "Cancel" : "Edit"}
                      </button>
                    </div>
                  </div>

                  {isEditingSleep ? (
                    <div className="rounded-xl bg-[#111113] border border-white/[0.08] p-3 flex flex-col gap-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1 text-[10px] text-[#85827A] uppercase tracking-wider">
                          Bedtime
                          <input
                            type="time"
                            value={editSleepTime}
                            onChange={(e) => setEditSleepTime(e.target.value)}
                            className="rounded-lg bg-[#17171A] border border-white/[0.1] px-2 py-1 text-xs font-mono text-[#F7F5F0]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[10px] text-[#85827A] uppercase tracking-wider">
                          Wake time
                          <input
                            type="time"
                            value={editWakeTime}
                            onChange={(e) => setEditWakeTime(e.target.value)}
                            className="rounded-lg bg-[#17171A] border border-white/[0.1] px-2 py-1 text-xs font-mono text-[#F7F5F0]"
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={isSavingSleep || !editSleepTime || !editWakeTime}
                        onClick={async () => {
                          setIsSavingSleep(true);
                          try {
                            const res = await fetch("/api/vitals/sleep", {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                sleepTime: editSleepTime,
                                wakeTime: editWakeTime,
                              }),
                            });
                            if (res.ok) {
                              const json = await res.json();
                              const payload = json?.data || json;
                              setCheckinForm((prev) => ({
                                ...prev,
                                sleepTime: payload.sleepTime || editSleepTime,
                                wakeTime: payload.wakeTime || editWakeTime,
                                sleepHours: payload.hours ?? prev.sleepHours,
                              }));
                              setIsEditingSleep(false);
                              showToast("Sleep window updated");
                            }
                          } finally {
                            setIsSavingSleep(false);
                          }
                        }}
                        className="w-full py-1.5 rounded-lg bg-[#D98B2B] hover:bg-[#E59D3E] disabled:opacity-50 text-[11px] font-semibold text-[#111113] transition cursor-pointer"
                      >
                        {isSavingSleep ? "Saving..." : "Save sleep"}
                      </button>
                    </div>
                  ) : null}

                  <div className="flex items-baseline justify-between pt-2">
                    <div>
                      <div className="text-3xl font-extrabold text-[#F7F5F0] tracking-tight">
                        {sleepHoursDisplay}
                      </div>
                      <p className="text-xs text-[#85827A] mt-1 font-mono">{sleepRangeDisplay}</p>
                      {totalNapMinutes > 0 && (
                        <p className="text-[11px] text-[#6B8E7B] mt-1 font-mono">
                          + {totalNapMinutes >= 60 ? `${Math.floor(totalNapMinutes / 60)}h ${totalNapMinutes % 60}m` : `${totalNapMinutes}m`} nap
                        </p>
                      )}
                    </div>

                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-wider text-[#85827A] font-mono">
                        Quality
                      </div>
                      <div className="text-xs font-semibold text-[#D8D5CD] mt-0.5">
                        {sleepQualityLabel(todayLog.sleep?.quality)}
                      </div>
                    </div>
                  </div>

                  {/* Sleep Horizon Bar Chart */}
                  <div className="pt-2 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="uppercase text-[10px] font-bold tracking-wider text-[#85827A] font-mono">
                        {timeframe === "30d" ? "Last 30 Days" : "Last 7 Days"}
                      </span>
                      <span className="text-[#85827A] text-[11px] font-mono">
                        Avg {sleepHorizon.avgDisplay}
                      </span>
                    </div>

                    <div className={`flex items-end justify-between h-16 pt-2 ${sleepHorizon.days.length > 10 ? "gap-[3px]" : "gap-1.5"}`}>
                      {sleepHorizon.days.map((d, idx) => {
                        const hasVal = d.hours !== null && d.hours > 0;
                        const heightPct = hasVal
                          ? Math.min(100, Math.max(20, ((d.hours as number) / 10) * 100))
                          : 10;
                        const showLabel =
                          sleepHorizon.days.length <= 10 ||
                          idx === 0 ||
                          idx === sleepHorizon.days.length - 1 ||
                          idx % 5 === 0;
                        return (
                          <div
                            key={d.dateStr}
                            className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end min-w-0"
                          >
                            <div
                              style={{ height: `${heightPct}%` }}
                              className={`w-full rounded-sm transition-all ${
                                !hasVal
                                  ? "bg-[#23242A]/50"
                                  : d.isToday
                                  ? "bg-[#D98B2B] shadow-[0_0_8px_rgba(217,139,43,0.45)]"
                                  : "bg-[#D98B2B]/45 hover:bg-[#D98B2B]/75"
                              }`}
                              title={
                                hasVal
                                  ? `${d.dateStr}: ${(d.hours as number).toFixed(1)}h`
                                  : `${d.dateStr}: Not logged`
                              }
                            />
                            <span
                              className={`text-[10px] font-mono h-3 ${
                                d.isToday ? "text-[#D98B2B] font-bold" : "text-[#66635B]"
                              }`}
                            >
                              {showLabel ? d.dayLetter : ""}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsSleepHistoryOpen(true)}
                    className="w-full flex items-center justify-between text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors group cursor-pointer"
                  >
                    <span>Sleep details</span>
                    <ArrowRight
                      size={13}
                      className="transition-transform group-hover:translate-x-1 text-[#D98B2B]"
                    />
                  </button>
                </div>
              </div>

              {/* CARD 2: Energy & Mood */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#32343D] transition-colors shadow-lg">
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Brain size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Energy &amp; Mood</h3>
                    </div>
                    {latestMoodScore !== null && (
                      <span className="text-xs text-[#85827A]">
                        Mood: <strong className="text-[#F7F5F0]">{moodLabel(latestMoodScore)}</strong>
                      </span>
                    )}
                  </div>

                  {energyCheckinsToday.length > 0 ? (
                    <div className="flex-1 min-h-0 overflow-y-auto pr-1 custom-h-scrollbar flex flex-col gap-2">
                      {energyCheckinsToday.map((ck, idx) => (
                        <div
                          key={`${ck.timestampUtc}-${idx}`}
                          className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  idx === 0 ? "bg-[#D98B2B]" : "bg-[#66635B]"
                                }`}
                              />
                              <span className="text-xs font-semibold text-[#F7F5F0]">
                                {energyLabel(ck.energy)}
                              </span>
                              <span className="text-[11px] font-mono text-[#85827A]">
                                {formatShortTime(ck.timestampUtc)}
                              </span>
                            </div>
                            {typeof ck.strain === "number" && (
                              <div className="text-[11px] text-[#85827A] mt-0.5 pl-3.5">
                                Stress: {stressLabel(ck.strain)}
                              </div>
                            )}
                          </div>
                          <span className="text-[11px] font-mono text-[#D98B2B] bg-[#D98B2B]/10 px-2 py-0.5 rounded-md shrink-0">
                            {ck.energy} / 5
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : latestEnergyScore !== null ? (
                    <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3.5 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#F7F5F0]">
                          {energyLabel(latestEnergyScore)}
                        </span>
                        <span className="text-[11px] font-mono text-[#D98B2B] bg-[#D98B2B]/10 px-2 py-0.5 rounded-md">
                          {latestEnergyScore} / 5
                        </span>
                      </div>
                      {latestStressScore !== null && (
                        <div className="text-xs text-[#85827A]">
                          Stress: {stressLabel(latestStressScore)}
                        </div>
                      )}
                      {todayLog.mental?.notes && (
                        <p className="text-[11px] text-[#85827A] italic">
                          &quot;{todayLog.mental.notes}&quot;
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="bg-[#111113]/40 border border-[#23242A] border-dashed rounded-xl p-4 flex flex-col gap-2 text-center">
                      <p className="text-xs text-[#85827A]">No energy check-in logged today.</p>
                      <button
                        type="button"
                        onClick={() => setIsCheckInOpen(true)}
                        className="mx-auto px-3.5 py-1.5 rounded-lg bg-[#23242A] hover:bg-[#32343D] text-[#F7F5F0] text-xs font-medium transition-colors cursor-pointer"
                      >
                        Log check-in
                      </button>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0 flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>
                    {energyCheckinsToday.length}{" "}
                    {energyCheckinsToday.length === 1 ? "check-in" : "check-ins"} today
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsCheckInOpen(true)}
                    className="text-[#D98B2B] hover:text-[#ffb86c] font-medium cursor-pointer"
                  >
                    + Log
                  </button>
                </div>
              </div>

              {/* CARD 3: Physical Activity (Gym + Google Fit Continuous Walks >= 10m) */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#32343D] transition-colors shadow-lg">
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Footprints size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Physical Activity</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchView("gym")}
                      className="text-xs text-[#D98B2B] hover:text-[#ffb86c] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>Gym</span>
                    </button>
                  </div>

                  {mergedActivities.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-center bg-[#111113]/50 border border-[#23242A] border-dashed rounded-xl px-3">
                      <p className="text-xs text-[#85827A]">
                        No workouts or walks (10m+) logged recently.
                      </p>
                    </div>
                  ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto pr-1 custom-h-scrollbar flex flex-col gap-2">
                      {mergedActivities.map((act) => {
                        const isGym = act.kind === "gym";
                        return (
                          <div
                            key={act.id}
                            className="p-2.5 rounded-xl bg-[#111113]/80 border border-[#23242A] flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`p-1.5 rounded-lg bg-[#23242A] shrink-0 ${
                                  isGym ? "text-[#D98B2B]" : "text-emerald-400"
                                }`}
                              >
                                {isGym ? <Dumbbell size={14} /> : <Footprints size={14} />}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#F7F5F0] truncate">
                                    {act.title}
                                  </span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E1F24] text-[#85827A] shrink-0">
                                    {act.pendingSync
                                      ? "Offline"
                                      : act.source === "google_fit"
                                      ? "Google Fit"
                                      : "Gym"}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#85827A] truncate">
                                  {formatActivityWhen(act.startTimeIso, todayStr)}
                                  {act.steps ? ` · ${act.steps.toLocaleString()} steps` : ""}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-mono text-[#D8D5CD] shrink-0">
                              {act.durationMinutes} min
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0 flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>
                    {activityCounts.gymCount} workouts · {activityCounts.walkCount} walks
                  </span>
                  <span className={activityData?.googleFitConnected ? "text-emerald-400" : ""}>
                    {activityData?.googleFitConnected ? "Google Fit synced" : "Local"}
                  </span>
                </div>
              </div>

              {/* CARD 4: Nutrition & Water */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#32343D] transition-colors shadow-lg">
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Utensils size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Nutrition &amp; Water</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchView("nutrition")}
                      className="text-xs text-[#D98B2B] hover:text-[#ffb86c] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>Log</span>
                    </button>
                  </div>

                  <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-[#F7F5F0]">
                        {Math.round(nutritionLog?.dailyTotals?.calories || 0)} kcal
                      </div>
                      <div className="text-[11px] text-[#85827A] mt-0.5 font-mono">
                        P {Math.round(nutritionLog?.dailyTotals?.protein || 0)}g · C{" "}
                        {Math.round(nutritionLog?.dailyTotals?.carbs || 0)}g · F{" "}
                        {Math.round(nutritionLog?.dailyTotals?.fats || 0)}g
                      </div>
                    </div>
                    <span className="text-[11px] text-[#85827A]">
                      {nutritionLog?.meals?.length || 0} meals
                    </span>
                  </div>

                  <div className="pt-1 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#F7F5F0]">Water</span>
                      <span className="text-xs text-[#85827A] font-mono">
                        {hydrationCount} / 8 glasses
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 p-2 bg-[#111113]/60 rounded-xl border border-[#23242A]">
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((drop) => {
                        const filled = drop <= hydrationCount;
                        return (
                          <button
                            key={drop}
                            type="button"
                            onClick={() => void handleSetHydration(drop)}
                            title={`Log ${drop} glasses`}
                            className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                              filled
                                ? "bg-[#D98B2B]/20 text-[#D98B2B] scale-105 shadow-sm"
                                : "text-[#3E4049] hover:text-[#85827A] hover:bg-[#23242A]"
                            }`}
                          >
                            <Droplet
                              size={16}
                              className={filled ? "fill-[#D98B2B] text-[#D98B2B]" : ""}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0 flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>Target: {calorieTarget.toLocaleString()} kcal</span>
                  <button
                    type="button"
                    onClick={() => switchView("nutrition")}
                    className="text-[#D98B2B] hover:text-[#ffb86c] font-medium cursor-pointer"
                  >
                    Open Nutrition →
                  </button>
                </div>
              </div>

              {/* CARD 5: Rest & Recovery */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#32343D] transition-colors shadow-lg">
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Hourglass size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Rest &amp; Recovery</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => router.push("/settings")}
                      className="p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                      title="Settings"
                    >
                      <Settings size={14} />
                    </button>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div className="p-3 rounded-xl bg-[#111113]/80 border border-[#23242A] flex items-center justify-between">
                      <span className="text-xs text-[#85827A]">7-day sleep avg</span>
                      <span className="text-xs font-mono font-semibold text-[#F7F5F0]">
                        {sleepHorizon.avgDisplay}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-[#111113]/80 border border-[#23242A] flex items-center justify-between">
                      <span className="text-xs text-[#85827A]">Body feeling</span>
                      <span className="text-xs font-semibold text-[#F7F5F0]">
                        {todayLog.physical?.bodyFeeling || "Not logged"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0 flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>Sleep quality: {sleepQualityLabel(todayLog.sleep?.quality)}</span>
                  <button
                    type="button"
                    onClick={() => setIsCheckInOpen(true)}
                    className="text-[#D98B2B] hover:text-[#ffb86c] font-medium cursor-pointer"
                  >
                    Update
                  </button>
                </div>
              </div>

              {/* CARD 6: Phases & Eras (Replaces Stress Note) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => switchView("phases")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    switchView("phases");
                  }
                }}
                className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between h-full overflow-hidden hover:border-[#D98B2B]/50 transition-colors shadow-lg cursor-pointer group"
              >
                <div className="flex-1 flex flex-col gap-3 min-h-0">
                  <div className="flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <Compass size={16} />
                      </div>
                      <h3 className="text-sm font-bold text-[#F7F5F0]">Phases &amp; Eras</h3>
                    </div>
                    {phaseSummary.currentMeta && (
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${phaseSummary.currentMeta.bgClass} ${phaseSummary.currentMeta.textClass} ${phaseSummary.currentMeta.borderClass}`}
                      >
                        {phaseSummary.currentMeta.label}
                      </span>
                    )}
                  </div>

                  {eras.length === 0 && phases.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center bg-[#111113]/50 border border-[#23242A] border-dashed rounded-xl px-4 gap-1.5">
                      <div className="text-xs font-semibold text-[#D8D5CD]">
                        No chapters recorded yet
                      </div>
                      <p className="text-[11px] text-[#85827A] leading-relaxed">
                        Check in across a few days to see your phases and eras.
                      </p>
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col justify-between gap-2.5 min-h-0">
                      <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3 flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#F7F5F0] truncate">
                            {phaseSummary.latestEra?.narrative?.title ||
                              phaseSummary.latestEra?.title ||
                              `${phaseSummary.currentMeta?.label || "Current"} Chapter`}
                          </span>
                          <span className="text-[10px] font-mono text-[#85827A] shrink-0">
                            {phaseSummary.latestEra
                              ? formatMonthSpan(
                                  phaseSummary.latestEra.from || phaseSummary.latestEra.fromDate,
                                  phaseSummary.latestEra.to ?? phaseSummary.latestEra.toDate,
                                  !(phaseSummary.latestEra.to ?? phaseSummary.latestEra.toDate)
                                )
                              : `${phaseSummary.latestPhase?.durationDays || 1}d`}
                          </span>
                        </div>
                        {(phaseSummary.latestEra?.narrative?.subtitle ||
                          phaseSummary.latestEra?.subtitle) && (
                          <p className="text-[11px] text-[#85827A] truncate">
                            {phaseSummary.latestEra?.narrative?.subtitle ||
                              phaseSummary.latestEra?.subtitle}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-[#111113]/60 border border-[#23242A] rounded-xl px-3 py-2 flex items-center justify-between">
                          <span className="text-[11px] text-[#85827A]">Energy</span>
                          <span className="text-xs font-mono font-semibold text-[#D98B2B]">
                            {phaseSummary.avgEnergyPct !== null
                              ? `${phaseSummary.avgEnergyPct}%`
                              : "—"}
                          </span>
                        </div>
                        <div className="bg-[#111113]/60 border border-[#23242A] rounded-xl px-3 py-2 flex items-center justify-between">
                          <span className="text-[11px] text-[#85827A]">Steady</span>
                          <span className="text-xs font-mono font-semibold text-[#F7F5F0]">
                            {phaseSummary.stabilityPct !== null
                              ? `${phaseSummary.stabilityPct}%`
                              : "—"}
                          </span>
                        </div>
                      </div>

                      {phaseSummary.recentPhases.length > 0 && (
                        <div className="flex items-center gap-1 h-2 w-full rounded-full bg-[#111113] p-0.5 border border-[#23242A]">
                          {phaseSummary.recentPhases.map((p, idx) => {
                            const meta = getPhaseMeta(p.phase || p.state);
                            const days = Math.max(1, Number(p.durationDays) || 1);
                            const widthPct = (days / Math.max(1, phaseSummary.totalDays)) * 100;
                            return (
                              <span
                                key={String(p._id || idx)}
                                style={{
                                  width: `${Math.max(8, widthPct)}%`,
                                  backgroundColor: meta.color,
                                }}
                                className="h-full rounded-full opacity-85"
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#23242A]/80 mt-3 shrink-0 flex items-center justify-between text-[11px] text-[#85827A]">
                  <span>
                    {eras.length} {eras.length === 1 ? "era" : "eras"} · {phases.length}{" "}
                    {phases.length === 1 ? "phase" : "phases"}
                  </span>
                  <span className="text-[#D98B2B] group-hover:text-[#ffb86c] font-medium flex items-center gap-1">
                    <span>Open Phases</span>
                    <ArrowRight
                      size={12}
                      className="transition-transform group-hover:translate-x-0.5"
                    />
                  </span>
                </div>
              </div>
            </div>

            {/* FOOTER BAR */}
            <div className="w-full bg-[#17171A] border border-[#23242A] rounded-2xl px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-lg text-xs">
              <div className="flex items-center gap-2.5 text-[#85827A]">
                <Shield size={16} className="text-[#D98B2B] shrink-0" />
                <span>All health logs stay private to your account.</span>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <button
                  type="button"
                  onClick={handleExportWellbeing}
                  className="flex items-center gap-1.5 text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer font-medium"
                >
                  <Download size={13} />
                  <span>Export JSON</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsHistoryModalOpen(true)}
                  className="flex items-center gap-1.5 text-[#D98B2B] hover:text-[#ffb86c] transition-colors cursor-pointer font-medium"
                >
                  <span>30-Day History</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* VIEW 2: GYM PROTOCOL                                      */}
        {/* ========================================================= */}
        {activeView === "gym" && (
          <GymProtocolPanel
            routines={routines}
            gyms={gyms}
            sessions={sessions}
            pendingSyncCount={pendingGymCount}
            isOnline={isOnline}
            onRoutinesChange={setRoutines}
            onGymsChange={setGyms}
            onSessionsChange={setSessions}
            onRefresh={() => void loadData(true)}
            onToast={showToast}
          />
        )}

        {/* ========================================================= */}
        {/* VIEW 3: NUTRITION HUB                                     */}
        {/* ========================================================= */}
        {activeView === "nutrition" && (
          <NutritionHubPanel
            todayStr={todayStr}
            nutritionLog={nutritionLog}
            foodLibrary={foodLibrary}
            templates={templates}
            calorieTarget={calorieTarget}
            pendingSyncCount={pendingNutritionCount}
            isOnline={isOnline}
            onNutritionLogChange={setNutritionLog}
            onRefresh={() => void loadData(true)}
            onToast={showToast}
          />
        )}

        {/* ========================================================= */}
        {/* VIEW 4: PHASES & ERAS                                     */}
        {/* ========================================================= */}
        {activeView === "phases" && (
          <PhasesAndErasPanel
            initialEras={eras}
            initialPhases={phases}
            backLabel="Back to Overview"
            onBack={() => switchView("overview")}
            onDataUpdated={(nextEras, nextPhases) => {
              setEras(nextEras);
              setPhases(nextPhases);
            }}
          />
        )}
      </div>

      {/* CHECK IN MODAL */}
      {isCheckInOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#17171A] border border-[#23242A] rounded-3xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 flex flex-col gap-6 shadow-2xl custom-h-scrollbar">
            <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#D98B2B]/20 text-[#D98B2B]">
                  <Sparkles size={16} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#F7F5F0]">Daily Check-In</h2>
                  <p className="text-xs text-[#85827A]">Sleep, energy, mood, and notes</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCheckInOpen(false)}
                className="p-1 rounded-full text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveCheckIn} className="flex flex-col gap-5">
              <div className="flex flex-col gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#D98B2B] font-mono">
                  1. Sleep
                </span>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">Hours Slept</label>
                    <input
                      type="number"
                      step="0.1"
                      value={checkinForm.sleepHours}
                      onChange={(e) =>
                        setCheckinForm({
                          ...checkinForm,
                          sleepHours: e.target.value === "" ? "" : parseFloat(e.target.value),
                        })
                      }
                      className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] focus:border-[#D98B2B] outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">Bedtime</label>
                    <input
                      type="time"
                      value={checkinForm.sleepTime}
                      onChange={(e) =>
                        setCheckinForm({ ...checkinForm, sleepTime: e.target.value })
                      }
                      className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] focus:border-[#D98B2B] outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">Wake Time</label>
                    <input
                      type="time"
                      value={checkinForm.wakeTime}
                      onChange={(e) =>
                        setCheckinForm({ ...checkinForm, wakeTime: e.target.value })
                      }
                      className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] focus:border-[#D98B2B] outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#D98B2B] font-mono">
                  2. Energy &amp; Mood
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">
                      Energy: {checkinForm.morningEnergy ? energyLabel(Number(checkinForm.morningEnergy)) : "—"}
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={checkinForm.morningEnergy || 3}
                      onChange={(e) =>
                        setCheckinForm({
                          ...checkinForm,
                          morningEnergy: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full accent-[#D98B2B] cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">
                      Mood: {checkinForm.moodScore ? moodLabel(Number(checkinForm.moodScore)) : "—"}
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={checkinForm.moodScore || 3}
                      onChange={(e) =>
                        setCheckinForm({ ...checkinForm, moodScore: parseInt(e.target.value, 10) })
                      }
                      className="w-full accent-[#D98B2B] cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">
                      Stress: {checkinForm.stressScore ? stressLabel(Number(checkinForm.stressScore)) : "—"}
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={checkinForm.stressScore || 2}
                      onChange={(e) =>
                        setCheckinForm({
                          ...checkinForm,
                          stressScore: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full accent-[#D98B2B] cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#85827A] block mb-1">
                      Sleep Quality:{" "}
                      {checkinForm.sleepQuality
                        ? sleepQualityLabel(Number(checkinForm.sleepQuality))
                        : "—"}
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={checkinForm.sleepQuality || 3}
                      onChange={(e) =>
                        setCheckinForm({
                          ...checkinForm,
                          sleepQuality: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full accent-[#D98B2B] cursor-pointer"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-[#85827A] block mb-1">Note</label>
                  <input
                    type="text"
                    value={checkinForm.moodNote}
                    onChange={(e) => setCheckinForm({ ...checkinForm, moodNote: e.target.value })}
                    placeholder="Optional note"
                    className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] focus:border-[#D98B2B] outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#D98B2B] font-mono">
                  3. Reflection (Optional)
                </span>
                <input
                  type="text"
                  value={checkinForm.reflectionBothering}
                  onChange={(e) =>
                    setCheckinForm({ ...checkinForm, reflectionBothering: e.target.value })
                  }
                  placeholder="Anything on your mind?"
                  className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] focus:border-[#D98B2B] outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#23242A]">
                <button
                  type="button"
                  onClick={() => setIsCheckInOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-bold transition-all shadow-md cursor-pointer"
                >
                  {isSubmitting ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 30-DAY HISTORY MODAL */}
      {isHistoryModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#17171A] border border-[#23242A] rounded-3xl w-full max-w-4xl max-h-[85vh] overflow-y-auto p-6 flex flex-col gap-6 shadow-2xl custom-h-scrollbar">
            <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
              <div>
                <h2 className="text-base font-bold text-[#F7F5F0]">30-Day History</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(false)}
                className="p-1 rounded-full text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#23242A] text-[#85827A] font-mono text-[11px]">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Sleep</th>
                    <th className="py-2.5 px-3">Energy</th>
                    <th className="py-2.5 px-3">Mood</th>
                    <th className="py-2.5 px-3">Water</th>
                    <th className="py-2.5 px-3">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#23242A]/60">
                  {historyLogs.map((log, idx) => (
                    <tr key={idx} className="hover:bg-[#111113]/50">
                      <td className="py-2.5 px-3 font-mono text-[#D8D5CD]">{log.date}</td>
                      <td className="py-2.5 px-3 font-mono text-[#F7F5F0]">
                        {log.sleep?.hours ? `${log.sleep.hours.toFixed(1)}h` : "–"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#D98B2B]">
                        {log.mental?.energy ? `${log.mental.energy}/5` : "–"}
                      </td>
                      <td className="py-2.5 px-3 text-[#D8D5CD]">
                        {log.mental?.mood ? `${log.mental.mood}/5` : "–"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-sky-400">
                        {log.signals?.water ? `${log.signals.water} gl` : "–"}
                      </td>
                      <td className="py-2.5 px-3 text-[#85827A] truncate max-w-xs">
                        {log.physical?.dietNote || log.reflection?.win || "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SLEEP HISTORY MODAL */}
      {isSleepHistoryOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#17171A] border border-[#23242A] rounded-3xl w-full max-w-lg p-6 flex flex-col gap-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
              <div className="flex items-center gap-2">
                <Moon size={16} className="text-[#D98B2B]" />
                <h3 className="text-base font-bold text-[#F7F5F0]">Sleep Details</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSleepHistoryOpen(false)}
                className="p-1 rounded-full text-[#85827A] hover:text-[#F7F5F0] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-col gap-3 text-xs text-[#D8D5CD]">
              <div className="p-3 bg-[#111113] rounded-xl border border-[#23242A] flex justify-between items-center">
                <span>7-Day Average:</span>
                <span className="font-mono font-bold text-[#F7F5F0]">
                  {sleepHorizon.avgDisplay}
                </span>
              </div>
              <div className="p-3 bg-[#111113] rounded-xl border border-[#23242A] flex justify-between items-center">
                <span>Today&apos;s Sleep:</span>
                <span className="font-mono text-[#D98B2B]">{sleepHoursDisplay}</span>
              </div>
              <div className="p-3 bg-[#111113] rounded-xl border border-[#23242A] flex justify-between items-center">
                <span>Quality:</span>
                <span className="font-mono text-[#F7F5F0]">
                  {sleepQualityLabel(todayLog.sleep?.quality)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsSleepHistoryOpen(false)}
              className="w-full py-2 bg-[#23242A] hover:bg-[#32343D] text-[#F7F5F0] rounded-xl text-xs font-semibold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
