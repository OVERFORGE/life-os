import { contextBridge, ipcRenderer } from "electron";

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
  openExternal: (url: string) => Promise<boolean>;
  toggleHud: (force?: boolean) => Promise<void>;
  hideHud: () => Promise<void>;
  setConversationActive: (active: boolean) => Promise<void>;
  setHudEnabled: (enabled: boolean) => Promise<boolean>;
  isHudEnabled: () => Promise<boolean>;
  getAmbientPrefs: () => Promise<DesktopAmbientPrefs>;
  setAmbientPrefs: (prefs: Partial<DesktopAmbientPrefs>) => Promise<DesktopAmbientPrefs>;
  setAuthState: (authenticated: boolean) => Promise<void>;
  setHudSuppressed: (source: string, suppressed: boolean) => Promise<void>;
  getRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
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
  voiceModels: DesktopVoiceModelsBridge;
}

const desktopBridge: DesktopBridge = {
  openExternal: (url: string) => ipcRenderer.invoke("desktop:open-external", url),
  toggleHud: (force?: boolean) => ipcRenderer.invoke("desktop:toggle-hud", force),
  hideHud: () => ipcRenderer.invoke("desktop:hide-hud"),
  setConversationActive: (active: boolean) => ipcRenderer.invoke("desktop:set-conversation-active", active),
  setHudEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:set-hud-enabled", enabled),
  isHudEnabled: () => ipcRenderer.invoke("desktop:is-hud-enabled"),
  getAmbientPrefs: () => ipcRenderer.invoke("desktop:get-ambient-prefs"),
  setAmbientPrefs: (prefs: Partial<DesktopAmbientPrefs>) =>
    ipcRenderer.invoke("desktop:set-ambient-prefs", prefs),
  setAuthState: (authenticated: boolean) => ipcRenderer.invoke("desktop:set-auth-state", authenticated),
  setHudSuppressed: (source: string, suppressed: boolean) =>
    ipcRenderer.invoke("desktop:set-hud-suppressed", source, suppressed),
  getRuntimeInfo: () => ipcRenderer.invoke("desktop:get-runtime-info"),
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
  voiceModels: {
    getStatus: () => ipcRenderer.invoke("desktop:voice-models-status"),
    download: (target: "stt" | "tts" | "all") =>
      ipcRenderer.invoke("desktop:voice-models-download", target),
    cancel: (target: "stt" | "tts" | "all") =>
      ipcRenderer.invoke("desktop:voice-models-cancel", target),
    remove: (id: "stt" | "tts") => ipcRenderer.invoke("desktop:voice-models-remove", id),
    transcribe: (wavBase64: string) => ipcRenderer.invoke("desktop:voice-transcribe", wavBase64),
    synthesize: (text: string, voiceId?: string) =>
      ipcRenderer.invoke("desktop:voice-synthesize", text, voiceId),
  },
};

contextBridge.exposeInMainWorld("lifeosDesktop", desktopBridge);
