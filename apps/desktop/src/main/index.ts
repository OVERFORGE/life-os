import { app, BrowserWindow, Tray, Menu, ipcMain, shell, session, nativeImage, screen, powerMonitor } from "electron";
import fs from "fs";
import path from "path";
import http from "http";
import crypto from "crypto";
import { WakeSupervisor } from "./supervisor";
import { loadRootEnv } from "./env";
import { desktopLocalVoice } from "./localVoice";
import {
  AmbientPreferences,
  DEFAULT_AMBIENT_PREFERENCES,
  loadAmbientPrefs,
  resolveAmbientPrefsPath,
  shouldStartWakeSupervisor,
  updateAmbientPrefs,
} from "./ambientPrefs";

const PRODUCTION_WEB_URL = "https://life-os-app.duckdns.org";
const DEV_WEB_URL = "http://localhost:3456";
const IS_PACKAGED = app.isPackaged;

if (!IS_PACKAGED) {
  // Load dev .env only in local dev so packaged production builds never bind to localhost
  loadRootEnv();
  // Isolate dev app identity & userData so it never collides with installed LifeOS
  app.setName("LifeOS-Dev");
  app.setPath("userData", path.join(app.getPath("appData"), "LifeOS-Dev"));
}

// Permit automatic audio playback in HUD without requiring prior mouse click/gesture
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

let mainWindow: BrowserWindow | null = null;
let hudWindow: BrowserWindow | null = null;
let trayNudgeWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let supervisor: WakeSupervisor | null = null;
let authServer: http.Server | null = null;
let pendingDeepLinkUrl: string | null = null;
let isQuitting: boolean = false;
let ambientPrefs: AmbientPreferences = { ...DEFAULT_AMBIENT_PREFERENCES };
let isUserAuthenticated: boolean = false;
const hudSuppressSources = new Set<string>();
let lastWakeCheckMs: number = 0;

const WEB_URL = (process.env.LIFEOS_WEB_URL || (IS_PACKAGED ? PRODUCTION_WEB_URL : DEV_WEB_URL)).replace(/\/+$/, "");
const START_URL = `${WEB_URL}/login`;
const AUTH_PORT = IS_PACKAGED ? 3457 : 3458;
const AUTH_SCHEME = IS_PACKAGED ? "lifeos" : "lifeos-dev";

function resolveDesktopDeviceId(): string {
  try {
    const userDataDir = app.getPath("userData");
    const idFile = path.join(userDataDir, "device-id.txt");
    if (fs.existsSync(idFile)) {
      const existing = fs.readFileSync(idFile, "utf-8").trim();
      if (existing) return existing;
    }
    const created = `desktop_${crypto.randomUUID()}`;
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(idFile, created, "utf-8");
    return created;
  } catch {
    return `desktop_${process.platform}_${process.arch}`;
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "icon.png") : "",
    path.resolve(__dirname, "../../build/icon.png"),
    path.resolve(__dirname, "../../../web/public/icon.png"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

// Register custom protocol client for lifeos://
// Register custom protocol client for AUTH_SCHEME (lifeos:// in production, lifeos-dev:// in dev)
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient("lifeos", process.execPath, [path.resolve(process.argv[1])]);
    app.setAsDefaultProtocolClient(AUTH_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient("lifeos");
  app.setAsDefaultProtocolClient(AUTH_SCHEME);
}

const OFFLINE_FALLBACK_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>LifeOS Desktop</title>
  <style>
    body {
      background: #0d0f12;
      color: #e5e7eb;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      user-select: none;
    }
    .card {
      background: #161618;
      border: 1px solid #2a2b2f;
      border-radius: 16px;
      padding: 32px;
      max-width: 440px;
      text-align: center;
      box-shadow: 0 8px 32px rgba(0,0,0,0.4);
    }
    h2 { margin: 0 0 12px; font-size: 20px; color: #fff; }
    p { margin: 0 0 24px; font-size: 14px; color: #9ca3af; line-height: 1.5; }
    .badge {
      display: inline-block;
      background: rgba(217, 139, 43, 0.15);
      color: #d98b2b;
      border: 1px solid rgba(217, 139, 43, 0.3);
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 16px;
    }
    button {
      background: #d98b2b;
      color: #111113;
      border: none;
      border-radius: 8px;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #eaa13f; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">DESKTOP RUNTIME</div>
    <h2>Connecting to LifeOS...</h2>
    <p>Unable to connect to active LifeOS service at <code>${START_URL}</code>.<br/>Ensure the web service is running or check your connection.</p>
    <button id="retry-btn" onclick="window.location.reload()">Retry Connection</button>
  </div>
  <script>
    let countdown = 3;
    const btn = document.getElementById("retry-btn");
    setInterval(() => {
      if (countdown > 0) {
        btn.textContent = "Connecting in " + countdown + "s...";
        countdown--;
      } else {
        window.location.href = "${START_URL}";
      }
    }, 1000);
  </script>
</body>
</html>
`;

function normalizeDeepLink(rawUrl: string): string {
  if (rawUrl.startsWith(`${AUTH_SCHEME}://`)) {
    return `lifeos://${rawUrl.slice(AUTH_SCHEME.length + 3)}`;
  }
  return rawUrl;
}

function handleDeepLink(url: string): void {
  if (!url) return;
  const normalized = normalizeDeepLink(url);
  console.log("[Electron] Handling deep link:", normalized);

  try {
    const parsed = new URL(normalized);
    if (parsed.hostname === "oauth-complete" || parsed.pathname === "/oauth-complete") {
      const provider = parsed.searchParams.get("provider") || "google";
      const status = parsed.searchParams.get("status") || "success";
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) mainWindow.show();
        mainWindow.focus();
      }
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send("desktop:state-changed", {
            tags: ["settings", "connections"],
            deliverySeq: Date.now(),
            event: "lifeos:oauth-complete",
            data: { provider, status },
          });
        }
      }
      return;
    }
  } catch {}

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
    if (mainWindow.webContents.isLoading()) {
      pendingDeepLinkUrl = normalized;
    } else {
      mainWindow.webContents.send("desktop:deep-link", normalized);
    }
  } else {
    pendingDeepLinkUrl = normalized;
  }
}

function startAuthLoopbackServer(): void {
  try {
    authServer = http.createServer((req, res) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Private-Network", "true");

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${AUTH_PORT}`);
      if (reqUrl.pathname === "/auth-callback") {
        const token = reqUrl.searchParams.get("token");
        if (token) {
          handleDeepLink(`lifeos://auth?token=${token}`);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, message: "Token received by LifeOS Desktop" }));
          return;
        }
      }

      if (reqUrl.pathname === "/oauth-complete") {
        const provider = reqUrl.searchParams.get("provider") || "google";
        const status = reqUrl.searchParams.get("status") || "success";
        handleDeepLink(
          `lifeos://oauth-complete?provider=${encodeURIComponent(provider)}&status=${encodeURIComponent(status)}`
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, provider, status }));
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    });

    authServer.listen(AUTH_PORT, "127.0.0.1", () => {
      console.log(`[Electron] Auth loopback server listening on http://127.0.0.1:${AUTH_PORT}`);
    });

    authServer.on("error", (err: any) => {
      if (err.code === "EADDRINUSE") {
        console.warn(`[Electron] Auth loopback port ${AUTH_PORT} in use; skipping loopback server.`);
      } else {
        console.warn("[Electron] Auth loopback server error:", err);
      }
    });
  } catch (err) {
    console.warn("[Electron] Failed to start auth loopback server:", err);
  }
}

function stopAuthLoopbackServer(): void {
  if (authServer) {
    authServer.close();
    authServer = null;
  }
}

// Enforce single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
    const deepLinkUrl = commandLine.find(
      (arg) => arg.startsWith(`${AUTH_SCHEME}://`) || arg.startsWith("lifeos://")
    );
    if (deepLinkUrl) {
      handleDeepLink(deepLinkUrl);
    }
  });
}

// macOS open-url handler
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

function createMainWindow(): BrowserWindow {
  const isMac = process.platform === "darwin";
  const iconPath = resolveAppIconPath();
  const win = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 800,
    minHeight: 600,
    title: "LifeOS",
    icon: iconPath,
    show: false,
    frame: false,
    titleBarStyle: isMac ? "hiddenInset" : undefined,
    autoHideMenuBar: true,
    backgroundColor: "#111113",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  // Permanently remove default File/Edit/View menu bar
  win.removeMenu();
  win.setMenu(null);

  // Set LifeOS-Desktop identifier in User-Agent for device detection
  const defaultUA = win.webContents.userAgent;
  win.webContents.setUserAgent(`${defaultUA} LifeOS-Desktop Windows`);

  win.loadURL(START_URL);

  win.once("ready-to-show", () => {
    win.show();
  });

  let retryTimer: NodeJS.Timeout | null = null;
  win.webContents.on("did-fail-load", (_event, errorCode) => {
    // -3 is ERR_ABORTED (normal navigation cancel)
    if (errorCode !== -3) {
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OFFLINE_FALLBACK_HTML)}`);
      if (!retryTimer && !isQuitting) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (!isQuitting && win && !win.isDestroyed()) {
            win.loadURL(START_URL);
          }
        }, 2000);
      }
    }
  });

  win.webContents.on("did-finish-load", () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (pendingDeepLinkUrl && !win.isDestroyed()) {
      const queued = pendingDeepLinkUrl;
      pendingDeepLinkUrl = null;
      win.webContents.send("desktop:deep-link", queued);
    }
  });

  win.on("close", (e) => {
    if (tray && !isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });

  return win;
}

function createHudWindow(): BrowserWindow {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth } = primaryDisplay.workAreaSize;
  const NOTCH_WIDTH = 640;
  const NOTCH_HEIGHT = 460;
  const x = Math.round((screenWidth - NOTCH_WIDTH) / 2);

  const hud = new BrowserWindow({
    width: NOTCH_WIDTH,
    height: NOTCH_HEIGHT,
    x,
    y: 0,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    resizable: false,
    movable: false,
    hasShadow: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  hud.removeMenu();
  hud.setMenu(null);

  const defaultUA = hud.webContents.userAgent;
  hud.webContents.setUserAgent(`${defaultUA} LifeOS-Desktop Windows HUD`);

  hud.loadURL(`${WEB_URL}/hud`);

  hud.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    console.log(`[HUD WebContents] (${level}) ${message} [${sourceId}:${line}]`);
  });

  hud.on("blur", () => {
    // Only auto-hide on blur if summoned by hover and not in an active voice conversation
    if (hudSummonSource === "hover" && !supervisor?.getConversationActive()) {
      hud.hide();
      hasHoveredHud = false;
    }
  });

  hud.on("show", () => {
    // Kept for tracking
  });

  hud.on("hide", () => {
    supervisor?.setConversationActive(false);
    hasHoveredHud = false;
    hudSummonSource = "manual";
  });

  let hudRetryTimer: NodeJS.Timeout | null = null;
  hud.webContents.on("did-fail-load", (_event, errorCode) => {
    if (errorCode !== -3) {
      hud.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OFFLINE_FALLBACK_HTML)}`);
      if (!hudRetryTimer && !isQuitting) {
        hudRetryTimer = setTimeout(() => {
          hudRetryTimer = null;
          if (!isQuitting && hud && !hud.isDestroyed()) {
            hud.loadURL(`${WEB_URL}/hud`);
          }
        }, 2000);
      }
    }
  });

  const injectTransparentStyles = () => {
    hud.webContents.insertCSS(`
      html, body, #__next, [data-hud-root], #aven-hud-root {
        background: transparent !important;
        background-color: transparent !important;
        overflow: hidden !important;
      }
    `).catch(() => {});
  };

  hud.webContents.on("dom-ready", injectTransparentStyles);

  hud.webContents.on("did-finish-load", () => {
    if (hudRetryTimer) {
      clearTimeout(hudRetryTimer);
      hudRetryTimer = null;
    }
    injectTransparentStyles();
  });

  return hud;
}

const TRAY_NUDGE_WIDTH = 384;
const TRAY_NUDGE_DEFAULT_HEIGHT = 240;

function positionTrayNudgeWindow(win: BrowserWindow, height: number): void {
  const { workArea } = screen.getPrimaryDisplay();
  const clampedH = Math.max(120, Math.min(440, Math.round(height)));
  const x = workArea.x + workArea.width - TRAY_NUDGE_WIDTH;
  const y = workArea.y + workArea.height - clampedH - 20;
  win.setBounds({ x, y, width: TRAY_NUDGE_WIDTH, height: clampedH });
}

function triggerSystemWakeCheck(reason: "startup" | "resume" | "unlock"): void {
  const now = Date.now();
  if (now - lastWakeCheckMs < 5000) return;
  lastWakeCheckMs = now;
  if (trayNudgeWindow && !trayNudgeWindow.isDestroyed()) {
    trayNudgeWindow.webContents.send("desktop:system-wake-check", {
      reason,
      timestampMs: now,
    });
  }
}

function createTrayNudgeWindow(): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const x = workArea.x + workArea.width - TRAY_NUDGE_WIDTH;
  const y = workArea.y + workArea.height - TRAY_NUDGE_DEFAULT_HEIGHT - 20;

  const nudge = new BrowserWindow({
    width: TRAY_NUDGE_WIDTH,
    height: TRAY_NUDGE_DEFAULT_HEIGHT,
    x,
    y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    resizable: false,
    movable: false,
    hasShadow: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  nudge.removeMenu();
  nudge.setMenu(null);

  const defaultUA = nudge.webContents.userAgent;
  nudge.webContents.setUserAgent(`${defaultUA} LifeOS-Desktop Windows TrayNudge`);

  nudge.loadURL(`${WEB_URL}/tray`);

  let retryTimer: NodeJS.Timeout | null = null;
  nudge.webContents.on("did-fail-load", (_event, errorCode) => {
    if (errorCode !== -3 && !retryTimer && !isQuitting) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!isQuitting && nudge && !nudge.isDestroyed()) {
          nudge.loadURL(`${WEB_URL}/tray`);
        }
      }, 3000);
    }
  });

  const injectTransparentStyles = () => {
    nudge.webContents.insertCSS(`
      html, body, #__next, [data-tray-root], #aven-tray-root {
        background: transparent !important;
        background-color: transparent !important;
        overflow: hidden !important;
      }
    `).catch(() => {});
  };

  nudge.webContents.on("dom-ready", injectTransparentStyles);
  nudge.webContents.on("did-finish-load", () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    injectTransparentStyles();
    setTimeout(() => triggerSystemWakeCheck("startup"), 1200);
  });

  return nudge;
}

function createTray(): Tray {
  const iconPath = resolveAppIconPath();
  const icon = iconPath
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();
  const t = new Tray(icon);
  t.setToolTip("LifeOS: Calm");

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Open LifeOS",
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: "Toggle Spotlight HUD",
      click: () => {
        toggleHud();
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        isQuitting = true;
        supervisor?.stop();
        desktopLocalVoice.shutdown();
        app.quit();
      },
    },
  ]);

  t.setContextMenu(contextMenu);
  t.on("click", () => {
    if (mainWindow?.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow?.show();
    }
  });

  return t;
}

let hudSummonSource: "voice" | "hover" | "manual" = "manual";
let hasHoveredHud = false;

function applyAmbientPreferences(patch: Partial<AmbientPreferences>): AmbientPreferences {
  ambientPrefs = updateAmbientPrefs(
    resolveAmbientPrefsPath(app.getPath("userData")),
    ambientPrefs,
    patch
  );
  if (!ambientPrefs.hudEnabled && hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
    hudWindow.hide();
  }
  if (supervisor) {
    if (shouldStartWakeSupervisor(isUserAuthenticated, ambientPrefs)) {
      if (!supervisor.isRunning()) {
        supervisor.start();
      }
    } else {
      supervisor.setConversationActive(false);
      if (supervisor.isRunning()) {
        supervisor.stop();
      }
    }
  }
  return { ...ambientPrefs };
}

function canShowHud(force?: boolean): boolean {
  if (!isUserAuthenticated) return false;
  if (hudSuppressSources.size > 0) return false;
  if (!ambientPrefs.hudEnabled && force !== true) return false;
  return true;
}

function toggleHud(force?: boolean): void {
  if (!hudWindow || hudWindow.isDestroyed()) return;
  if (!canShowHud(force)) {
    if (hudWindow.isVisible()) hudWindow.hide();
    return;
  }
  if (hudWindow.isVisible()) {
    hudWindow.hide();
    supervisor?.setConversationActive(false);
    hasHoveredHud = false;
    hudSummonSource = "manual";
  } else {
    hudSummonSource = "manual";
    hasHoveredHud = false;
    hudWindow.show();
    hudWindow.focus();
  }
}

app.whenReady().then(() => {
  // Completely disable Electron default application menu across all windows
  Menu.setApplicationMenu(null);
  ambientPrefs = loadAmbientPrefs(resolveAmbientPrefsPath(app.getPath("userData")));
  void desktopLocalVoice.warmUpIfReady();

  const initialDeepLink = process.argv.find(
    (arg) => arg.startsWith(`${AUTH_SCHEME}://`) || arg.startsWith("lifeos://")
  );
  if (initialDeepLink) {
    pendingDeepLinkUrl = normalizeDeepLink(initialDeepLink);
  }

  // Apply CSP header dynamically for LifeOS origins (without altering third-party OAuth pages)
  const webOrigin = new URL(WEB_URL).origin;
  const desktopDeviceId = resolveDesktopDeviceId();

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: [`${webOrigin}/*`, "http://localhost:*/*", "http://127.0.0.1:*/*"] },
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          "x-lifeos-device-id": desktopDeviceId,
        },
      });
    }
  );
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: [`${webOrigin}/*`, "http://localhost:*/*", "http://127.0.0.1:*/*"] },
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            `default-src 'self' ${webOrigin} http://localhost:3456 http://localhost:3000 https:; ` +
              `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${webOrigin} http://localhost:3456 http://localhost:3000 https:; ` +
              `style-src 'self' 'unsafe-inline' https:; ` +
              `font-src 'self' https: data:; ` +
              `img-src 'self' data: https: blob:; ` +
              `media-src 'self' blob: data: ${webOrigin} http://localhost:3456 http://localhost:3000 https:; ` +
              `connect-src 'self' ${webOrigin} http://localhost:3456 http://localhost:3000 https: wss: ws:;`,
          ],
        },
      });
    }
  );

  startAuthLoopbackServer();

  mainWindow = createMainWindow();
  hudWindow = createHudWindow();
  trayNudgeWindow = createTrayNudgeWindow();
  tray = createTray();

  powerMonitor.on("resume", () => triggerSystemWakeCheck("resume"));
  powerMonitor.on("unlock-screen", () => triggerSystemWakeCheck("unlock"));

  // Dynamic Ledge: Cursor hover trigger at the top-middle of the screen
  // Auto-dismiss: When cursor moves away from the HUD, seamlessly close (for hover summons only)
  setInterval(() => {
    if (!canShowHud() || !hudWindow || hudWindow.isDestroyed()) return;
    try {
      const cursor = screen.getCursorScreenPoint();
      const primaryDisplay = screen.getPrimaryDisplay();
      const screenWidth = primaryDisplay.bounds.width;
      const centerX = screenWidth / 2;
      const hudBounds = hudWindow.getBounds();

      // 1. Summon trigger: cursor touches top edge at screen center notch zone (±140px)
      if (cursor.y <= 3 && Math.abs(cursor.x - centerX) < 140) {
        if (!hudWindow.isVisible()) {
          hudSummonSource = "hover";
          hasHoveredHud = false;
          hudWindow.show();
        }
      }

      // 2. Auto-close trigger: ONLY for hover summons when user moves away after hovering
      // Voice summons or manual summons MUST NOT auto-close based on cursor position!
      if (hudWindow.isVisible() && hudSummonSource === "hover") {
        const isNearHud =
          cursor.x >= hudBounds.x - 30 &&
          cursor.x <= hudBounds.x + hudBounds.width + 30 &&
          cursor.y >= 0 &&
          cursor.y <= hudBounds.y + hudBounds.height + 40;

        if (isNearHud) {
          hasHoveredHud = true;
        } else if (hasHoveredHud && !supervisor?.getConversationActive()) {
          hudWindow.hide();
          supervisor?.setConversationActive(false);
          hasHoveredHud = false;
          hudSummonSource = "manual";
        }
      }
    } catch {}
  }, 150);

  // Window Controls
  ipcMain.handle("desktop:minimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
  });

  ipcMain.handle("desktop:maximize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    }
  });

  ipcMain.handle("desktop:close", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });

  ipcMain.handle("desktop:is-maximized", () => {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow.isMaximized() : false;
  });

  // IPC handlers
  ipcMain.handle("desktop:open-external", async (_event, url: string) => {
    if (url && (url.startsWith("https://") || url.startsWith("http://"))) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle("desktop:toggle-hud", async (_event, force?: boolean) => {
    toggleHud(force);
  });

  ipcMain.handle("desktop:hide-hud", async () => {
    if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
      hudWindow.hide();
      supervisor?.setConversationActive(false);
      hasHoveredHud = false;
      hudSummonSource = "manual";
    }
  });

  ipcMain.handle("desktop:set-conversation-active", async (_event, active: boolean) => {
    supervisor?.setConversationActive(Boolean(active));
  });

  ipcMain.handle("desktop:set-hud-enabled", async (_event, enabled: boolean) => {
    return applyAmbientPreferences({ hudEnabled: Boolean(enabled) }).hudEnabled;
  });

  ipcMain.handle("desktop:is-hud-enabled", async () => {
    return ambientPrefs.hudEnabled;
  });

  ipcMain.handle("desktop:get-ambient-prefs", async () => {
    return { ...ambientPrefs };
  });

  ipcMain.handle("desktop:set-ambient-prefs", async (_event, prefs: Partial<AmbientPreferences>) => {
    return applyAmbientPreferences(prefs || {});
  });

  ipcMain.handle("desktop:set-auth-state", async (_event, authenticated: boolean) => {
    const nextAuth = Boolean(authenticated);
    const authChanged = isUserAuthenticated !== nextAuth;
    isUserAuthenticated = nextAuth;
    if (!nextAuth) {
      if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
        hudWindow.hide();
      }
      if (trayNudgeWindow && !trayNudgeWindow.isDestroyed() && trayNudgeWindow.isVisible()) {
        trayNudgeWindow.hide();
      }
      supervisor?.setConversationActive(false);
      supervisor?.stop();
    } else {
      if (supervisor) {
        if (shouldStartWakeSupervisor(true, ambientPrefs)) {
          if (!supervisor.isRunning()) {
            supervisor.start();
          }
        } else {
          supervisor.setConversationActive(false);
          if (supervisor.isRunning()) {
            supervisor.stop();
          }
        }
      }
      if (authChanged && trayNudgeWindow && !trayNudgeWindow.isDestroyed()) {
        trayNudgeWindow.webContents.send("desktop:system-wake-check", {
          reason: "startup",
          timestampMs: Date.now(),
        });
      }
    }
  });

  ipcMain.handle("desktop:set-hud-suppressed", async (_event, source: string, suppressed: boolean) => {
    if (suppressed) {
      hudSuppressSources.add(source);
      if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
        hudWindow.hide();
      }
      supervisor?.setConversationActive(false);
    } else {
      hudSuppressSources.delete(source);
    }
  });

  ipcMain.handle("desktop:get-runtime-info", async () => ({
    isPackaged: IS_PACKAGED,
    authPort: AUTH_PORT,
    authScheme: AUTH_SCHEME,
    webUrl: WEB_URL,
  }));

  ipcMain.handle("desktop:voice-models-status", async () => desktopLocalVoice.getStatus());
  ipcMain.handle("desktop:voice-models-download", async (_e, target: "stt" | "tts" | "all") =>
    desktopLocalVoice.startDownload(target)
  );
  ipcMain.handle("desktop:voice-models-cancel", async (_e, target: "stt" | "tts" | "all") =>
    desktopLocalVoice.cancelDownload(target)
  );
  ipcMain.handle("desktop:voice-models-remove", async (_e, id: "stt" | "tts") =>
    desktopLocalVoice.removeModel(id)
  );
  ipcMain.handle("desktop:voice-transcribe", async (_e, wavBase64: string) => {
    const t0 = Date.now();
    const text = await desktopLocalVoice.transcribeWavBase64(wavBase64);
    return { text, durationMs: Date.now() - t0 };
  });
  ipcMain.handle("desktop:voice-synthesize", async (_e, text: string, voiceId?: string) =>
    desktopLocalVoice.synthesizeWavBase64(text, voiceId)
  );

  ipcMain.handle(
    "desktop:set-tray-nudge-visible",
    async (_event, visible: boolean, height?: number) => {
      if (!trayNudgeWindow || trayNudgeWindow.isDestroyed()) return;
      if (visible) {
        if (typeof height === "number" && Number.isFinite(height)) {
          positionTrayNudgeWindow(trayNudgeWindow, height);
        }
        trayNudgeWindow.setAlwaysOnTop(true, "screen-saver");
        if (!trayNudgeWindow.isVisible()) {
          trayNudgeWindow.showInactive();
        }
        trayNudgeWindow.moveTop();
      } else if (trayNudgeWindow.isVisible()) {
        trayNudgeWindow.hide();
      }
    }
  );

  ipcMain.handle("desktop:focus-main-window", async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  ipcMain.handle(
    "desktop:broadcast-state-change",
    async (event, payload: { tags: string[]; deliverySeq?: number; event?: string; data?: unknown }) => {
      const senderId = event.sender.id;
      if (payload?.event === "lifeos:dev-tray-preview" && trayNudgeWindow && !trayNudgeWindow.isDestroyed()) {
        const previewKind = (payload.data as { kind?: string | null } | undefined)?.kind ?? null;
        if (previewKind) {
          const currentUrl = trayNudgeWindow.webContents.getURL();
          if (!currentUrl.includes("/tray")) {
            trayNudgeWindow.webContents.once("did-finish-load", () => {
              if (trayNudgeWindow && !trayNudgeWindow.isDestroyed()) {
                trayNudgeWindow.webContents.send("desktop:state-changed", payload);
              }
            });
            trayNudgeWindow.loadURL(`${WEB_URL}/tray`);
          }
          const targetHeight = previewKind === "MORNING_WAKE_CHECKIN" ? 360 : 280;
          positionTrayNudgeWindow(trayNudgeWindow, targetHeight);
          trayNudgeWindow.setAlwaysOnTop(true, "screen-saver");
          trayNudgeWindow.showInactive();
          trayNudgeWindow.moveTop();
        } else if (trayNudgeWindow.isVisible()) {
          trayNudgeWindow.hide();
        }
      }

      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && win.webContents.id !== senderId) {
          win.webContents.send("desktop:state-changed", payload);
        }
      }
    }
  );

  ipcMain.handle(
    "desktop:update-tray",
    async (_event, status: { title: string; tooltip: string }) => {
      if (tray) {
        if (status.tooltip) tray.setToolTip(status.tooltip);
        if (status.title && process.platform === "darwin") tray.setTitle(status.title);
      }
    }
  );

  ipcMain.handle("desktop:start-wake-word", async () => {
    applyAmbientPreferences({ wakeWordEnabled: true });
    return supervisor?.isRunning() ?? false;
  });

  ipcMain.handle("desktop:stop-wake-word", async () => {
    applyAmbientPreferences({ wakeWordEnabled: false });
    return true;
  });

  ipcMain.handle("desktop:is-wake-word-running", async () => {
    return supervisor?.isRunning() ?? false;
  });

  // Auto-grant media/microphone permissions to LifeOS windows
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === "media") {
      callback(true);
      return;
    }
    callback(true);
  });

  // Initialize WakeSupervisor (starts once desktop:set-auth-state(true) confirms user login)
  supervisor = new WakeSupervisor({ webUrl: WEB_URL });
  supervisor.on("ready", (info) => {
    console.log("[Electron] 🎙️ Aven Wake Word detector is active and listening for 'Hey Aven':", info);
  });

  supervisor.on("wake", (payload) => {
    if (!canShowHud()) return;
    // Strict keyword and confidence filter: ensure only verified "Hey Aven" activates the HUD
    if (payload.keyword !== "Hey Aven" || (typeof payload.confidence === "number" && payload.confidence < 0.78)) {
      console.log("[Electron] Discarded below-threshold wake trigger:", payload);
      return;
    }
    console.log("[Electron] ⚡ Verified 'Hey Aven' wake detected:", payload);
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudSummonSource = "voice";
      hasHoveredHud = false;
      hudWindow.show();
      hudWindow.focus();
      supervisor?.setConversationActive(true);
      hudWindow.webContents.send("desktop:aven-wake", payload);
    }
    mainWindow?.webContents.send("desktop:aven-wake", payload);
  });

  supervisor.on("speech", (payload: any) => {
    if (!canShowHud()) return;
    console.log(`[Electron] 🗣️ Forwarding user speech to HUD: "${payload.transcribed}"`);
    if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
      hudWindow.webContents.send("desktop:aven-speech", payload);
    }
  });

  supervisor.on("debug", (data) => {
    console.log(
      `[Aven Ear] Speech detected: confidence=${data.confidence?.toFixed(2)} (threshold=${data.threshold}), rms=${data.rms?.toFixed(3)}`
    );
  });

  supervisor.on("error", (err) => {
    console.warn("[Electron] WakeSupervisor warning/error:", err);
  });

  supervisor.on("crashed", (info) => {
    console.warn("[Electron] WakeSupervisor halted after max retries:", info);
  });

  // Do not start WakeSupervisor until desktop:set-auth-state(true) confirms user login

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  stopAuthLoopbackServer();
  supervisor?.stop();
  desktopLocalVoice.shutdown();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    // Keep running in tray
  }
});
