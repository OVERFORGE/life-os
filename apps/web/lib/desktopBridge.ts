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

export interface DesktopBridge {
  openExternal?: (url: string) => Promise<boolean>;
  toggleHud?: (force?: boolean) => Promise<void>;
  hideHud?: () => Promise<void>;
  setConversationActive?: (active: boolean) => Promise<void>;
  setHudEnabled?: (enabled: boolean) => Promise<boolean>;
  isHudEnabled?: () => Promise<boolean>;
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

