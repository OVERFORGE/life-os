/**
 * desktopBridge.ts
 * 
 * LifeOS Infrastructure Evolution V3.2
 * Clean interface to native Electron desktop capabilities.
 * Clean IPC bridge for Electron desktop capabilities from web application bundles.
 */

export interface StateChangeBroadcastPayload {
  tags: string[];
  deliverySeq?: number;
  event?: string;
  data?: unknown;
}

export interface DesktopRuntimeInfo {
  isPackaged: boolean;
  authPort: number;
  authScheme: string;
  webUrl: string;
}

export interface DesktopVoiceModelsBridge {
  getStatus: () => Promise<any>;
  download: (target: "stt" | "tts" | "all") => Promise<any>;
  cancel: (target: "stt" | "tts" | "all") => Promise<any>;
  remove: (id: "stt" | "tts") => Promise<any>;
  transcribe: (wavBase64: string) => Promise<{ text: string; durationMs: number }>;
  synthesize: (text: string, voiceId?: string) => Promise<{ wavBase64: string; voice: string }>;
}

export interface DesktopAmbientPrefs {
  wakeWordEnabled: boolean;
  hudEnabled: boolean;
}

export interface DesktopBridge {
  openExternal?: (url: string) => Promise<boolean>;
  toggleHud?: (force?: boolean) => Promise<void>;
  hideHud?: () => Promise<void>;
  setConversationActive?: (active: boolean) => Promise<void>;
  setHudEnabled?: (enabled: boolean) => Promise<boolean>;
  isHudEnabled?: () => Promise<boolean>;
  getAmbientPrefs?: () => Promise<DesktopAmbientPrefs>;
  setAmbientPrefs?: (prefs: Partial<DesktopAmbientPrefs>) => Promise<DesktopAmbientPrefs>;
  setAuthState?: (authenticated: boolean) => Promise<void>;
  setHudSuppressed?: (source: string, suppressed: boolean) => Promise<void>;
  getRuntimeInfo?: () => Promise<DesktopRuntimeInfo>;
  setTrayNudgeVisible?: (visible: boolean, height?: number) => Promise<void>;
  focusMainWindow?: () => Promise<void>;
  broadcastStateChange?: (payload: StateChangeBroadcastPayload) => Promise<void>;
  onStateChanged?: (callback: (payload: StateChangeBroadcastPayload) => void) => () => void;
  onSystemWakeCheck?: (callback: (payload: { reason: string; timestampMs: number }) => void) => () => void;
  updateTrayStatus?: (status: { title: string; tooltip: string }) => Promise<void>;
  onDeepLink?: (callback: (url: string) => void) => () => void;
  onAvenWake?: (callback: (payload: any) => void) => () => void;
  onAvenSpeech?: (callback: (payload: { transcribed: string }) => void) => () => void;
  startWakeWord?: () => Promise<boolean>;
  stopWakeWord?: () => Promise<boolean>;
  isWakeWordRunning?: () => Promise<boolean>;
  minimizeWindow?: () => Promise<void>;
  maximizeWindow?: () => Promise<void>;
  closeWindow?: () => Promise<void>;
  isMaximized?: () => Promise<boolean>;
  voiceModels?: DesktopVoiceModelsBridge;
}

export function isElectronDesktop(): boolean {
  return typeof window !== "undefined" && Boolean(window.lifeosDesktop);
}

declare global {
  interface Window {
    lifeosDesktop?: DesktopBridge;
  }
}

/**
 * Safely opens an external URL using the desktop shell if available,
 * or standard browser window.open as fallback.
 */
export async function openExternalUrl(url: string): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.openExternal) {
    try {
      await window.lifeosDesktop.openExternal(url);
      return;
    } catch (err) {
      console.warn("[desktopBridge] Electron openExternal error:", err);
    }
  }

  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Toggles the desktop HUD overlay window.
 */
export async function toggleHudWindow(force?: boolean): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.toggleHud) {
    try {
      await window.lifeosDesktop.toggleHud(force);
    } catch (err) {
      console.warn("[desktopBridge] Electron toggleHud error:", err);
    }
  }
}

/**
 * Explicitly hides the desktop HUD overlay window.
 */
export async function hideHudWindow(): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.hideHud) {
    try {
      await window.lifeosDesktop.hideHud();
    } catch (err) {
      console.warn("[desktopBridge] Electron hideHud error:", err);
    }
  } else if (typeof window !== "undefined" && window.lifeosDesktop?.toggleHud) {
    try {
      await window.lifeosDesktop.toggleHud(false);
    } catch (err) {
      console.warn("[desktopBridge] Electron toggleHud error:", err);
    }
  }
}

/**
 * Sets the active conversation mode state on the native supervisor.
 */
export async function setConversationActive(active: boolean): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setConversationActive) {
    try {
      await window.lifeosDesktop.setConversationActive(active);
    } catch (err) {
      console.warn("[desktopBridge] Electron setConversationActive error:", err);
    }
  }
}

/**
 * Enables or disables the desktop Aven Dynamic HUD overlay.
 */
export async function setHudEnabled(enabled: boolean): Promise<boolean> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setHudEnabled) {
    try {
      return await window.lifeosDesktop.setHudEnabled(enabled);
    } catch (err) {
      console.warn("[desktopBridge] Electron setHudEnabled error:", err);
    }
  }
  return enabled;
}

/**
 * Queries persisted desktop ambient preferences (wake word & floating HUD).
 */
export async function getDesktopAmbientPrefs(): Promise<DesktopAmbientPrefs | null> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.getAmbientPrefs) {
    try {
      return await window.lifeosDesktop.getAmbientPrefs();
    } catch (err) {
      console.warn("[desktopBridge] Electron getAmbientPrefs error:", err);
    }
  }
  return null;
}

/**
 * Updates and persists desktop ambient preferences (wake word & floating HUD).
 */
export async function setDesktopAmbientPrefs(
  prefs: Partial<DesktopAmbientPrefs>
): Promise<DesktopAmbientPrefs | null> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setAmbientPrefs) {
    try {
      return await window.lifeosDesktop.setAmbientPrefs(prefs);
    } catch (err) {
      console.warn("[desktopBridge] Electron setAmbientPrefs error:", err);
    }
  }
  return null;
}

/**
 * Checks whether the desktop Aven Dynamic HUD overlay is currently enabled.
 */
export async function isHudEnabled(): Promise<boolean> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.isHudEnabled) {
    try {
      return await window.lifeosDesktop.isHudEnabled();
    } catch (err) {
      console.warn("[desktopBridge] Electron isHudEnabled error:", err);
    }
  }
  return true;
}

/**
 * Updates the desktop tray status and tooltip.
 */
export async function updateTrayStatus(status: { title: string; tooltip: string }): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.updateTrayStatus) {
    try {
      await window.lifeosDesktop.updateTrayStatus(status);
    } catch (err) {
      console.warn("[desktopBridge] Electron updateTrayStatus error:", err);
    }
  }
}

/**
 * Starts the local Aven wake word detector on desktop.
 */
export async function startWakeWord(): Promise<boolean> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.startWakeWord) {
    try {
      return await window.lifeosDesktop.startWakeWord();
    } catch (err) {
      console.warn("[desktopBridge] Electron startWakeWord error:", err);
    }
  }
  return false;
}

/**
 * Stops the local Aven wake word detector on desktop.
 */
export async function stopWakeWord(): Promise<boolean> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.stopWakeWord) {
    try {
      return await window.lifeosDesktop.stopWakeWord();
    } catch (err) {
      console.warn("[desktopBridge] Electron stopWakeWord error:", err);
    }
  }
  return false;
}

/**
 * Minimizes the desktop window.
 */
export async function minimizeWindow(): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.minimizeWindow) {
    try {
      await window.lifeosDesktop.minimizeWindow();
    } catch (err) {
      console.warn("[desktopBridge] minimize error:", err);
    }
  }
}

/**
 * Toggles maximize / restore on the desktop window.
 */
export async function toggleMaximizeWindow(): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.maximizeWindow) {
    try {
      await window.lifeosDesktop.maximizeWindow();
    } catch (err) {
      console.warn("[desktopBridge] maximize error:", err);
    }
  }
}

/**
 * Closes the desktop window.
 */
export async function closeWindow(): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.closeWindow) {
    try {
      await window.lifeosDesktop.closeWindow();
    } catch (err) {
      console.warn("[desktopBridge] close error:", err);
    }
  }
}

/**
 * Queries whether the desktop window is maximized.
 */
export async function isWindowMaximized(): Promise<boolean> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.isMaximized) {
    try {
      return await window.lifeosDesktop.isMaximized();
    } catch (err) {
      console.warn("[desktopBridge] isMaximized error:", err);
    }
  }
  return false;
}

export async function setTrayNudgeVisible(visible: boolean, height?: number): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setTrayNudgeVisible) {
    try {
      await window.lifeosDesktop.setTrayNudgeVisible(visible, height);
    } catch (err) {
      console.warn("[desktopBridge] setTrayNudgeVisible error:", err);
    }
  }
}

export async function focusMainWindow(): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.focusMainWindow) {
    try {
      await window.lifeosDesktop.focusMainWindow();
    } catch (err) {
      console.warn("[desktopBridge] focusMainWindow error:", err);
    }
  }
}

export async function broadcastStateChange(payload: StateChangeBroadcastPayload): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.broadcastStateChange) {
    try {
      await window.lifeosDesktop.broadcastStateChange(payload);
    } catch (err) {
      console.warn("[desktopBridge] broadcastStateChange error:", err);
    }
  }
}

export function subscribeStateChanged(
  callback: (payload: StateChangeBroadcastPayload) => void
): () => void {
  if (typeof window !== "undefined" && window.lifeosDesktop?.onStateChanged) {
    return window.lifeosDesktop.onStateChanged(callback);
  }
  return () => {};
}

export function subscribeSystemWakeCheck(
  callback: (payload: { reason: string; timestampMs: number }) => void
): () => void {
  if (typeof window !== "undefined" && window.lifeosDesktop?.onSystemWakeCheck) {
    return window.lifeosDesktop.onSystemWakeCheck(callback);
  }
  return () => {};
}

export async function setDesktopAuthState(authenticated: boolean): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setAuthState) {
    try {
      await window.lifeosDesktop.setAuthState(authenticated);
    } catch {}
  }
}

export async function setHudSuppressed(source: string, suppressed: boolean): Promise<void> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.setHudSuppressed) {
    try {
      await window.lifeosDesktop.setHudSuppressed(source, suppressed);
    } catch {}
  }
}

export async function getDesktopRuntimeInfo(): Promise<DesktopRuntimeInfo | null> {
  if (typeof window !== "undefined" && window.lifeosDesktop?.getRuntimeInfo) {
    try {
      return await window.lifeosDesktop.getRuntimeInfo();
    } catch {}
  }
  return null;
}

export const AMBIENT_WAKEWORD_STORAGE_KEY = "lifeos_ambient_wakeword";
export const AMBIENT_HUD_STORAGE_KEY = "lifeos_ambient_hud";

export function readCachedAmbientPrefs(): Partial<DesktopAmbientPrefs> {
  const result: Partial<DesktopAmbientPrefs> = {};
  if (typeof window === "undefined") return result;
  try {
    const savedWake = localStorage.getItem(AMBIENT_WAKEWORD_STORAGE_KEY);
    if (savedWake === "true" || savedWake === "false") {
      result.wakeWordEnabled = savedWake === "true";
    }
    const savedHud = localStorage.getItem(AMBIENT_HUD_STORAGE_KEY);
    if (savedHud === "true" || savedHud === "false") {
      result.hudEnabled = savedHud === "true";
    }
  } catch {}
  return result;
}

export function writeCachedAmbientPrefs(prefs: Partial<DesktopAmbientPrefs>): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof prefs.wakeWordEnabled === "boolean") {
      localStorage.setItem(AMBIENT_WAKEWORD_STORAGE_KEY, String(prefs.wakeWordEnabled));
    }
    if (typeof prefs.hudEnabled === "boolean") {
      localStorage.setItem(AMBIENT_HUD_STORAGE_KEY, String(prefs.hudEnabled));
    }
  } catch {}
}

export function extractAmbientPrefsFromUser(
  userData: { preferences?: Record<string, unknown> } | null | undefined
): Partial<DesktopAmbientPrefs> {
  const prefs = userData?.preferences;
  if (!prefs || typeof prefs !== "object") return {};
  return {
    ...(typeof prefs.wakeWordEnabled === "boolean"
      ? { wakeWordEnabled: prefs.wakeWordEnabled }
      : {}),
    ...(typeof prefs.hudEnabled === "boolean"
      ? { hudEnabled: prefs.hudEnabled }
      : {}),
  };
}

/**
 * Pushes partial ambient preferences to Electron desktop using atomic IPC when available,
 * or individual legacy bridges for backward compatibility.
 */
export async function syncAmbientPrefsToDesktop(
  prefs: Partial<DesktopAmbientPrefs>
): Promise<void> {
  if (prefs.wakeWordEnabled === undefined && prefs.hudEnabled === undefined) {
    return;
  }
  if (typeof window === "undefined" || !window.lifeosDesktop) return;

  if (window.lifeosDesktop.setAmbientPrefs) {
    await setDesktopAmbientPrefs(prefs);
    return;
  }

  if (typeof prefs.hudEnabled === "boolean") {
    await setHudEnabled(prefs.hudEnabled);
  }
  if (typeof prefs.wakeWordEnabled === "boolean") {
    if (prefs.wakeWordEnabled) {
      await startWakeWord();
    } else {
      await stopWakeWord();
    }
  }
}

export async function resolveAndSyncDesktopAmbientPrefs(): Promise<Partial<DesktopAmbientPrefs>> {
  let resolved: Partial<DesktopAmbientPrefs> = readCachedAmbientPrefs();
  try {
    const res = await fetch("/api/user", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      const dbPrefs = extractAmbientPrefsFromUser(data);
      if (Object.keys(dbPrefs).length > 0) {
        resolved = { ...resolved, ...dbPrefs };
        writeCachedAmbientPrefs(resolved);
      }
    }
  } catch {
    // Offline fallback preserves cached localStorage or Electron userData prefs
  }
  await syncAmbientPrefsToDesktop(resolved);
  return resolved;
}

