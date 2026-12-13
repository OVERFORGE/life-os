import "./helpers/registerNextAls";
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import {
  DEFAULT_AMBIENT_PREFERENCES,
  loadAmbientPrefs,
  resolveAmbientPrefsPath,
  shouldStartWakeSupervisor,
  updateAmbientPrefs,
} from "../../../../apps/desktop/src/main/ambientPrefs";
import {
  extractAmbientPrefsFromUser,
  resolveAndSyncDesktopAmbientPrefs,
  syncAmbientPrefsToDesktop,
} from "../../../../apps/web/lib/desktopBridge";
import { User } from "../../../../apps/web/server/db/models/User";
import { Session } from "../../../../apps/web/server/db/models/Session";
import { GET as userGet, PATCH as userPatch } from "../../../../apps/web/app/api/user/route";

const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = require("next/dist/server/app-render/work-unit-async-storage.external.js");
const { HeadersAdapter } = require("next/dist/server/web/spec-extension/adapters/headers.js");

async function runWithHeaders<T>(rawHeaders: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const sealed = HeadersAdapter.seal(new Headers(rawHeaders));
  return workAsyncStorage.run(
    { route: "/api/user", forceStatic: false, dynamicShouldError: false },
    () =>
      workUnitAsyncStorage.run(
        { type: "request", phase: "render", headers: sealed, implicitTags: { tags: [] } },
        fn
      )
  );
}

describe("Ambient Preferences Persistence & Wake Supervisor Gating", () => {
  const origEnv = { ...process.env };
  let tempDir = "";

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lifeos-ambient-prefs-"));
    process.env.NEXTAUTH_SECRET = "test-nextauth-secret-for-ambient-suite-32chars";
    process.env.CREDENTIAL_ENCRYPTION_KEY = "test-vault-master-key-for-ambient-suite";
    const isolated = await connectIsolatedTestDB({ dbName: "life-os-ambient-prefs-test" });
    process.env.MONGODB_URI = isolated.uri;
    if ((global as any).mongoose) {
      (global as any).mongoose.conn = mongoose;
      (global as any).mongoose.promise = Promise.resolve(mongoose);
    } else {
      (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };
    }
    await Promise.all([User.syncIndexes(), Session.syncIndexes()]);
  });

  after(async () => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    if ((global as any).mongoose) {
      (global as any).mongoose.conn = null;
      (global as any).mongoose.promise = null;
    }
    await disconnectIsolatedTestDB({ dropDatabase: true });
    process.env = origEnv;
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Session.deleteMany({});
  });

  it("persists Electron ambient prefs to disk and gates WakeSupervisor startup strictly", () => {
    const prefsFile = resolveAmbientPrefsPath(path.join(tempDir, "fresh-userData"));

    // 1. Fresh userData without file defaults to enabled
    const initial = loadAmbientPrefs(prefsFile);
    assert.deepEqual(initial, DEFAULT_AMBIENT_PREFERENCES);
    assert.equal(shouldStartWakeSupervisor(false, initial), false);
    assert.equal(shouldStartWakeSupervisor(true, initial), true);

    // 2. Disabling wakeWord persists across simulated Electron restart
    const afterWakeOff = updateAmbientPrefs(prefsFile, initial, { wakeWordEnabled: false });
    assert.deepEqual(afterWakeOff, { wakeWordEnabled: false, hudEnabled: true });

    const reloadedAfterRestart = loadAmbientPrefs(prefsFile);
    assert.deepEqual(reloadedAfterRestart, { wakeWordEnabled: false, hudEnabled: true });
    // Even after authenticated login on restart, supervisor must NOT start
    assert.equal(shouldStartWakeSupervisor(true, reloadedAfterRestart), false);

    // 3. Disabling HUD preserves wakeWord=false and survives restart
    const afterHudOff = updateAmbientPrefs(prefsFile, reloadedAfterRestart, { hudEnabled: false });
    assert.deepEqual(afterHudOff, { wakeWordEnabled: false, hudEnabled: false });
    assert.deepEqual(loadAmbientPrefs(prefsFile), { wakeWordEnabled: false, hudEnabled: false });

    // 4. Re-enabling wakeWord preserves hudEnabled=false
    const afterWakeOn = updateAmbientPrefs(prefsFile, afterHudOff, { wakeWordEnabled: true });
    assert.deepEqual(afterWakeOn, { wakeWordEnabled: true, hudEnabled: false });
    assert.equal(shouldStartWakeSupervisor(true, afterWakeOn), true);
    assert.equal(shouldStartWakeSupervisor(false, afterWakeOn), false);

    // 5. Corrupted file falls back safely to defaults
    fs.writeFileSync(prefsFile, "{not-valid-json", "utf-8");
    assert.deepEqual(loadAmbientPrefs(prefsFile), DEFAULT_AMBIENT_PREFERENCES);
  });

  it("extracts and syncs ambient prefs to Electron bridge (atomic and legacy paths)", async () => {
    assert.deepEqual(
      extractAmbientPrefsFromUser({
        preferences: { wakeWordEnabled: false, hudEnabled: false },
      }),
      { wakeWordEnabled: false, hudEnabled: false }
    );
    assert.deepEqual(extractAmbientPrefsFromUser({ preferences: {} }), {});

    const origWindow = (globalThis as any).window;
    const origLocalStorage = (globalThis as any).localStorage;
    const origFetch = globalThis.fetch;

    const store = new Map<string, string>([
      ["lifeos_ambient_wakeword", "true"],
      ["lifeos_ambient_hud", "true"],
    ]);
    const calls: string[] = [];

    try {
      (globalThis as any).localStorage = {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      };

      // Atomic bridge path overrides stale localStorage with authoritative DB prefs
      (globalThis as any).window = {
        lifeosDesktop: {
          setAmbientPrefs: async (prefs: { wakeWordEnabled?: boolean; hudEnabled?: boolean }) => {
            calls.push(`atomic:${prefs.wakeWordEnabled}:${prefs.hudEnabled}`);
            return {
              wakeWordEnabled: prefs.wakeWordEnabled ?? true,
              hudEnabled: prefs.hudEnabled ?? true,
            };
          },
        },
      };
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            preferences: { wakeWordEnabled: false, hudEnabled: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as typeof fetch;

      const resolved = await resolveAndSyncDesktopAmbientPrefs();
      assert.deepEqual(resolved, { wakeWordEnabled: false, hudEnabled: false });
      assert.deepEqual(calls, ["atomic:false:false"]);
      assert.equal(store.get("lifeos_ambient_wakeword"), "false");
      assert.equal(store.get("lifeos_ambient_hud"), "false");

      // Legacy fallback path (older Electron preload without setAmbientPrefs)
      calls.length = 0;
      (globalThis as any).window = {
        lifeosDesktop: {
          setHudEnabled: async (enabled: boolean) => {
            calls.push(`hud:${enabled}`);
            return enabled;
          },
          startWakeWord: async () => {
            calls.push("wake:start");
            return true;
          },
          stopWakeWord: async () => {
            calls.push("wake:stop");
            return true;
          },
        },
      };

      await syncAmbientPrefsToDesktop({ wakeWordEnabled: false, hudEnabled: true });
      assert.deepEqual(calls, ["hud:true", "wake:stop"]);
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocalStorage;
      globalThis.fetch = origFetch;
    }
  });

  it("persists wakeWordEnabled and hudEnabled across GET and PATCH /api/user", async () => {
    const user = await User.create({
      email: "ambient.user@example.com",
      name: "Ambient Tester",
      provider: "google",
    });

    const sessionId = "sess-ambient-1";
    await Session.create({
      userId: user._id,
      sessionToken: sessionId,
      deviceId: "desktop-test-device-1",
      deviceType: "desktop",
      platform: "LifeOS Desktop (Windows)",
      isRevoked: false,
    });

    const bearer = jwt.sign(
      { id: String(user._id), email: user.email, sessionId },
      process.env.NEXTAUTH_SECRET!,
      { expiresIn: "1h" }
    );
    const authHeaders = { authorization: `Bearer ${bearer}` };

    // 1. Default values returned cleanly
    const get1 = await runWithHeaders(authHeaders, () => userGet());
    assert.equal(get1.status, 200);
    const body1 = await get1.json();
    assert.equal(body1.preferences.wakeWordEnabled, true);
    assert.equal(body1.preferences.hudEnabled, true);

    // 2. Disable wakeWordEnabled & hudEnabled via PATCH /api/user
    const patch1 = await runWithHeaders(authHeaders, () =>
      userPatch(
        new Request("http://localhost:3456/api/user", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            preferences: { wakeWordEnabled: false, hudEnabled: false },
          }),
        })
      )
    );
    assert.equal(patch1.status, 200);
    const patch1Body = await patch1.json();
    assert.equal(patch1Body.preferences.wakeWordEnabled, false);
    assert.equal(patch1Body.preferences.hudEnabled, false);

    // 3. Subsequent GET /api/user (re-login / restart simulation) still returns false
    const get2 = await runWithHeaders(authHeaders, () => userGet());
    assert.equal(get2.status, 200);
    const body2 = await get2.json();
    assert.equal(body2.preferences.wakeWordEnabled, false);
    assert.equal(body2.preferences.hudEnabled, false);

    // 4. Re-enable wakeWordEnabled only -> hudEnabled stays false
    const patch2 = await runWithHeaders(authHeaders, () =>
      userPatch(
        new Request("http://localhost:3456/api/user", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            preferences: { wakeWordEnabled: true },
          }),
        })
      )
    );
    assert.equal(patch2.status, 200);

    const get3 = await runWithHeaders(authHeaders, () => userGet());
    assert.equal(get3.status, 200);
    const body3 = await get3.json();
    assert.equal(body3.preferences.wakeWordEnabled, true);
    assert.equal(body3.preferences.hudEnabled, false);
  });
});
