import { contextBridge, ipcRenderer } from "electron";

export interface StateChangeBroadcastPayload {
  tags: string[];
  deliverySeq?: number;
  event?: string;
  data?: unknown;
}

export interface DesktopBridge {
  openExternal: (url: string) => Promise<boolean>;
  toggleHud: (force?: boolean) => Promise<void>;
  hideHud: () => Promise<void>;
  setConversationActive: (active: boolean) => Promise<void>;
  setHudEnabled: (enabled: boolean) => Promise<boolean>;
  isHudEnabled: () => Promise<boolean>;
  setTrayNudgeVisible: (visible: boolean, height?: number) => Promise<void>;
  focusMainWindow: () => Promise<void>;
  broadcastStateChange: (payload: StateChangeBroadcastPayload) => Promise<void>;
  onStateChanged: (callback: (payload: StateChangeBroadcastPayload) => void) => () => void;
  onSystemWakeCheck: (callback: (payload: { reason: string; timestampMs: number }) => void) => () => void;
  updateTrayStatus: (status: { title: string; tooltip: string }) => Promise<void>;
  onDeepLink: (callback: (url: string) => void) => () => void;
  onAvenWake: (callback: (payload: any) => void) => () => void;
  onAvenSpeech: (callback: (payload: { transcribed: string }) => void) => () => void;
  startWakeWord: () => Promise<boolean>;
  stopWakeWord: () => Promise<boolean>;
  isWakeWordRunning: () => Promise<boolean>;
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
}

const desktopBridge: DesktopBridge = {
  openExternal: (url: string) => ipcRenderer.invoke("desktop:open-external", url),
  toggleHud: (force?: boolean) => ipcRenderer.invoke("desktop:toggle-hud", force),
  hideHud: () => ipcRenderer.invoke("desktop:hide-hud"),
  setConversationActive: (active: boolean) => ipcRenderer.invoke("desktop:set-conversation-active", active),
  setHudEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:set-hud-enabled", enabled),
  isHudEnabled: () => ipcRenderer.invoke("desktop:is-hud-enabled"),
  setTrayNudgeVisible: (visible: boolean, height?: number) =>
    ipcRenderer.invoke("desktop:set-tray-nudge-visible", visible, height),
  focusMainWindow: () => ipcRenderer.invoke("desktop:focus-main-window"),
  broadcastStateChange: (payload: StateChangeBroadcastPayload) =>
    ipcRenderer.invoke("desktop:broadcast-state-change", payload),
  onStateChanged: (callback: (payload: StateChangeBroadcastPayload) => void) => {
    const handler = (_: any, payload: StateChangeBroadcastPayload) => callback(payload);
    ipcRenderer.on("desktop:state-changed", handler);
    return () => ipcRenderer.removeListener("desktop:state-changed", handler);
  },
  onSystemWakeCheck: (callback: (payload: { reason: string; timestampMs: number }) => void) => {
    const handler = (_: any, payload: { reason: string; timestampMs: number }) => callback(payload);
    ipcRenderer.on("desktop:system-wake-check", handler);
    return () => ipcRenderer.removeListener("desktop:system-wake-check", handler);
  },
  updateTrayStatus: (status: { title: string; tooltip: string }) =>
    ipcRenderer.invoke("desktop:update-tray", status),
  onDeepLink: (callback: (url: string) => void) => {
    const handler = (_: any, url: string) => callback(url);
    ipcRenderer.on("desktop:deep-link", handler);
    return () => ipcRenderer.removeListener("desktop:deep-link", handler);
  },
  onAvenWake: (callback: (payload: any) => void) => {
    const handler = (_: any, payload: any) => callback(payload);
    ipcRenderer.on("desktop:aven-wake", handler);
    return () => ipcRenderer.removeListener("desktop:aven-wake", handler);
  },
  onAvenSpeech: (callback: (payload: { transcribed: string }) => void) => {
    const handler = (_: any, payload: any) => callback(payload);
    ipcRenderer.on("desktop:aven-speech", handler);
    return () => ipcRenderer.removeListener("desktop:aven-speech", handler);
  },
  startWakeWord: () => ipcRenderer.invoke("desktop:start-wake-word"),
  stopWakeWord: () => ipcRenderer.invoke("desktop:stop-wake-word"),
  isWakeWordRunning: () => ipcRenderer.invoke("desktop:is-wake-word-running"),
  minimizeWindow: () => ipcRenderer.invoke("desktop:minimize"),
  maximizeWindow: () => ipcRenderer.invoke("desktop:maximize"),
  closeWindow: () => ipcRenderer.invoke("desktop:close"),
  isMaximized: () => ipcRenderer.invoke("desktop:is-maximized"),
};

contextBridge.exposeInMainWorld("lifeosDesktop", desktopBridge);

