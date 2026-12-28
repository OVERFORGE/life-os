"use client";

import { appConfirm, appNotify } from "@/components/ui/ConfirmDialog";

import { useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Plug,
  Sparkles,
  Sliders,
  Laptop,
  MapPin,
  Radio,
  Scale,
  Tags,
  ShieldCheck,
  Check,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  LogOut,
  Mic,
  MicOff,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronRight,
  Volume2,
  Plus,
  Trash2,
  Power,
  Globe,
  Tablet,
  Clock,
  Square,
  Loader2,
  Key,
  Copy,
  Info,
  CheckSquare,
  Cloud,
  Mail,
  FolderGit2,
  Kanban,
  MessageSquare,
  BookOpen,
  Home,
  Lightbulb,
  HeartPulse,
  Activity,
  Flame,
  RotateCcw,
  X,
  Code2,
  Cpu,
  Lock,
} from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import {
  startWakeWord,
  stopWakeWord,
  setHudEnabled,
  extractAmbientPrefsFromUser,
  readCachedAmbientPrefs,
  syncAmbientPrefsToDesktop,
  writeCachedAmbientPrefs,
  toggleHudWindow,
  broadcastStateChange,
  subscribeStateChanged,
  openExternalUrl,
  getDesktopRuntimeInfo,
  isElectronDesktop,
} from "@/lib/desktopBridge";
import {
  CACHE_TTLS,
  clearAllClientCache,
  getCacheEntry,
  getClientCacheStats,
  invalidateCacheByTags,
  setCacheEntry,
} from "@/lib/clientCache";
import { ProviderBrandIcon } from "@/features/settings/ProviderBrandIcon";
import { VoiceModelsPanel } from "@/features/settings/VoiceModelsPanel";
import { RightEdgeAvenTray } from "@/features/tray/RightEdgeAvenTray";
import { WindDownTimePicker, formatWindDownDisplay } from "@/features/settings/WindDownTimePicker";
import { PasswordSecurityCard } from "@/features/settings/PasswordSecurityCard";
import { DevicesPanel } from "@/features/settings/DevicesPanel";
import { TabSyncCoordinator } from "@/features/runtime/services/TabSyncCoordinator";

type SettingsCategory =
  | "connections"
  | "personalization"
  | "security"
  | "models"
  | "ambient"
  | "locations"
  | "signals"
  | "devices"
  | "weights"
  | "categories"
  | "privacy"
  | "developer";

interface UserProfile {
  name?: string;
  email?: string;
  hasPassword?: boolean;
  role?: string;
  avatar?: string;
  createdAt?: string;
  dietMode?: string;
  maintenanceCalories?: number;
  preferences?: {
    phoneticName?: string;
    pronunciationPreference?: "auto" | "custom" | "voice_sample";
    dayRolloverHour?: number;
    windDownTime?: string | null;
    checkinIntervalHours?: number | null;
    weightReminderEnabled?: boolean;
    weightReminderDay?: number;
    weightReminderHour?: number;
    wakeWordEnabled?: boolean;
    hudEnabled?: boolean;
    savedLocations?: SavedLocation[];
  };
  settings?: {
    timezone?: string;
  };
}

interface SavedLocation {
  name: string;
  lat: number;
  lng: number;
  radius: number;
  voiceAssistantEnabled: boolean;
}

interface ConnectedProvider {
  providerId: string;
  displayName: string;
  category: string;
  description: string;
  iconName: string;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  hasToken?: boolean;
  connectedAccount: string;
  lastSuccessfulSync?: string;
  humanPermissions: string[];
  preferences?: Record<string, string>;
}

interface AvailableProvider {
  providerId: string;
  displayName: string;
  category: string;
  description: string;
  iconName: string;
  humanPermissions: string[];
  authType: string;
}

interface SessionEntry {
  id: string;
  deviceType: "mobile" | "desktop" | "tablet" | "web";
  platform: string;
  browser: string;
  os: string;
  ipAddress: string;
  lastActive: string;
  createdAt: string;
  isCurrent: boolean;
}

const COMMON_TIMEZONES = [
  { value: "Asia/Kolkata", label: "India Standard Time (IST · UTC+5:30)" },
  { value: "America/New_York", label: "Eastern Time (EST/EDT · UTC-5:00)" },
  { value: "America/Chicago", label: "Central Time (CST/CDT · UTC-6:00)" },
  { value: "America/Denver", label: "Mountain Time (MST/MDT · UTC-7:00)" },
  { value: "America/Los_Angeles", label: "Pacific Time (PST/PDT · UTC-8:00)" },
  { value: "Europe/London", label: "London / GMT (UTC+0:00)" },
  { value: "Europe/Berlin", label: "Central European Time (CET · UTC+1:00)" },
  { value: "Europe/Paris", label: "Paris / Romance (UTC+1:00)" },
  { value: "Asia/Dubai", label: "Gulf Standard Time (GST · UTC+4:00)" },
  { value: "Asia/Singapore", label: "Singapore / Hong Kong (SGT · UTC+8:00)" },
  { value: "Asia/Tokyo", label: "Japan Standard Time (JST · UTC+9:00)" },
  { value: "Australia/Sydney", label: "Sydney / Melbourne (AEST · UTC+10:00)" },
  { value: "UTC", label: "Universal Coordinated Time (UTC)" },
];

const DIET_MODES = [
  { id: "maintenance", label: "Maintenance", desc: "Maintain current weight & energy" },
  { id: "recomp", label: "Recomposition", desc: "Build muscle while losing fat" },
  { id: "cut", label: "Calorie Deficit", desc: "Targeted fat loss" },
  { id: "bulk", label: "Calorie Surplus", desc: "Targeted muscle gain" },
];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function SettingsWorkspace() {
  const router = useRouter();
  const { data: session } = useSession();
  const [activeTab, setActiveTab] = useState<SettingsCategory>("connections");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [notification, setNotification] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [memoryStats, setMemoryStats] = useState<{
    totalMemories: number;
    activeMemories: number;
    quarantinedMemories: number;
    entitiesCount: number;
    edgesCount: number;
    sourcesCount: number;
    estimatedBytes: number;
  } | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purgingMemory, setPurgingMemory] = useState(false);
  const [devPreviewKind, setDevPreviewKind] = useState<
    "ENERGY_STRESS_PULSE" | "MORNING_WAKE_CHECKIN" | "EOD_REFLECTION" | null
  >(null);

  useEffect(() => {
    const unsub = subscribeStateChanged((payload) => {
      if (payload?.event === "lifeos:dev-tray-preview-cleared") {
        setDevPreviewKind(null);
      } else if (payload?.event === "lifeos:oauth-complete") {
        setWaitingOAuthProvider(null);
        invalidateCacheByTags(["settings", "connections"]);
        void loadConnections(true);
        setNotification({ type: "success", message: "Service connected." });
        setTimeout(() => setNotification(null), 3000);
      }
    });
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        bc = new BroadcastChannel("lifeos_dev_preview");
        bc.onmessage = (event) => {
          if (event.data?.type === "lifeos:dev-tray-preview-cleared") {
            setDevPreviewKind(null);
          }
        };
      }
    } catch {}
    return () => {
      unsub();
      bc?.close();
    };
  }, []);

  const toggleDevTrayPreview = (
    target: "ENERGY_STRESS_PULSE" | "MORNING_WAKE_CHECKIN" | "EOD_REFLECTION"
  ) => {
    const next = devPreviewKind === target ? null : target;
    setDevPreviewKind(next);
    void broadcastStateChange({
      tags: [],
      deliverySeq: Date.now(),
      event: "lifeos:dev-tray-preview",
      data: { kind: next },
    });
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const ch = new BroadcastChannel("lifeos_dev_preview");
        ch.postMessage({ type: "lifeos:dev-tray-preview", kind: next });
        ch.close();
      }
    } catch {}
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = new URLSearchParams(window.location.search).get("tab") as SettingsCategory | null;
    if (
      tab &&
      [
        "connections",
        "personalization",
        "security",
        "models",
        "ambient",
        "locations",
        "signals",
        "devices",
        "weights",
        "categories",
        "privacy",
        "developer",
      ].includes(tab)
    ) {
      setActiveTab(tab);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "privacy") return;
    setCacheStats(getClientCacheStats());
    const cachedStats = getCacheEntry<any>("settings:memory-stats");
    if (cachedStats?.data) {
      setMemoryStats(cachedStats.data);
      if (cachedStats.isFresh) return;
    }
    let active = true;
    fetch("/api/memory/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (active && res?.data) {
          setMemoryStats(res.data);
          setCacheEntry("settings:memory-stats", res.data, {
            ...CACHE_TTLS.settings,
            tags: ["settings", "memory"],
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTab]);

  const handleExportMemory = async (format: "json" | "markdown") => {
    setExportingFormat(format);
    try {
      const res = await fetch(`/api/memory/export?format=${format}`);
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        format === "markdown"
          ? `lifeos-memory-archive-${new Date().toISOString().slice(0, 10)}.md`
          : `lifeos-memory-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotification({ type: "success", message: `Personal memory ${format.toUpperCase()} export downloaded.` });
    } catch {
      setNotification({ type: "error", message: "Could not export personal memories." });
    } finally {
      setExportingFormat(null);
    }
  };

  const handlePurgeMemories = async () => {
    setPurgingMemory(true);
    try {
      const res = await fetch("/api/memory/purge", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, includeConversations: false }),
      });
      if (!res.ok) throw new Error("Purge failed");
      setConfirmPurge(false);
      const emptyStats = {
        totalMemories: 0,
        activeMemories: 0,
        quarantinedMemories: 0,
        entitiesCount: 0,
        edgesCount: 0,
        sourcesCount: 0,
        estimatedBytes: 0,
      };
      setMemoryStats(emptyStats);
      setCacheEntry("settings:memory-stats", emptyStats, {
        ...CACHE_TTLS.settings,
        tags: ["settings", "memory"],
      });
      invalidateCacheByTags(["memory"]);
      setNotification({ type: "success", message: "All saved memories permanently deleted." });
    } catch {
      setNotification({ type: "error", message: "Failed to delete saved memories." });
    } finally {
      setPurgingMemory(false);
    }
  };

  // -------------------------------------------------------------
  // TAB 1: CONNECTIONS STATE
  // -------------------------------------------------------------
  const [connectedProviders, setConnectedProviders] = useState<ConnectedProvider[]>([]);
  const [availableProviders, setAvailableProviders] = useState<AvailableProvider[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [waitingOAuthProvider, setWaitingOAuthProvider] = useState<string | null>(null);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [cacheStats, setCacheStats] = useState<{ entryCount: number; estimatedBytes: number }>({
    entryCount: 0,
    estimatedBytes: 0,
  });

  // -------------------------------------------------------------
  // TAB 2: PERSONALIZATION & VOICE STATE
  // -------------------------------------------------------------
  const [displayName, setDisplayName] = useState("");
  const [phoneticName, setPhoneticName] = useState("");
  const [pronunciationPreference, setPronunciationPreference] = useState<"auto" | "custom" | "voice_sample">("auto");
  const [rolloverHour, setRolloverHour] = useState(4);
  const [windDownTime, setWindDownTime] = useState<string | null>(null);
  const [savingWindDown, setSavingWindDown] = useState(false);
  const [checkinIntervalHours, setCheckinIntervalHours] = useState<number | null>(null);
  const [savingInterval, setSavingInterval] = useState(false);
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderDay, setReminderDay] = useState(0);
  const [reminderHour, setReminderHour] = useState(9);
  const [dietMode, setDietMode] = useState("recomp");
  const [maintenanceCals, setMaintenanceCals] = useState(2200);
  const [isRecordingSample, setIsRecordingSample] = useState(false);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // -------------------------------------------------------------
  // TAB 3: AMBIENT & VOICE SURFACES STATE
  // -------------------------------------------------------------
  const [wakeWordEnabled, setWakeWordEnabled] = useState(true);
  const [hudEnabledState, setHudEnabledState] = useState(true);
  const [trayEnabled, setTrayEnabled] = useState(true);
  const [hotkeyEnabled, setHotkeyEnabled] = useState(true);
  const [micStatus, setMicStatus] = useState<"IDLE" | "TESTING" | "PASSED" | "DENIED">("IDLE");
  const [micVolume, setMicVolume] = useState<number>(0);

  // -------------------------------------------------------------
  // TAB 4: LOCATIONS & TIMEZONES STATE
  // -------------------------------------------------------------
  const [currentTimezone, setCurrentTimezone] = useState("UTC");
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [isAddingLocation, setIsAddingLocation] = useState(false);
  const [newLocationName, setNewLocationName] = useState("");
  const [newLocationCoord, setNewLocationCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [newLocationVoice, setNewLocationVoice] = useState(true);
  const [geoError, setGeoError] = useState("");

  // -------------------------------------------------------------
  // TAB 5: SIGNALS & AUTOMATIONS STATE
  // -------------------------------------------------------------
  const [signalsList, setSignalsList] = useState<any[]>([]);
  const [categoriesList, setCategoriesList] = useState<any[]>([]);
  const [loadingSignals, setLoadingSignals] = useState(false);
  const [newSignalForm, setNewSignalForm] = useState({
    key: "",
    label: "",
    categoryKey: "",
    inputType: "number",
    direction: "higher_better",
    unit: "",
    target: "",
    min: "",
    max: "",
    step: "",
    dependsOn: "",
  });

  // -------------------------------------------------------------
  // TAB 6: CONNECTED DEVICES STATE
  // -------------------------------------------------------------
  const [sessions, setSessions] = useState<SessionEntry[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // -------------------------------------------------------------
  // TAB 7: WEIGHT & HEALTH HUB STATE
  // -------------------------------------------------------------
  const [weightsData, setWeightsData] = useState<any>(null);
  const [weightOverrides, setWeightOverrides] = useState<any>({});
  const [loadingWeights, setLoadingWeights] = useState(false);

  // -------------------------------------------------------------
  // TAB 8: CUSTOM CATEGORIES STATE
  // -------------------------------------------------------------
  const [newCategoryForm, setNewCategoryForm] = useState({
    key: "",
    label: "",
    order: 0,
  });

  // =============================================================
  // DATA LOADERS & SYNC LIFECYCLE
  // =============================================================

  const applyUserProfile = useCallback((data: UserProfile) => {
    setUser(data);
    if (data.name) setDisplayName(data.name);
    if (data.dietMode) setDietMode(data.dietMode);
    if (data.maintenanceCalories) setMaintenanceCals(data.maintenanceCalories);

    const prefs = data.preferences || {};
    if (prefs.phoneticName !== undefined) setPhoneticName(prefs.phoneticName || "");
    if (prefs.pronunciationPreference) setPronunciationPreference(prefs.pronunciationPreference);
    if (prefs.dayRolloverHour !== undefined) setRolloverHour(prefs.dayRolloverHour);
    setWindDownTime(prefs.windDownTime ?? null);
    setCheckinIntervalHours(prefs.checkinIntervalHours ?? null);
    if (prefs.weightReminderEnabled !== undefined) setReminderEnabled(prefs.weightReminderEnabled);
    if (prefs.weightReminderDay !== undefined) setReminderDay(prefs.weightReminderDay);
    if (prefs.weightReminderHour !== undefined) setReminderHour(prefs.weightReminderHour);
    const extractedAmbient = extractAmbientPrefsFromUser(data);
    if (typeof extractedAmbient.wakeWordEnabled === "boolean") {
      setWakeWordEnabled(extractedAmbient.wakeWordEnabled);
    }
    if (typeof extractedAmbient.hudEnabled === "boolean") {
      setHudEnabledState(extractedAmbient.hudEnabled);
    }
    writeCachedAmbientPrefs(extractedAmbient);
    if (prefs.savedLocations) setLocations(prefs.savedLocations);

    const tz =
      data.settings?.timezone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "UTC";
    setCurrentTimezone(tz);
  }, []);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cachedUser = getCacheEntry<UserProfile>("settings:user");
    if (cachedUser?.data) {
      applyUserProfile(cachedUser.data);
      setLoadingUser(false);
    }

    const cachedConns = getCacheEntry<{
      connected: ConnectedProvider[];
      available: AvailableProvider[];
    }>("settings:connections");
    if (cachedConns?.data) {
      setConnectedProviders(cachedConns.data.connected || []);
      setAvailableProviders(cachedConns.data.available || []);
    }

    const cachedSessions = getCacheEntry<SessionEntry[]>("settings:sessions");
    if (cachedSessions?.data) {
      setSessions(cachedSessions.data);
    }

    const cachedCats = getCacheEntry<any[]>("settings:categories");
    if (cachedCats?.data) {
      setCategoriesList(cachedCats.data);
    }
    const cachedSigs = getCacheEntry<any[]>("settings:signals");
    if (cachedSigs?.data) {
      setSignalsList(cachedSigs.data);
    }

    const cachedWeights = getCacheEntry<any>("settings:weights");
    if (cachedWeights?.data) {
      setWeightsData(cachedWeights.data);
      setWeightOverrides(cachedWeights.data.overrides || {});
    }

    const cachedMemStats = getCacheEntry<any>("settings:memory-stats");
    if (cachedMemStats?.data) {
      setMemoryStats(cachedMemStats.data);
    }

    setCacheStats(getClientCacheStats());
  }, [applyUserProfile]);

  // 1. Load User Profile
  const loadUserProfile = useCallback(
    async (force = false) => {
      const cached = getCacheEntry<UserProfile>("settings:user");
      if (!force && cached?.isFresh) {
        applyUserProfile(cached.data);
        setLoadingUser(false);
        return;
      }
      try {
        if (!cached) setLoadingUser(true);
        const res = await fetch("/api/user", { cache: "no-store" });
        if (res.ok) {
          const data: UserProfile = await res.json();
          applyUserProfile(data);
          setCacheEntry("settings:user", data, {
            ...CACHE_TTLS.settings,
            tags: ["settings"],
          });
          if (isElectronDesktop()) {
            void syncAmbientPrefsToDesktop(extractAmbientPrefsFromUser(data));
          }
        }
      } catch (err) {
        console.error("Failed to load user profile:", err);
      } finally {
        setLoadingUser(false);
      }
    },
    [applyUserProfile]
  );

  // 2. Load Connections
  const loadConnections = useCallback(async (force = false) => {
    const cached = getCacheEntry<{
      connected: ConnectedProvider[];
      available: AvailableProvider[];
    }>("settings:connections");
    if (!force && cached?.isFresh) {
      setConnectedProviders(cached.data.connected || []);
      setAvailableProviders(cached.data.available || []);
      return;
    }
    try {
      if (!cached) setLoadingConnections(true);
      const res = await fetch("/api/connections");
      if (res.ok) {
        const json = await res.json();
        const data = json.data || json;
        const connected = data.connected || [];
        const available = data.available || [];
        setConnectedProviders(connected);
        setAvailableProviders(available);
        setCacheEntry(
          "settings:connections",
          { connected, available },
          { ...CACHE_TTLS.settings, tags: ["settings", "connections"] }
        );
      }
    } catch (err) {
      console.error("Failed to load connections:", err);
    } finally {
      setLoadingConnections(false);
    }
  }, []);

  // 3. Load Sessions
  const loadSessions = useCallback(async (silent = false, force = false) => {
    const cached = getCacheEntry<SessionEntry[]>("settings:sessions");
    if (!force && cached?.isFresh) {
      setSessions(cached.data);
      return;
    }
    if (!silent && !cached) setLoadingSessions(true);
    try {
      const res = await fetch("/api/sessions");
      if (res.ok) {
        const data = await res.json();
        if (data.sessions) {
          setSessions(data.sessions);
          setCacheEntry("settings:sessions", data.sessions, {
            ...CACHE_TTLS.sessions,
            tags: ["settings"],
          });
        }
      }
    } catch (err) {
      console.error("Failed to load sessions:", err);
    } finally {
      if (!silent) setLoadingSessions(false);
    }
  }, []);

  // 4. Load Signals & Categories
  const loadSignalsAndCategories = useCallback(
    async (force = false) => {
      const cachedCats = getCacheEntry<any[]>("settings:categories");
      const cachedSigs = getCacheEntry<any[]>("settings:signals");
      if (!force && cachedCats?.isFresh && cachedSigs?.isFresh) {
        setCategoriesList(cachedCats.data);
        setSignalsList(cachedSigs.data);
        return;
      }
      try {
        if (!cachedCats || !cachedSigs) setLoadingSignals(true);
        const [catRes, sigRes] = await Promise.all([
          fetch("/api/categories"),
          fetch("/api/signals"),
        ]);

        if (catRes.ok) {
          const catData = await catRes.json();
          const cats = catData.categories || [];
          setCategoriesList(cats);
          setCacheEntry("settings:categories", cats, {
            ...CACHE_TTLS.settings,
            tags: ["settings", "daily-log"],
          });
          if (cats.length > 0 && !newSignalForm.categoryKey) {
            setNewSignalForm((f) => ({ ...f, categoryKey: cats[0].key }));
          }
        }

        if (sigRes.ok) {
          const sigData = await sigRes.json();
          const sigs = sigData.signals || [];
          setSignalsList(sigs);
          setCacheEntry("settings:signals", sigs, {
            ...CACHE_TTLS.settings,
            tags: ["settings", "daily-log"],
          });
        }
      } catch (err) {
        console.error("Failed to load signals/categories:", err);
      } finally {
        setLoadingSignals(false);
      }
    },
    [newSignalForm.categoryKey]
  );

  // 5. Load Weights Settings
  const loadWeights = useCallback(async (force = false) => {
    const cached = getCacheEntry<any>("settings:weights");
    if (!force && cached?.isFresh) {
      setWeightsData(cached.data);
      setWeightOverrides(cached.data.overrides || {});
      return;
    }
    try {
      if (!cached) setLoadingWeights(true);
      const res = await fetch("/api/settings");
      if (res.ok) {
        const d = await res.json();
        setWeightsData(d);
        setWeightOverrides(d.overrides || {});
        setCacheEntry("settings:weights", d, {
          ...CACHE_TTLS.settings,
          tags: ["settings", "goals"],
        });
      }
    } catch (err) {
      console.error("Failed to load weights:", err);
    } finally {
      setLoadingWeights(false);
    }
  }, []);

  useEffect(() => {
    void loadUserProfile(false);
    void loadConnections(false);
    void loadSessions(false, false);
    void loadSignalsAndCategories(false);
    void loadWeights(false);

    // Restore ambient voice preferences from localStorage only if not already hydrated from DB profile
    try {
      const cachedProfilePrefs = getCacheEntry<UserProfile>("settings:user")?.data?.preferences;
      const fallbackAmbient = readCachedAmbientPrefs();
      if (
        typeof cachedProfilePrefs?.wakeWordEnabled !== "boolean" &&
        typeof fallbackAmbient.wakeWordEnabled === "boolean"
      ) {
        setWakeWordEnabled(fallbackAmbient.wakeWordEnabled);
      }
      if (
        typeof cachedProfilePrefs?.hudEnabled !== "boolean" &&
        typeof fallbackAmbient.hudEnabled === "boolean"
      ) {
        setHudEnabledState(fallbackAmbient.hudEnabled);
        void setHudEnabled(fallbackAmbient.hudEnabled);
      }
      const savedTray = localStorage.getItem("lifeos_ambient_tray");
      if (savedTray !== null) setTrayEnabled(savedTray === "true");
      const savedHotkey = localStorage.getItem("lifeos_ambient_hotkeys");
      if (savedHotkey !== null) setHotkeyEnabled(savedHotkey === "true");
    } catch {}
  }, [loadUserProfile, loadConnections, loadSessions, loadSignalsAndCategories, loadWeights]);

  // Refresh connections on window focus (after browser OAuth)
  useEffect(() => {
    const onFocus = () => {
      if (activeTab === "connections" || waitingOAuthProvider) {
        void loadConnections(true);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [activeTab, waitingOAuthProvider, loadConnections]);

  // Poll connections briefly while waiting for external browser OAuth
  useEffect(() => {
    if (!waitingOAuthProvider) return;
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        setWaitingOAuthProvider(null);
        return;
      }
      try {
        const res = await fetch("/api/connections");
        if (!res.ok) return;
        const json = await res.json();
        const data = json.data || json;
        const connected: ConnectedProvider[] = data.connected || [];
        const available: AvailableProvider[] = data.available || [];
        const matched = connected.find(
          (c) => c.providerId === waitingOAuthProvider && c.hasToken !== false
        );
        if (matched) {
          setConnectedProviders(connected);
          setAvailableProviders(available);
          setCacheEntry(
            "settings:connections",
            { connected, available },
            { ...CACHE_TTLS.settings, tags: ["settings", "connections"] }
          );
          setWaitingOAuthProvider(null);
          setNotification({ type: "success", message: `${matched.displayName} connected.` });
          setTimeout(() => setNotification(null), 3000);
        }
      } catch {}
    }, 2000);
    return () => clearInterval(interval);
  }, [waitingOAuthProvider]);

  // Real-time auto-poll for sessions when devices tab is active
  useEffect(() => {
    if (activeTab !== "devices") return;
    const interval = setInterval(() => {
      void loadSessions(true, true);
    }, 5000);
    return () => clearInterval(interval);
  }, [activeTab, loadSessions]);

  // =============================================================
  // ACTION HANDLERS
  // =============================================================

  const broadcastSettingsSync = useCallback(() => {
    const seq = Date.now();
    const tags = ["settings", "dashboard", "surface"];
    invalidateCacheByTags(tags);
    try {
      TabSyncCoordinator.getInstance().broadcastInvalidation(tags, seq);
    } catch {}
    void broadcastStateChange({
      tags,
      deliverySeq: seq,
      event: "lifeos:settings-updated",
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("lifeos:invalidate"));
    }
  }, []);

  const handleSaveWindDownTime = async (nextTime: string | null) => {
    const prevTime = windDownTime;
    setWindDownTime(nextTime);
    setSavingWindDown(true);
    try {
      const tz =
        currentTimezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        "UTC";
      const res = await fetch("/api/user", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-timezone": tz,
        },
        body: JSON.stringify({
          preferences: {
            windDownTime: nextTime,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to save wind-down time");
      const result = await res.json().catch(() => null);
      const persisted =
        result?.preferences && "windDownTime" in result.preferences
          ? result.preferences.windDownTime ?? null
          : nextTime;
      setWindDownTime(persisted);
      const cachedUser = getCacheEntry<UserProfile>("settings:user");
      if (cachedUser?.data) {
        setCacheEntry(
          "settings:user",
          {
            ...cachedUser.data,
            preferences: {
              ...(cachedUser.data.preferences || {}),
              windDownTime: persisted,
            },
          },
          { ...CACHE_TTLS.settings, tags: ["settings"] }
        );
      }
      broadcastSettingsSync();
      await loadUserProfile(true);
      setNotification({
        type: "success",
        message: persisted
          ? `Wind-down set to ${formatWindDownDisplay(persisted)}`
          : "Wind-down turned off",
      });
    } catch {
      setWindDownTime(prevTime);
      setNotification({
        type: "error",
        message: "Failed to update wind-down time.",
      });
    } finally {
      setSavingWindDown(false);
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleSaveCheckinInterval = async (hours: 1 | 2 | 3 | 4) => {
    const prev = checkinIntervalHours;
    setCheckinIntervalHours(hours);
    setSavingInterval(true);
    try {
      const tz =
        currentTimezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        "UTC";
      const res = await fetch("/api/user", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-timezone": tz,
        },
        body: JSON.stringify({
          preferences: {
            checkinIntervalHours: hours,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to save check-in cadence");
      const result = await res.json().catch(() => null);
      const persisted =
        result?.preferences && typeof result.preferences.checkinIntervalHours === "number"
          ? result.preferences.checkinIntervalHours
          : hours;
      setCheckinIntervalHours(persisted);
      const cachedUser = getCacheEntry<UserProfile>("settings:user");
      if (cachedUser?.data) {
        setCacheEntry(
          "settings:user",
          {
            ...cachedUser.data,
            preferences: {
              ...(cachedUser.data.preferences || {}),
              checkinIntervalHours: persisted,
            },
          },
          { ...CACHE_TTLS.settings, tags: ["settings"] }
        );
      }
      broadcastSettingsSync();
      await loadUserProfile(true);
      setNotification({
        type: "success",
        message: `Check-in cadence set to every ${persisted}h`,
      });
    } catch {
      setCheckinIntervalHours(prev);
      setNotification({
        type: "error",
        message: "Failed to update check-in cadence.",
      });
    } finally {
      setSavingInterval(false);
      setTimeout(() => setNotification(null), 3000);
    }
  };

  // Save Personalization
  const handleSavePersonalization = async () => {
    setSavingGlobal(true);
    try {
      const tz =
        currentTimezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        "UTC";
      const res = await fetch("/api/user", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-timezone": tz,
        },
        body: JSON.stringify({
          name: displayName.trim(),
          dietMode,
          maintenanceCalories: maintenanceCals,
          preferences: {
            phoneticName: phoneticName.trim(),
            pronunciationPreference,
            dayRolloverHour: rolloverHour,
            windDownTime,
            checkinIntervalHours,
            weightReminderEnabled: reminderEnabled,
            weightReminderDay: reminderDay,
            weightReminderHour: reminderHour,
          },
        }),
      });

      if (res.ok) {
        setNotification({ type: "success", message: "Preferences updated." });
        broadcastSettingsSync();
        void loadUserProfile(true);
      } else {
        throw new Error("Failed to save preferences");
      }
    } catch (err) {
      setNotification({ type: "error", message: "Error saving personalization." });
    } finally {
      setSavingGlobal(false);
      setTimeout(() => setNotification(null), 3000);
    }
  };

  // Timezone Save
  const handleSaveTimezone = async (tz: string) => {
    setCurrentTimezone(tz);
    try {
      await fetch("/api/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: { timezone: tz },
        }),
      });
      setNotification({ type: "success", message: `Timezone updated to ${tz}` });
      invalidateCacheByTags(["settings", "calendar", "dashboard"]);
      void loadUserProfile(true);
    } catch {
      setNotification({ type: "error", message: "Failed to update timezone" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  // Ambient Voice Handlers
  const persistAmbientPreference = useCallback(
    async (patch: { wakeWordEnabled?: boolean; hudEnabled?: boolean }) => {
      try {
        const tz =
          currentTimezone ||
          Intl.DateTimeFormat().resolvedOptions().timeZone ||
          "UTC";
        const res = await fetch("/api/user", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "x-timezone": tz,
          },
          body: JSON.stringify({ preferences: patch }),
        });
        if (!res.ok) throw new Error("Failed to save ambient preference");
        const result = await res.json().catch(() => null);
        const persisted = result?.preferences || {};
        const cachedUser = getCacheEntry<UserProfile>("settings:user");
        if (cachedUser?.data) {
          setCacheEntry(
            "settings:user",
            {
              ...cachedUser.data,
              preferences: {
                ...(cachedUser.data.preferences || {}),
                ...patch,
                ...(typeof persisted.wakeWordEnabled === "boolean"
                  ? { wakeWordEnabled: persisted.wakeWordEnabled }
                  : {}),
                ...(typeof persisted.hudEnabled === "boolean"
                  ? { hudEnabled: persisted.hudEnabled }
                  : {}),
              },
            },
            { ...CACHE_TTLS.settings, tags: ["settings"] }
          );
        }
        broadcastSettingsSync();
      } catch (err) {
        console.warn("Ambient preference DB sync warning:", err);
      }
    },
    [broadcastSettingsSync, currentTimezone]
  );

  const handleWakeWordToggle = async (enabled: boolean) => {
    setWakeWordEnabled(enabled);
    writeCachedAmbientPrefs({ wakeWordEnabled: enabled });
    try {
      if (enabled) {
        await startWakeWord();
      } else {
        await stopWakeWord();
      }
    } catch (err) {
      console.warn("Wake word bridge warning:", err);
    }
    await persistAmbientPreference({ wakeWordEnabled: enabled });
  };

  const handleHudToggle = async (enabled: boolean) => {
    setHudEnabledState(enabled);
    writeCachedAmbientPrefs({ hudEnabled: enabled });
    try {
      await setHudEnabled(enabled);
    } catch (err) {
      console.warn("HUD bridge warning:", err);
    }
    await persistAmbientPreference({ hudEnabled: enabled });
  };

  const testMicrophone = async () => {
    setMicStatus("TESTING");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioContext = new AudioContext();
      const analyser = audioContext.createAnalyser();
      const micSource = audioContext.createMediaStreamSource(stream);
      micSource.connect(analyser);
      analyser.fftSize = 256;
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      let ticks = 0;
      const interval = setInterval(() => {
        analyser.getByteFrequencyData(dataArray);
        const sum = dataArray.reduce((acc, val) => acc + val, 0);
        const avg = Math.min(100, Math.round((sum / dataArray.length) * 1.6));
        setMicVolume(avg);
        ticks++;
        if (ticks >= 30) {
          clearInterval(interval);
          stream.getTracks().forEach((track) => track.stop());
          audioContext.close();
          setMicStatus("PASSED");
          setTimeout(() => setMicStatus("IDLE"), 3500);
        }
      }, 70);
    } catch (err) {
      console.error("Microphone test error:", err);
      setMicStatus("DENIED");
      setTimeout(() => setMicStatus("IDLE"), 4000);
    }
  };

  // Location Geofencing
  const handleCaptureCurrentGeo = () => {
    setGeoError("");
    if (!navigator.geolocation) {
      setGeoError("Geolocation is not supported by your browser");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNewLocationCoord({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        setGeoError(err.message);
      }
    );
  };

  const handleSaveLocation = async () => {
    if (!newLocationName.trim()) return appNotify({ title: "Location name required", tone: "error" });
    if (!newLocationCoord) return appNotify({ title: "Coordinates required", message: "Capture your location first.", tone: "error" });

    const updated = [
      ...locations,
      {
        name: newLocationName.trim(),
        lat: newLocationCoord.lat,
        lng: newLocationCoord.lng,
        radius: 150,
        voiceAssistantEnabled: newLocationVoice,
      },
    ];

    try {
      const res = await fetch("/api/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { savedLocations: updated } }),
      });
      if (res.ok) {
        setLocations(updated);
        setIsAddingLocation(false);
        setNewLocationName("");
        setNewLocationCoord(null);
        invalidateCacheByTags(["settings"]);
        void loadUserProfile(true);
        setNotification({ type: "success", message: "Location saved." });
      }
    } catch {
      setNotification({ type: "error", message: "Failed to save location" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleDeleteLocation = async (idx: number) => {
    const updated = locations.filter((_, i) => i !== idx);
    try {
      await fetch("/api/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { savedLocations: updated } }),
      });
      setLocations(updated);
      invalidateCacheByTags(["settings"]);
      void loadUserProfile(true);
    } catch {
      setNotification({ type: "error", message: "Failed to delete location" });
    }
  };

  // Signals Actions
  const handleAddSignal = async () => {
    if (!newSignalForm.key || !newSignalForm.label || !newSignalForm.categoryKey) {
      appNotify({ title: "Missing fields", message: "Key, label, and category are required.", tone: "error" });
      return;
    }
    try {
      const res = await fetch("/api/signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...newSignalForm,
          target: newSignalForm.target ? Number(newSignalForm.target) : null,
          min: newSignalForm.min ? Number(newSignalForm.min) : null,
          max: newSignalForm.max ? Number(newSignalForm.max) : null,
          step: newSignalForm.step ? Number(newSignalForm.step) : null,
          dependsOn: newSignalForm.dependsOn || null,
        }),
      });
      if (res.ok) {
        setNewSignalForm({
          key: "",
          label: "",
          categoryKey: categoriesList[0]?.key || "",
          inputType: "number",
          direction: "higher_better",
          unit: "",
          target: "",
          min: "",
          max: "",
          step: "",
          dependsOn: "",
        });
        invalidateCacheByTags(["settings", "daily-log"]);
        void loadSignalsAndCategories(true);
        setNotification({ type: "success", message: "Signal created." });
      }
    } catch {
      setNotification({ type: "error", message: "Failed to add signal" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleRemoveSignal = async (key: string) => {
    const ok = await appConfirm({
      title: "Delete signal?",
      description: `Remove "${key}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await fetch(`/api/signals?key=${encodeURIComponent(key)}`, { method: "DELETE" });
      invalidateCacheByTags(["settings", "daily-log"]);
      void loadSignalsAndCategories(true);
    } catch {
      setNotification({ type: "error", message: "Failed to delete signal" });
    }
  };

  // Category Actions
  const handleAddCategory = async () => {
    if (!newCategoryForm.key || !newCategoryForm.label) {
      appNotify({ title: "Missing fields", message: "Key and label are required.", tone: "error" });
      return;
    }
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newCategoryForm),
      });
      if (res.ok) {
        setNewCategoryForm({ key: "", label: "", order: 0 });
        invalidateCacheByTags(["settings", "daily-log"]);
        void loadSignalsAndCategories(true);
        setNotification({ type: "success", message: "Category added." });
      }
    } catch {
      setNotification({ type: "error", message: "Failed to create category" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleRemoveCategory = async (key: string) => {
    const ok = await appConfirm({
      title: "Delete category?",
      description: `Remove "${key}"? Signals in it will need a new category.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await fetch(`/api/categories?key=${encodeURIComponent(key)}`, { method: "DELETE" });
      invalidateCacheByTags(["settings", "daily-log"]);
      void loadSignalsAndCategories(true);
    } catch {
      setNotification({ type: "error", message: "Failed to delete category" });
    }
  };

  // Weight Overrides Actions
  const handleSaveWeights = async () => {
    try {
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(weightOverrides),
      });
      setNotification({ type: "success", message: "Weights saved." });
      invalidateCacheByTags(["settings", "goals", "dashboard"]);
      void loadWeights(true);
    } catch {
      setNotification({ type: "error", message: "Failed to save weight overrides" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleResetWeights = async () => {
    const ok = await appConfirm({
      title: "Reset weights?",
      description: "Restore all weights and thresholds to default values.",
      confirmLabel: "Reset",
      tone: "amber",
    });
    if (!ok) return;
    try {
      await fetch("/api/settings", { method: "DELETE" });
      invalidateCacheByTags(["settings", "goals", "dashboard"]);
      void loadWeights(true);
      setNotification({ type: "success", message: "Weights reset to defaults." });
    } catch {
      setNotification({ type: "error", message: "Failed to reset weights" });
    } finally {
      setTimeout(() => setNotification(null), 3000);
    }
  };

  // Connect a provider directly from the unified grid
  const handleConnectProvider = async (providerId: string) => {
    setActionLoading(providerId);
    try {
      const runtimeInfo = await getDesktopRuntimeInfo();
      const oauthSource = runtimeInfo
        ? runtimeInfo.isPackaged
          ? "desktop_prod"
          : "desktop_dev"
        : "web";

      if (providerId === "spotify") {
        const origin =
          typeof window !== "undefined" && window.location.origin.startsWith("http")
            ? window.location.origin.includes("localhost")
              ? window.location.origin.replace("localhost", "127.0.0.1")
              : window.location.origin
            : "http://127.0.0.1:3456";
        await openExternalUrl(`${origin}/api/connections/spotify/authorize?source=${oauthSource}`);
        setWaitingOAuthProvider("spotify");
        setNotification({
          type: "success",
          message: "Complete Spotify sign-in in your browser.",
        });
        return;
      }

      const res = await fetch(`/api/connections/${encodeURIComponent(providerId)}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson?.error?.message || "Failed to connect");
      }

      invalidateCacheByTags(["settings", "connections"]);
      await loadConnections(true);

      const isGoogleProvider = providerId.startsWith("google_") || providerId === "gmail";
      if (isGoogleProvider) {
        const latest = getCacheEntry<{ connected: ConnectedProvider[] }>("settings:connections");
        const matched = latest?.data?.connected?.find((c) => c.providerId === providerId);
        if (matched && matched.hasToken === false) {
          const origin =
            typeof window !== "undefined" && window.location.origin.startsWith("http")
              ? window.location.origin
              : "http://localhost:3456";
          await openExternalUrl(`${origin}/api/connections/google/authorize?source=${oauthSource}`);
          setWaitingOAuthProvider(providerId);
          setNotification({
            type: "success",
            message: "Complete Google sign-in in your browser.",
          });
          return;
        }
      }

      setNotification({ type: "success", message: "Service connected." });
    } catch (err: any) {
      setNotification({
        type: "error",
        message: err?.message || "Failed to connect service.",
      });
    } finally {
      setActionLoading(null);
      setTimeout(() => setNotification(null), 3500);
    }
  };

  // Disconnect a connection
  const handleDisconnectProvider = async (providerId: string) => {
    setActionLoading(providerId);
    try {
      await fetch(`/api/connections/${encodeURIComponent(providerId)}`, {
        method: "DELETE",
      });
      setConnectedProviders((prev) => {
        const nextConnected = prev.filter((c) => c.providerId !== providerId);
        setCacheEntry(
          "settings:connections",
          { connected: nextConnected, available: availableProviders },
          { ...CACHE_TTLS.settings, tags: ["settings", "connections"] }
        );
        return nextConnected;
      });
      invalidateCacheByTags(["settings", "connections"]);
      await loadConnections(true);
      setNotification({ type: "success", message: "Service disconnected." });
    } catch {
      setNotification({ type: "error", message: "Failed to disconnect service." });
    } finally {
      setActionLoading(null);
      setTimeout(() => setNotification(null), 3000);
    }
  };

  // Sign out, revoke server session row, and clear local cache
  const handleSignOut = async () => {
    const ok = await appConfirm({
      title: "Sign out?",
      description: "Clear local cache and sign out on this device.",
      confirmLabel: "Sign out",
      tone: "danger",
    });
    if (ok) {
      await fetch("/api/sessions/current", { method: "DELETE" }).catch(() => {});
      clearAllClientCache();
      try {
        sessionStorage.clear();
      } catch {}
      await signOut({ callbackUrl: "/login" });
    }
  };

  // =============================================================
  // UI RENDER HELPERS
  // =============================================================

  const avatarUrl = user?.avatar || session?.user?.image || null;
  const resolvedName = displayName || user?.name || session?.user?.name || "";
  const resolvedEmail = user?.email || session?.user?.email || "";

  useEffect(() => {
    setAvatarLoadError(false);
  }, [avatarUrl]);

  const unifiedProviders = useMemo(() => {
    const byId = new Map<
      string,
      {
        providerId: string;
        displayName: string;
        category: string;
        iconName: string;
        connectedAccount?: string;
        isConnected: boolean;
      }
    >();

    for (const ap of availableProviders) {
      byId.set(ap.providerId, {
        providerId: ap.providerId,
        displayName: ap.displayName,
        category: ap.category,
        iconName: ap.iconName,
        isConnected: false,
      });
    }

    for (const cp of connectedProviders) {
      byId.set(cp.providerId, {
        providerId: cp.providerId,
        displayName: cp.displayName,
        category: cp.category,
        iconName: cp.iconName,
        connectedAccount: cp.connectedAccount,
        isConnected: true,
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (a.isConnected !== b.isConnected) return a.isConnected ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [connectedProviders, availableProviders]);

  const categories: { id: SettingsCategory; label: string; icon: any }[] = [
    { id: "connections", label: "Connections", icon: Plug },
    { id: "personalization", label: "Profile & Voice", icon: Sparkles },
    { id: "security", label: "Account & Security", icon: Lock },
    { id: "models", label: "Voice Models", icon: Cpu },
    { id: "ambient", label: "Ambient & HUD", icon: Sliders },
    { id: "locations", label: "Locations & Time", icon: MapPin },
    { id: "signals", label: "Signals", icon: Radio },
    { id: "devices", label: "Devices", icon: Laptop },
    { id: "weights", label: "Weights", icon: Scale },
    { id: "categories", label: "Categories", icon: Tags },
    { id: "privacy", label: "Data & Privacy", icon: ShieldCheck },
    { id: "developer", label: "Developer", icon: Code2 },
  ];

  const effectiveWeights = weightsData?.effective || {};
  const goalWeights = effectiveWeights?.goals?.pressureWeights || {};
  const phaseThresholds = effectiveWeights?.phases?.thresholds || {};

  return (
    <div className="flex h-full w-full bg-[#111113] text-[#F7F5F0] overflow-hidden select-none font-sans">
      {/* Toast Notification Banner */}
      {notification && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl border flex items-center gap-2 text-xs font-mono shadow-2xl transition-all animate-in fade-in duration-200 ${
            notification.type === "success"
              ? "bg-[#1E1F24] border-emerald-500/40 text-emerald-400"
              : "bg-[#1E1F24] border-rose-500/40 text-rose-400"
          }`}
        >
          {notification.type === "success" ? <Check size={14} /> : <AlertCircle size={14} />}
          <span>{notification.message}</span>
        </div>
      )}

      {/* Modern Studio Left Sidebar Tabs */}
      <aside className="w-64 border-r border-[#23242A] bg-[#141416] p-4 flex flex-col justify-between shrink-0">
        <div className="space-y-6">
          {/* User Profile Card Header */}
          <div className="px-2 pt-2">
            <div className="flex items-center gap-3">
              {avatarUrl && !avatarLoadError ? (
                <img
                  src={avatarUrl}
                  alt={resolvedName || "Profile"}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarLoadError(true)}
                  className="w-10 h-10 rounded-full object-cover border border-[#2A2B33] shrink-0 bg-[#1B1C22]"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[#22232A] border border-[#2E303A] flex items-center justify-center font-semibold text-sm text-[#F7F5F0] shrink-0">
                  {resolvedName ? resolvedName.charAt(0).toUpperCase() : "U"}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#F7F5F0] truncate flex items-center gap-1.5">
                  {resolvedName ? (
                    <>
                      <span className="truncate">{resolvedName}</span>
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    </>
                  ) : (
                    <span className="h-3.5 w-24 rounded bg-[#23242A] animate-pulse inline-block" />
                  )}
                </div>
                <div className="text-[11px] text-[#85827A] truncate">
                  {resolvedEmail || (loadingUser ? "Loading…" : "Account")}
                </div>
              </div>
            </div>
          </div>

          {/* Nav Categories */}
          <nav className="space-y-1">
            <div className="text-[11px] font-medium text-[#85827A] px-3 mb-2">
              Settings
            </div>
            {categories.map((cat) => {
              const Icon = cat.icon;
              const active = activeTab === cat.id;

              return (
                <button
                  key={cat.id}
                  onClick={() => setActiveTab(cat.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer relative group ${
                    active
                      ? "bg-[#1E1F24] border border-[#32343D] text-[#F7F5F0] shadow-sm font-medium"
                      : "text-[#C5C2BA] hover:bg-[#17171A] hover:text-[#F7F5F0]"
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 bg-[#D98B2B] rounded-r-full" />
                  )}
                  <Icon
                    size={16}
                    className={active ? "text-[#D98B2B]" : "text-[#85827A] group-hover:text-[#C5C2BA]"}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs truncate">{cat.label}</div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Status */}
        <div className="px-2 pt-4 border-t border-[#23242A]/60">
          <div className="flex items-center gap-2 text-[11px] text-[#85827A]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Synced</span>
          </div>
        </div>
      </aside>

      {/* Main Configuration Content Canvas */}
      <section className="flex-1 overflow-y-auto px-8 py-6 max-w-5xl custom-h-scrollbar">
        {/* Header */}
        <div className="mb-6 pb-4 border-b border-[#23242A] flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#F7F5F0]">
              {categories.find((c) => c.id === activeTab)?.label}
            </h1>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#2A2B33] bg-[#17171A] text-[#C5C2BA] hover:text-rose-400 hover:border-rose-500/30 hover:bg-rose-500/10 text-xs font-medium transition-colors cursor-pointer"
            title="Sign out"
          >
            <Power size={13} />
            <span>Sign out</span>
          </button>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: CONNECTIONS (UNIFIED 3-COLUMN GRID)                                */}
        {/* ========================================================================= */}
        {activeTab === "connections" && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">
                    Services
                  </h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    {connectedProviders.length} connected · {unifiedProviders.length} total
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => router.push("/settings/connections")}
                    className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs text-[#C5C2BA] hover:text-[#F7F5F0] transition cursor-pointer"
                  >
                    Advanced setup
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadConnections(true)}
                    className="p-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-[#C5C2BA] hover:text-[#F7F5F0] transition cursor-pointer"
                    title="Refresh services"
                  >
                    <RefreshCw size={13} className={loadingConnections ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              {unifiedProviders.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <div
                      key={i}
                      className="h-28 rounded-xl bg-[#111113] border border-[#23242A] animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {unifiedProviders.map((item) => {
                    const isBusy = actionLoading === item.providerId;
                    return (
                      <div
                        key={item.providerId}
                        className={`p-3.5 rounded-xl bg-[#111113] border flex flex-col justify-between gap-3 transition ${
                          item.isConnected
                            ? "border-[#2D332F] hover:border-[#3A443D]"
                            : "border-[#23242A] hover:border-[#32343D]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-[#1A1B20] border border-[#26272F] flex items-center justify-center shrink-0">
                              <ProviderBrandIcon
                                providerId={item.providerId}
                                iconName={item.iconName}
                                size={20}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[#F7F5F0] truncate">
                                {item.displayName}
                              </div>
                              <div className="text-[11px] text-[#85827A] truncate">
                                {item.isConnected
                                  ? item.connectedAccount || "Connected"
                                  : item.category}
                              </div>
                            </div>
                          </div>

                          {item.isConnected && (
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 mt-1.5"
                              title="Connected"
                            />
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            item.isConnected
                              ? void handleDisconnectProvider(item.providerId)
                              : void handleConnectProvider(item.providerId)
                          }
                          className={`w-full py-1.5 px-3 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                            item.isConnected
                              ? "bg-[#191A1F] hover:bg-rose-500/15 text-[#A3A098] hover:text-rose-300 border border-[#282930] hover:border-rose-500/30"
                              : "bg-[#1E1F25] hover:bg-[#D98B2B] text-[#F7F5F0] hover:text-[#111113] border border-[#2C2D36] hover:border-[#D98B2B]"
                          }`}
                        >
                          {isBusy
                            ? item.isConnected
                              ? "Disconnecting..."
                              : "Connecting..."
                            : item.isConnected
                            ? "Disconnect"
                            : "Connect"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: PERSONALIZATION & VOICE                                            */}
        {/* ========================================================================= */}
        {activeTab === "models" && (
          <div className="animate-in fade-in duration-200">
            <VoiceModelsPanel />
          </div>
        )}

        {activeTab === "security" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <PasswordSecurityCard
              email={resolvedEmail}
              hasPassword={Boolean(user?.hasPassword)}
              loadingUser={loadingUser}
              onPasswordSaved={() => {
                setUser((prev) => {
                  const next = prev ? { ...prev, hasPassword: true } : { hasPassword: true };
                  setCacheEntry("settings:user", next, {
                    ...CACHE_TTLS.settings,
                    tags: ["settings"],
                  });
                  return next;
                });
                void loadUserProfile(true);
                void loadSessions(true);
              }}
              onNotify={(n) => {
                setNotification(n);
                setTimeout(() => setNotification(null), 3500);
              }}
            />

            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-[#F7F5F0]">
                  Signed-in Devices ({sessions.length || 1})
                </div>
                <div className="text-[11px] text-[#85827A] mt-0.5">
                  Changing your password automatically signs out your other devices.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("devices")}
                className="px-3.5 py-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs font-medium text-[#F7F5F0] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <span>Manage Devices</span>
                <ChevronRight size={13} className="text-[#D98B2B]" />
              </button>
            </div>
          </div>
        )}

        {activeTab === "personalization" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#F7F5F0] pb-2 border-b border-[#23242A]">
                Profile &amp; Schedule
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#85827A] mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl px-3.5 py-2 text-xs text-[#F7F5F0] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs text-[#85827A] mb-1.5">
                    Pronunciation (optional)
                  </label>
                  <input
                    type="text"
                    value={phoneticName}
                    onChange={(e) => setPhoneticName(e.target.value)}
                    placeholder="How Aven should pronounce your name"
                    className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl px-3.5 py-2 text-xs text-[#F7F5F0] outline-none"
                  />
                </div>
              </div>

              {/* Day Rollover Hour */}
              <div className="pt-2">
                <label className="block text-xs text-[#85827A] mb-2">
                  Day Reset Hour ({rolloverHour}:00 AM)
                </label>
                <div className="grid grid-cols-6 sm:grid-cols-12 gap-1 bg-[#111113] p-1.5 rounded-xl border border-[#23242A]">
                  {Array.from({ length: 13 }).map((_, h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setRolloverHour(h)}
                      className={`py-1.5 rounded-lg text-xs font-mono transition-all text-center cursor-pointer ${
                        rolloverHour === h
                          ? "bg-[#D98B2B] text-[#111113] font-bold shadow-md"
                          : "text-[#85827A] hover:text-[#F7F5F0]"
                      }`}
                    >
                      {h}h
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#85827A] mt-1">
                  Sets when incomplete tasks roll over to the next day.
                </p>
              </div>

              {/* Evening Wind-Down */}
              <div className="pt-2 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Evening Wind-Down
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    {windDownTime
                      ? "Aven evening check-in appears at this time."
                      : "Off — select a time to enable the evening check-in."}
                  </div>
                </div>
                <WindDownTimePicker
                  value={windDownTime}
                  onChange={handleSaveWindDownTime}
                  saving={savingWindDown}
                />
              </div>

              {/* Energy Check-In Cadence */}
              <div className="pt-2 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Energy Check-In Cadence
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    How often Aven asks for your energy &amp; stress pulse.
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 bg-[#111113] p-1 rounded-xl border border-[#23242A] shrink-0">
                  {([1, 2, 3, 4] as const).map((hrs) => {
                    const active = (checkinIntervalHours ?? 4) === hrs;
                    return (
                      <button
                        key={hrs}
                        type="button"
                        disabled={savingInterval}
                        onClick={() => void handleSaveCheckinInterval(hrs)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-all cursor-pointer disabled:opacity-60 ${
                          active
                            ? "bg-[#D98B2B] text-[#111113] font-bold shadow-sm"
                            : "text-[#85827A] hover:text-[#F7F5F0]"
                        }`}
                      >
                        {hrs}h
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Diet Mode & Calorie Baseline */}
              <div className="pt-2">
                <label className="block text-xs text-[#85827A] mb-2">
                  Nutrition Goal
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {DIET_MODES.map((dm) => (
                    <button
                      key={dm.id}
                      type="button"
                      onClick={() => setDietMode(dm.id)}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        dietMode === dm.id
                          ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#ffb86c]"
                          : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#C5C2BA]"
                      }`}
                    >
                      <div className="text-xs font-bold">{dm.label}</div>
                      <div className="text-[10px] mt-0.5 opacity-80 leading-tight">{dm.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Maintenance Calories */}
              <div className="pt-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">Daily Calorie Target</div>
                  <div className="text-[11px] text-[#85827A]">
                    Baseline used for meal tracking
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={maintenanceCals}
                    onChange={(e) => setMaintenanceCals(Number(e.target.value))}
                    className="w-24 bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl px-3 py-1.5 text-xs text-[#F7F5F0] text-center font-mono outline-none"
                  />
                  <span className="text-xs text-[#85827A] font-mono">kcal/day</span>
                </div>
              </div>

              {/* Password shortcut in Profile & Voice */}
              <div className="pt-2 border-t border-[#23242A]/70 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Account Password
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    {user?.hasPassword
                      ? "Password is set — change it anytime."
                      : "Google sign-in only — set a password to sign in with email too."}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("security")}
                  className="px-3.5 py-1.5 rounded-xl bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] hover:border-[#D98B2B]/50 text-xs font-medium text-[#D98B2B] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <span>{user?.hasPassword ? "Change Password" : "Set Password"}</span>
                  <ChevronRight size={13} />
                </button>
              </div>

              <div className="pt-3 border-t border-[#23242A] flex justify-end">
                <button
                  type="button"
                  onClick={handleSavePersonalization}
                  disabled={savingGlobal}
                  className="px-5 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] font-mono text-xs font-bold transition shadow-md active:scale-95 cursor-pointer"
                >
                  {savingGlobal ? "Saving..." : "Save Preferences"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: AMBIENT & VOICE SURFACES                                           */}
        {/* ========================================================================= */}
        {activeTab === "ambient" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#F7F5F0] pb-2 border-b border-[#23242A]">
                Voice &amp; Floating HUD
              </h2>

              {/* Wake Word */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#111113] border border-[#23242A]">
                <div>
                  <div className="text-xs font-semibold text-[#F7F5F0]">Wake Word ("Hey Aven")</div>
                  <div className="text-[11px] text-[#85827A]">
                    Listens locally on your device.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleWakeWordToggle(!wakeWordEnabled)}
                  className={`px-3 py-1 rounded-full text-xs font-mono font-semibold transition cursor-pointer border ${
                    wakeWordEnabled
                      ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                      : "bg-[#1E1F24] text-[#85827A] border-[#282930]"
                  }`}
                >
                  {wakeWordEnabled ? "ENABLED" : "MUTED"}
                </button>
              </div>

              {/* Aven Dynamic HUD */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#111113] border border-[#23242A]">
                <div>
                  <div className="text-xs font-semibold text-[#F7F5F0]">Floating HUD</div>
                  <div className="text-[11px] text-[#85827A]">
                    Quick voice &amp; capture pill on your desktop.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleHudToggle(!hudEnabledState)}
                  className={`px-3 py-1 rounded-full text-xs font-mono font-semibold transition cursor-pointer border ${
                    hudEnabledState
                      ? "bg-[#D98B2B]/20 text-[#ffb86c] border-[#D98B2B]/40"
                      : "bg-[#1E1F24] text-[#85827A] border-[#282930]"
                  }`}
                >
                  {hudEnabledState ? "ACTIVE" : "DISABLED"}
                </button>
              </div>

              {/* Microphone Diagnostics */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-semibold text-[#F7F5F0]">Microphone Audio Feed Diagnostics</div>
                  <button
                    type="button"
                    onClick={testMicrophone}
                    disabled={micStatus === "TESTING"}
                    className="px-3 py-1 rounded-lg bg-[#1E1F24] hover:bg-[#282930] text-xs font-mono text-[#ffb86c] border border-[#23242A] transition cursor-pointer"
                  >
                    {micStatus === "TESTING" ? "Testing Audio..." : "Run Mic Test"}
                  </button>
                </div>
                <div className="h-2 w-full bg-[#111113] rounded-full overflow-hidden border border-[#23242A]">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 via-[#D98B2B] to-rose-500 transition-all duration-75"
                    style={{ width: `${micVolume}%` }}
                  />
                </div>
                <p className="text-[10px] text-[#85827A] font-mono mt-1">
                  Status: {micStatus === "PASSED" ? "Microphone input verified" : micStatus}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 4: LOCATIONS & TIMEZONES                                              */}
        {/* ========================================================================= */}
        {activeTab === "locations" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {/* Timezone Configuration */}
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">Timezone</h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    Used for your calendar, tasks, and daily check-ins.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
                    handleSaveTimezone(localTz);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] hover:border-[#ffb86c]/40 text-xs font-mono text-[#ffb86c] transition cursor-pointer"
                >
                  Detect from Device
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-[#85827A] mb-1.5">
                    Current Active Timezone
                  </label>
                  <select
                    value={currentTimezone}
                    onChange={(e) => handleSaveTimezone(e.target.value)}
                    className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none font-mono"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-3 rounded-xl bg-[#111113] border border-[#23242A]">
                  <div className="text-[10px] uppercase font-mono text-[#85827A]">Local Time in {currentTimezone}</div>
                  <div className="text-base font-bold font-mono text-[#F7F5F0] mt-0.5">
                    {new Date().toLocaleTimeString("en-US", {
                      timeZone: currentTimezone,
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Geofencing Quiet Zones */}
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">Quiet Zones</h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    Mute voice prompts automatically in selected places.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddingLocation(!isAddingLocation)}
                  className="px-3 py-1.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-mono font-bold transition cursor-pointer"
                >
                  {isAddingLocation ? "Cancel" : "+ Add Zone"}
                </button>
              </div>

              {isAddingLocation && (
                <div className="p-4 rounded-xl bg-[#111113] border border-[#23242A] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Zone name (e.g. Home, Office, Gym)"
                      value={newLocationName}
                      onChange={(e) => setNewLocationName(e.target.value)}
                      className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCaptureCurrentGeo}
                      className="px-3 py-2 bg-[#1E1F24] hover:bg-[#282930] text-xs text-[#ffb86c] border border-[#282930] rounded-xl flex items-center justify-center gap-1.5 font-mono cursor-pointer"
                    >
                      <MapPin size={13} />
                      <span>
                        {newLocationCoord
                          ? `${newLocationCoord.lat.toFixed(4)}, ${newLocationCoord.lng.toFixed(4)}`
                          : "Capture Current GPS"}
                      </span>
                    </button>
                  </div>
                  {geoError && <div className="text-[11px] text-rose-400 font-mono">{geoError}</div>}
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSaveLocation}
                      className="px-4 py-1.5 rounded-xl bg-[#D98B2B] text-[#111113] font-bold text-xs font-mono cursor-pointer"
                    >
                      Save Zone
                    </button>
                  </div>
                </div>
              )}

              {locations.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#85827A] font-mono">
                  No geofenced zones configured.
                </div>
              ) : (
                <div className="space-y-2">
                  {locations.map((loc, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3 rounded-xl bg-[#111113] border border-[#23242A]"
                    >
                      <div className="flex items-center gap-3">
                        <MapPin size={16} className="text-[#D98B2B]" />
                        <div>
                          <div className="text-xs font-semibold text-[#F7F5F0]">{loc.name}</div>
                          <div className="text-[10px] text-[#85827A] font-mono">
                            {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)} • Radius: {loc.radius}m
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteLocation(idx)}
                        className="p-1.5 rounded-lg text-[#85827A] hover:text-rose-400 transition cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: SIGNALS & AUTOMATIONS                                              */}
        {/* ========================================================================= */}
        {activeTab === "signals" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">
                    Signals ({signalsList.length})
                  </h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    Custom metrics tracked in your daily check-ins.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadSignalsAndCategories(true)}
                  className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] text-xs font-mono text-[#ffb86c] border border-[#23242A] transition cursor-pointer"
                >
                  <RefreshCw size={12} className={loadingSignals ? "animate-spin" : ""} />
                </button>
              </div>

              {/* Add New Signal Form */}
              <div className="p-4 rounded-xl bg-[#111113] border border-[#23242A] space-y-3">
                <div className="text-xs font-bold font-mono uppercase text-[#D98B2B] tracking-wider">
                  + Add New Signal
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    placeholder="Key (e.g. gym.steps)"
                    value={newSignalForm.key}
                    onChange={(e) => setNewSignalForm({ ...newSignalForm, key: e.target.value })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Label (e.g. Daily Steps)"
                    value={newSignalForm.label}
                    onChange={(e) => setNewSignalForm({ ...newSignalForm, label: e.target.value })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none"
                  />
                  <select
                    value={newSignalForm.categoryKey}
                    onChange={(e) => setNewSignalForm({ ...newSignalForm, categoryKey: e.target.value })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none font-mono"
                  >
                    {categoriesList.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAddSignal}
                    className="px-4 py-1.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] font-bold text-xs font-mono transition cursor-pointer"
                  >
                    Create Signal
                  </button>
                </div>
              </div>

              {/* Signals List */}
              <div className="space-y-2">
                {signalsList.map((s) => (
                  <div
                    key={s.key}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#111113] border border-[#23242A]"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#F7F5F0]">{s.label}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1E1F24] text-[#85827A] border border-[#282930]">
                          {s.categoryKey}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#85827A] font-mono mt-0.5">
                        Key: {s.key} • Type: {s.inputType} • Direction: {s.direction}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSignal(s.key)}
                      className="p-1.5 rounded-lg text-[#85827A] hover:text-rose-400 transition cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 6: CONNECTED DEVICES (REAL DYNAMIC SESSION MANAGEMENT)                */}
        {/* ========================================================================= */}
        {activeTab === "devices" && (
          <DevicesPanel
            onNotify={(n) => {
              setNotification(n);
              setTimeout(() => setNotification(null), 3500);
            }}
            onSessionsChange={(list) => setSessions(list as any)}
          />
        )}

        {/* ========================================================================= */}
        {/* TAB 7: WEIGHT & HEALTH HUB (REAL WEIGHT OVERRIDES)                        */}
        {/* ========================================================================= */}
        {activeTab === "weights" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">Goal Weights</h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    Adjust how strongly each goal type affects daily priority.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetWeights}
                    className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs font-mono text-[#85827A] hover:text-[#F7F5F0] transition cursor-pointer"
                  >
                    Reset Defaults
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveWeights}
                    className="px-4 py-1.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-mono font-bold transition cursor-pointer"
                  >
                    Save Weights
                  </button>
                </div>
              </div>

              {/* Goal Weights Inputs */}
              <div className="space-y-3 pt-1">
                <div className="text-xs font-bold font-mono uppercase text-[#D98B2B] tracking-wider">
                  Goal Pressure Multipliers
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {Object.entries(goalWeights).map(([type, weight]) => (
                    <div key={type} className="p-3 rounded-xl bg-[#111113] border border-[#23242A]">
                      <div className="text-[11px] font-mono capitalize text-[#85827A] mb-1">{type}</div>
                      <input
                        type="number"
                        step="0.1"
                        value={weightOverrides?.goals?.pressureWeights?.[type] ?? (weight as number)}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setWeightOverrides((prev: any) => ({
                            ...prev,
                            goals: {
                              ...prev.goals,
                              pressureWeights: {
                                ...prev.goals?.pressureWeights,
                                [type]: val,
                              },
                            },
                          }));
                        }}
                        className="w-full bg-[#17171A] border border-[#282930] rounded-lg px-2.5 py-1.5 text-xs text-[#F7F5F0] font-mono outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 8: CUSTOM CATEGORIES (REAL API)                                       */}
        {/* ========================================================================= */}
        {activeTab === "categories" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#23242A]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F7F5F0]">
                    Categories ({categoriesList.length})
                  </h2>
                  <p className="text-xs text-[#85827A] mt-0.5">
                    Organize your daily check-in signals into groups.
                  </p>
                </div>
              </div>

              {/* Add Category Form */}
              <div className="p-4 rounded-xl bg-[#111113] border border-[#23242A] space-y-3">
                <div className="text-xs font-bold font-mono uppercase text-[#D98B2B] tracking-wider">
                  + Add Life Category
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    placeholder="Key (e.g. discipline)"
                    value={newCategoryForm.key}
                    onChange={(e) => setNewCategoryForm({ ...newCategoryForm, key: e.target.value })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Label (e.g. Discipline)"
                    value={newCategoryForm.label}
                    onChange={(e) => setNewCategoryForm({ ...newCategoryForm, label: e.target.value })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none"
                  />
                  <input
                    type="number"
                    placeholder="Order"
                    value={newCategoryForm.order}
                    onChange={(e) => setNewCategoryForm({ ...newCategoryForm, order: Number(e.target.value) })}
                    className="bg-[#17171A] border border-[#282930] rounded-xl px-3 py-2 text-xs text-[#F7F5F0] outline-none font-mono"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAddCategory}
                    className="px-4 py-1.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] font-bold text-xs font-mono transition cursor-pointer"
                  >
                    Add Category
                  </button>
                </div>
              </div>

              {/* Categories List */}
              <div className="space-y-2">
                {categoriesList.map((cat) => (
                  <div
                    key={cat.key}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#111113] border border-[#23242A]"
                  >
                    <div>
                      <div className="text-xs font-semibold text-[#F7F5F0]">{cat.label}</div>
                      <div className="text-[10px] text-[#85827A] font-mono">
                        Key: {cat.key} • Order: {cat.order}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCategory(cat.key)}
                      className="p-1.5 rounded-lg text-[#85827A] hover:text-rose-400 transition cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 9: DATA & PRIVACY                                                     */}
        {/* ========================================================================= */}
        {activeTab === "privacy" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-5">
              <h2 className="text-sm font-semibold text-[#F7F5F0] pb-2 border-b border-[#23242A]">
                Storage &amp; Data
              </h2>

              {/* Local Client Cache */}
              <div className="p-4 rounded-xl bg-[#111113] border border-[#23242A] flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">Local App Cache</div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    {cacheStats.entryCount} cached entries · {(cacheStats.estimatedBytes / 1024).toFixed(1)} KB on this device
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearAllClientCache();
                    setCacheStats(getClientCacheStats());
                    setNotification({ type: "success", message: "Local cache cleared." });
                    setTimeout(() => setNotification(null), 2500);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs text-[#F7F5F0] transition cursor-pointer"
                >
                  Clear cache
                </button>
              </div>

              {/* Personal Memory Storage */}
              <div className="p-4 rounded-xl bg-[#111113] border border-[#23242A] space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-medium text-[#F7F5F0]">Personal Memory</div>
                  <span className="text-xs font-mono text-[#D98B2B]">
                    {memoryStats
                      ? `${memoryStats.activeMemories} active · ${(memoryStats.estimatedBytes / 1024).toFixed(1)} KB`
                      : "Loading..."}
                  </span>
                </div>
                <div className="w-full bg-[#1E1F24] h-1.5 rounded-full overflow-hidden">
                  <div
                    className="bg-[#D98B2B] h-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(4, memoryStats ? Math.round((memoryStats.activeMemories / 200) * 100) : 8))}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-[#85827A]">
                  {memoryStats
                    ? `${memoryStats.entitiesCount} people & projects · ${memoryStats.edgesCount} connections · ${memoryStats.sourcesCount} saved sources`
                    : "Loading memory summary..."}
                </p>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">Export Personal Data</div>
                  <div className="text-[11px] text-[#85827A]">
                    Download your saved memories, people, connections, and sources.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={exportingFormat !== null}
                    onClick={() => handleExportMemory("markdown")}
                    className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs text-[#F7F5F0] transition cursor-pointer disabled:opacity-50"
                  >
                    {exportingFormat === "markdown" ? "Exporting..." : "Export Markdown"}
                  </button>
                  <button
                    type="button"
                    disabled={exportingFormat !== null}
                    onClick={() => handleExportMemory("json")}
                    className="px-3 py-1.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] text-xs text-[#F7F5F0] transition cursor-pointer disabled:opacity-50"
                  >
                    {exportingFormat === "json" ? "Exporting..." : "Export JSON"}
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-[#23242A] flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-rose-400">Delete All Saved Memories</div>
                  <div className="text-[11px] text-[#85827A]">
                    Permanently erases saved memories, connections, and sources (chat history stays intact).
                  </div>
                </div>
                {confirmPurge ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={purgingMemory}
                      onClick={handlePurgeMemories}
                      className="px-3 py-1.5 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs text-rose-300 rounded-xl transition cursor-pointer"
                    >
                      {purgingMemory ? "Deleting..." : "Confirm Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPurge(false)}
                      className="px-3 py-1.5 bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] rounded-xl transition cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmPurge(true)}
                    className="px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs text-rose-400 rounded-xl transition cursor-pointer"
                  >
                    Delete Memories
                  </button>
                )}
              </div>

              <div className="pt-4 border-t border-[#23242A] flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-rose-400">Sign Out</div>
                  <div className="text-[11px] text-[#85827A]">
                    Signs out and clears local cached data from this device.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-4 py-2 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-medium text-rose-400 rounded-xl transition cursor-pointer"
                >
                  Sign Out &amp; Clear Cache
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 10: DEVELOPER OPTIONS                                                 */}
        {/* ========================================================================= */}
        {activeTab === "developer" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-5">
              <div className="pb-2 border-b border-[#23242A]">
                <h2 className="text-sm font-semibold text-[#F7F5F0]">
                  Developer Options
                </h2>
                <p className="text-[11px] text-[#85827A] mt-1">
                  Preview right-edge desktop tray cards on demand without writing test check-ins to your database.
                </p>
              </div>

              <div className="flex items-center justify-between gap-4 py-2">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Energy &amp; Stress Pulse Card
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    Summon the side-tray energy and stress check-in card immediately.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={devPreviewKind === "ENERGY_STRESS_PULSE"}
                  onClick={() => toggleDevTrayPreview("ENERGY_STRESS_PULSE")}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    devPreviewKind === "ENERGY_STRESS_PULSE"
                      ? "bg-[#E29D52] border-[#E29D52]"
                      : "bg-[#111113] border-[#2A2B33]"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                      devPreviewKind === "ENERGY_STRESS_PULSE"
                        ? "translate-x-5 bg-[#111113]"
                        : "translate-x-1 bg-stone-400"
                    }`}
                  />
                </button>
              </div>

              <div className="pt-4 border-t border-[#23242A] flex items-center justify-between gap-4 py-2">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Morning Sleep Check-in Card
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    Summon the side-tray morning sleep duration, quality, and energy card.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={devPreviewKind === "MORNING_WAKE_CHECKIN"}
                  onClick={() => toggleDevTrayPreview("MORNING_WAKE_CHECKIN")}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    devPreviewKind === "MORNING_WAKE_CHECKIN"
                      ? "bg-[#E29D52] border-[#E29D52]"
                      : "bg-[#111113] border-[#2A2B33]"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                      devPreviewKind === "MORNING_WAKE_CHECKIN"
                        ? "translate-x-5 bg-[#111113]"
                        : "translate-x-1 bg-stone-400"
                    }`}
                  />
                </button>
              </div>

              <div className="pt-4 border-t border-[#23242A] flex items-center justify-between gap-4 py-2">
                <div>
                  <div className="text-xs font-medium text-[#F7F5F0]">
                    Winding Down Card
                  </div>
                  <div className="text-[11px] text-[#85827A] mt-0.5">
                    Summon the side-tray evening wind-down card with energy, mood, and stress check-in.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={devPreviewKind === "EOD_REFLECTION"}
                  onClick={() => toggleDevTrayPreview("EOD_REFLECTION")}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    devPreviewKind === "EOD_REFLECTION"
                      ? "bg-[#E29D52] border-[#E29D52]"
                      : "bg-[#111113] border-[#2A2B33]"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                      devPreviewKind === "EOD_REFLECTION"
                        ? "translate-x-5 bg-[#111113]"
                        : "translate-x-1 bg-stone-400"
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {!isElectronDesktop() && devPreviewKind && (
        <div className="fixed bottom-5 right-5 z-50 w-[384px] pointer-events-auto">
          <RightEdgeAvenTray
            inlinePreviewKind={devPreviewKind}
            onDismissInlinePreview={() => setDevPreviewKind(null)}
          />
        </div>
      )}
    </div>
  );
}
