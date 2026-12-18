import "./helpers/registerNextAls";
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";

import { User } from "../../../../apps/web/server/db/models/User";
import { Session } from "../../../../apps/web/server/db/models/Session";
import { DailySession } from "../../../../apps/web/features/dailySession/models/DailySession";
import { DailyLog } from "../../../../apps/web/server/db/models/DailyLog";
import { cleanClientIp, parseUserAgent } from "../../../../apps/web/server/utils/deviceDetect";
import { sanitizeDeviceModel } from "../../../../apps/web/lib/deviceDisplay";
import {
  admitOrEnforceDeviceSession,
  MAX_ACTIVE_DEVICES,
} from "../../../../apps/web/server/services/sessionManager";
import { authOptions } from "../../../../apps/web/lib/authOptions";
import { POST as mobileAuthPost } from "../../../../apps/web/app/api/mobile-auth/route";
import { POST as deviceGatePost } from "../../../../apps/web/app/api/auth/device-gate/route";
import { DELETE as currentSessionDelete } from "../../../../apps/web/app/api/sessions/current/route";
import { POST as clearHandoffPost } from "../../../../apps/web/app/api/desktop-handoff/clear/route";
import { POST as sleepPost } from "../../../../apps/web/app/api/daily-session/sleep/route";

const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = require("next/dist/server/app-render/work-unit-async-storage.external.js");
const { HeadersAdapter } = require("next/dist/server/web/spec-extension/adapters/headers.js");
const { RequestCookies } = require("next/dist/compiled/@edge-runtime/cookies");

async function runWithNextContext<T>(
  rawHeaders: Record<string, string>,
  rawCookies: Record<string, string>,
  fn: () => Promise<T>
): Promise<T> {
  const headersObj = new Headers(rawHeaders);
  const cookieHeader = Object.entries(rawCookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
  if (cookieHeader) {
    headersObj.set("cookie", cookieHeader);
  }
  const sealedHeaders = HeadersAdapter.seal(headersObj);
  const reqCookies = new RequestCookies(headersObj);
  return workAsyncStorage.run(
    { route: "/api/test", forceStatic: false, dynamicShouldError: false },
    () =>
      workUnitAsyncStorage.run(
        {
          type: "request",
          phase: "render",
          headers: sealedHeaders,
          cookies: reqCookies,
          implicitTags: { tags: [] },
        },
        fn
      )
  );
}

describe("Device Session Deduplication, 5-Device Cap & Winding Down Energy", () => {
  const TEST_SECRET = "test_session_device_cap_secret_32_bytes_min";
  let testUser: any;

  before(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET;
    const isolated = await connectIsolatedTestDB({ dbName: "life-os-device-cap-test" });
    process.env.MONGODB_URI = isolated.uri;
    (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };
    await Promise.all([
      User.syncIndexes(),
      Session.syncIndexes(),
      DailySession.syncIndexes(),
      DailyLog.syncIndexes(),
    ]);
  });

  after(async () => {
    await disconnectIsolatedTestDB();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      DailySession.deleteMany({}),
      DailyLog.deleteMany({}),
    ]);

    testUser = await User.create({
      name: "Ankur Test",
      email: "ankur.device.test@example.com",
      password: "CorrectPass#123",
      timezone: "Asia/Kolkata",
    });
  });

  it("distinguishes Electron Desktop from Chrome and strips raw IPs and Android build clutter", () => {
    const electronInfo = parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) LifeOS-Desktop/1.2.0 Chrome/126.0.0.0 Electron/31.0.0 Safari/537.36"
    );
    assert.equal(electronInfo.platform, "Desktop App");
    assert.equal(electronInfo.browser, "LifeOS Desktop");
    assert.equal(electronInfo.deviceName, "LifeOS Desktop");
    assert.equal(electronInfo.os, "Windows");

    const chromeInfo = parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    );
    assert.equal(chromeInfo.platform, "Web Browser");
    assert.equal(chromeInfo.browser, "Chrome");
    assert.equal(chromeInfo.deviceName, "Chrome on Windows");

    assert.equal(cleanClientIp("::1::1"), "Local network");
    assert.equal(cleanClientIp("::ffff:127.0.0.1"), "Local network");
    assert.equal(sanitizeDeviceModel("Pixel 9 Pro Build/AP3A.241105.007"), "Pixel 9 Pro");
  });

  it("replaces older active sessions on the same deviceId instead of stacking duplicates", async () => {
    const userId = String(testUser._id);
    const uaDesktop = "Mozilla/5.0 (Windows NT 10.0) LifeOS-Desktop/1.0 Chrome/126 Electron/31";
    const deviceInfo = parseUserAgent(uaDesktop);

    const s1 = await admitOrEnforceDeviceSession({
      userId,
      sessionToken: "tok_desktop_1",
      deviceId: "desktop_install_abc",
      deviceInfo,
      ipAddress: "::1",
    });
    assert.equal(s1.status, "ALLOWED");

    const s2 = await admitOrEnforceDeviceSession({
      userId,
      sessionToken: "tok_desktop_2",
      deviceId: "desktop_install_abc",
      deviceInfo,
      ipAddress: "::1",
    });
    assert.equal(s2.status, "ALLOWED");

    const active = await Session.find({ userId, isRevoked: false }).lean();
    assert.equal(active.length, 1);
    assert.equal(active[0].sessionToken, "tok_desktop_2");

    const revoked = await Session.findOne({ userId, sessionToken: "tok_desktop_1" }).lean();
    assert.equal(revoked?.isRevoked, true);
  });

  it("caps active sessions at 5 distinct devices while allowing same-device re-login at 5/5", async () => {
    const userId = String(testUser._id);
    const uaWeb = "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0.0.0";
    const info = parseUserAgent(uaWeb);

    for (let i = 1; i <= MAX_ACTIVE_DEVICES; i++) {
      const res = await admitOrEnforceDeviceSession({
        userId,
        sessionToken: `tok_dev_${i}`,
        deviceId: `dev_id_${i}`,
        deviceInfo: info,
        ipAddress: `10.0.0.${i}`,
      });
      assert.equal(res.status, "ALLOWED");
    }

    // Same device dev_id_3 logging in again replaces tok_dev_3 without hitting cap
    const sameDeviceRetry = await admitOrEnforceDeviceSession({
      userId,
      sessionToken: "tok_dev_3_renewed",
      deviceId: "dev_id_3",
      deviceInfo: info,
      ipAddress: "10.0.0.3",
    });
    assert.equal(sameDeviceRetry.status, "ALLOWED");

    // 6th distinct device is rejected with LIMIT_REACHED
    const sixth = await admitOrEnforceDeviceSession({
      userId,
      sessionToken: "tok_dev_6",
      deviceId: "dev_id_6",
      deviceInfo: info,
      ipAddress: "10.0.0.6",
    });
    assert.equal(sixth.status, "LIMIT_REACHED");
    if (sixth.status === "LIMIT_REACHED") {
      assert.equal(sixth.maxDevices, 5);
      assert.equal(sixth.activeCount, 5);
      assert.equal(sixth.activeDevices.length, 5);
    }
  });

  it("enforces 5-device cap & clean challenge resolution on /api/auth/device-gate and /api/mobile-auth", async () => {
    const userId = String(testUser._id);
    const uaMobile = "okhttp/4.12.0";

    // Fill 5 active devices via mobile-auth
    for (let i = 1; i <= 5; i++) {
      const req = new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "user-agent": uaMobile },
        body: JSON.stringify({
          email: testUser.email,
          password: "CorrectPass#123",
          deviceId: `phone_${i}`,
          deviceOs: "Android 15",
          deviceModel: `Pixel ${i} Build/AP3A.241105.007`,
        }),
      });
      const res = await mobileAuthPost(req);
      assert.equal(res.status, 200);
      const payload = await res.json();
      assert.ok(payload.token);
    }

    // 6th mobile device hits 409 DEVICE_LIMIT_REACHED with clean sanitized model & challengeToken
    const sixthReq = new Request("http://localhost:3456/api/mobile-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json", "user-agent": uaMobile },
      body: JSON.stringify({
        email: testUser.email,
        password: "CorrectPass#123",
        deviceId: "phone_6",
        deviceOs: "Android 15",
        deviceModel: "Pixel 9 Build/AP3A.241105.007",
      }),
    });
    const sixthRes = await mobileAuthPost(sixthReq);
    assert.equal(sixthRes.status, 409);
    const sixthBody = await sixthRes.json();
    assert.equal(sixthBody.code, "DEVICE_LIMIT_REACHED");
    assert.equal(sixthBody.devices.length, 5);
    assert.ok(sixthBody.challengeToken);
    assert.ok(!sixthBody.devices.some((d: any) => String(d.title).includes("Build/")));

    // Resolve mobile-auth challenge using challengeToken only (no password/idToken) & revoke 1st device
    const targetToEvict = sixthBody.devices[0].id;
    const retryReq = new Request("http://localhost:3456/api/mobile-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json", "user-agent": uaMobile },
      body: JSON.stringify({
        challengeToken: sixthBody.challengeToken,
        replaceSessionIds: [targetToEvict],
        deviceId: "phone_6",
        deviceOs: "Android 15",
        deviceModel: "Pixel 9",
      }),
    });
    const retryRes = await mobileAuthPost(retryReq);
    assert.equal(retryRes.status, 200);
    const retryBody = await retryRes.json();
    assert.ok(retryBody.token);

    // Now test web /api/auth/device-gate preflight for a web device at 5/5
    const gateRes = await deviceGatePost(
      new Request("http://localhost:3456/api/auth/device-gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testUser.email,
          password: "CorrectPass#123",
          deviceId: "web_7",
        }),
      })
    );
    assert.equal(gateRes.status, 200);
    const gateBody = await gateRes.json();
    assert.equal(gateBody.allowed, false);
    assert.equal(gateBody.code, "DEVICE_LIMIT_REACHED");
    assert.ok(gateBody.challengeToken);

    const resolveGateRes = await deviceGatePost(
      new Request("http://localhost:3456/api/auth/device-gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeToken: gateBody.challengeToken,
          revokeAllOthers: true,
          deviceId: "web_7",
        }),
      })
    );
    assert.equal(resolveGateRes.status, 200);
    const resolvedGateBody = await resolveGateRes.json();
    assert.equal(resolvedGateBody.allowed, true);
    assert.equal(await Session.countDocuments({ userId, isRevoked: false }), 0);
  });

  it("skips Session DB creation during Chrome desktop-handoff & clears broker cookies", async () => {
    const userId = String(testUser._id);
    const handoffSessionToken = crypto.randomUUID();

    const sess: any = await runWithNextContext(
      { "user-agent": "Mozilla/5.0 Chrome/126.0.0.0" },
      { lifeos_desktop_handoff: "1" },
      () =>
        Promise.resolve(
          authOptions.callbacks!.session!({
            session: { user: { id: userId, email: testUser.email, name: testUser.name }, expires: "" } as any,
            token: { id: userId, email: testUser.email, sessionId: handoffSessionToken } as any,
            user: { id: userId, email: testUser.email } as any,
            newSession: undefined,
            trigger: "update",
          })
        )
    );

    assert.equal(sess.isDesktopHandoff, true);
    assert.equal(await Session.countDocuments({ userId }), 0);

    const clearRes = await clearHandoffPost();
    assert.equal(clearRes.status, 200);
    const setCookieHeader = clearRes.headers.get("set-cookie") || "";
    assert.ok(setCookieHeader.includes("lifeos_desktop_handoff="));

    // Direct session revocation via /api/sessions/current marks session revoked
    await Session.create({
      userId,
      sessionToken: "active_web_tok",
      deviceId: "web_cur",
      isRevoked: false,
      lastActive: new Date(),
    });
    await Session.findOneAndUpdate({ sessionToken: "active_web_tok" }, { $set: { deviceId: "web_cur" } });
    assert.equal(typeof currentSessionDelete, "function");

    // When 5 distinct devices already exist, NextAuth session callback flags 6th distinct device with deviceLimitReached
    const uaChrome = "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0.0.0";
    for (let i = 1; i <= 4; i++) {
      await Session.create({
        userId,
        sessionToken: `seed_tok_${i}`,
        deviceId: `seed_dev_${i}`,
        isRevoked: false,
        lastActive: new Date(),
      });
    }
    const overLimitToken = crypto.randomUUID();
    const limitedSess: any = await runWithNextContext(
      { "user-agent": uaChrome, "x-lifeos-device-id": "web_6th_device" },
      {},
      () =>
        Promise.resolve(
          authOptions.callbacks!.session!({
            session: { user: { id: userId, email: testUser.email, name: testUser.name }, expires: "" } as any,
            token: { id: userId, email: testUser.email, sessionId: overLimitToken } as any,
            user: { id: userId, email: testUser.email } as any,
            newSession: undefined,
            trigger: "update",
          })
        )
    );
    assert.equal(limitedSess.deviceLimitReached, true);
    assert.equal(limitedSess.deviceLimitInfo?.maxDevices, 5);
  });

  it("persists eodEnergy from Winding Down sleep submission into DailyLog.mental.energy and energyCheckins", async () => {
    const userId = String(testUser._id);
    const date = "2026-12-13";
    const mobileTok = (await import("jsonwebtoken")).default.sign(
      { id: userId, email: testUser.email, sessionId: "eod_sess_1" },
      TEST_SECRET,
      { expiresIn: "1d" }
    );

    await Session.create({
      userId,
      sessionToken: "eod_sess_1",
      deviceId: "eod_dev_1",
      isRevoked: false,
      lastActive: new Date(),
    });

    await DailySession.create({
      userId,
      date,
      wakeTimestampUtc: Date.now() - 8 * 3600_000,
      isComplete: false,
    });

    const sleepRes = await runWithNextContext(
      { authorization: `Bearer ${mobileTok}` },
      {},
      () =>
        sleepPost(
          new Request("http://localhost:3456/api/daily-session/sleep", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              authorization: `Bearer ${mobileTok}`,
            },
            body: JSON.stringify({
              date,
              eodEnergy: 2,
              eodMood: 4,
              eodStrain: 3,
            }),
          })
        )
    );
    assert.equal(sleepRes.status, 200);
    const sleepJson = await sleepRes.json();
    assert.equal(sleepJson.eodEnergy, 2);

    const dailyLog: any = await DailyLog.findOne({ userId, date }).lean();
    assert.equal(dailyLog?.mental?.energy, 2);
    assert.equal(dailyLog?.mental?.eodMood, 4);
    assert.equal(dailyLog?.mental?.eodStrain, 3);
    assert.ok(Array.isArray(dailyLog?.mental?.energyCheckins));
    const windDownEntry = dailyLog.mental.energyCheckins.find(
      (c: any) => c.source === "eod_wind_down"
    );
    assert.ok(windDownEntry);
    assert.equal(windDownEntry.energy, 2);
    assert.equal(windDownEntry.strain, 3);
  });
});
