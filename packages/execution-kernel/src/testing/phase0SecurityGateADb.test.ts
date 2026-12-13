import "./helpers/registerNextAls";
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import os from "os";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { OAuth2Client } from "../../../../apps/web/node_modules/google-auth-library";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";

import { CredentialVault } from "../shared/CredentialVault";
import { verifyAppJwt, getAuthSession } from "../../../../apps/web/lib/auth";
import { authOptions } from "../../../../apps/web/lib/authOptions";
import { getMobileSession } from "../../../../apps/web/server/auth/mobile";
import { User } from "../../../../apps/web/server/db/models/User";
import { Session } from "../../../../apps/web/server/db/models/Session";
import { UserProviderConnection } from "../../../../apps/web/server/db/models/UserProviderConnection";
import { FoodItem } from "../../../../apps/web/server/db/models/FoodItem";
import { runCredentialVaultMigration } from "../../../../scripts/migrate-credential-vault";

import { POST as mobileAuthPost } from "../../../../apps/web/app/api/mobile-auth/route";
import { DELETE as currentSessionDelete } from "../../../../apps/web/app/api/sessions/current/route";
import { GET as userGet, PUT as userPut } from "../../../../apps/web/app/api/user/route";
import { POST as userUploadPost } from "../../../../apps/web/app/api/user/upload/route";
import { GET as ttsGet, POST as ttsPost } from "../../../../apps/web/app/api/voice/tts/route";
import { POST as voiceTranscribePost } from "../../../../apps/web/app/api/voice/transcribe/route";
import { POST as transcribePost } from "../../../../apps/web/app/api/transcribe/route";
import { POST as uploadPost } from "../../../../apps/web/app/api/upload/route";
import { GET as googleCallbackGet } from "../../../../apps/web/app/api/connections/google/callback/route";
import { GET as spotifyCallbackGet } from "../../../../apps/web/app/api/connections/spotify/callback/route";
import { POST as providerConnectPost } from "../../../../apps/web/app/api/connections/[providerId]/connect/route";
import { POST as providerTestPost } from "../../../../apps/web/app/api/connections/[providerId]/test/route";
import { POST as foodLibraryPost } from "../../../../apps/web/app/api/nutrition/library/route";
import {
  encodeOAuthState,
  decodeOAuthState,
  renderConnectionCallbackHtml,
} from "../../../../apps/web/server/auth/oauthState";
import {
  FoodItemCreateSchema,
  DayTemplateCreateSchema,
  WorkoutRoutineCreateSchema,
} from "../../../../apps/web/features/catalog/schemas/catalogSchemas";

// Next.js 16 request AsyncLocalStorage helper so Next routes using headers() execute faithfully in-process.
const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = require("next/dist/server/app-render/work-unit-async-storage.external.js");
const { HeadersAdapter } = require("next/dist/server/web/spec-extension/adapters/headers.js");

async function runWithNextHeaders<T>(rawHeaders: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const sealed = HeadersAdapter.seal(new Headers(rawHeaders));
  return workAsyncStorage.run(
    { route: "/api/test", forceStatic: false, dynamicShouldError: false },
    () =>
      workUnitAsyncStorage.run(
        { type: "request", phase: "render", headers: sealed, implicitTags: { tags: [] } },
        fn
      )
  );
}

describe("Phase 0 — Gate A Security & Credential Migration Verification", () => {
  const origEnv = { ...process.env };
  const origVerifyIdToken = OAuth2Client.prototype.verifyIdToken;

  const TEST_NEXTAUTH_SECRET = "test_gate_a_nextauth_secret_32bytes_min";
  const TEST_PREV_SECRET = "test_gate_a_prev_nextauth_secret_32bytes";
  const TEST_VAULT_KEY = "test_gate_a_vault_master_key_32bytes_v2";
  const TEST_GOOGLE_CID = "test-google-client-id.apps.googleusercontent.com";

  before(async () => {
    process.env.NEXTAUTH_SECRET = TEST_NEXTAUTH_SECRET;
    process.env.NEXTAUTH_SECRET_PREVIOUS = TEST_PREV_SECRET;
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_VAULT_KEY;
    process.env.GOOGLE_CLIENT_ID = TEST_GOOGLE_CID;
    delete process.env.SPOTIFY_ACCESS_TOKEN;

    const isolated = await connectIsolatedTestDB({ dbName: "life-os-phase0-gate-a" });
    process.env.MONGODB_URI = isolated.uri;
    (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };
    await Promise.all([
      User.syncIndexes(),
      Session.syncIndexes(),
      UserProviderConnection.syncIndexes(),
      FoodItem.syncIndexes(),
    ]);
  });

  after(async () => {
    OAuth2Client.prototype.verifyIdToken = origVerifyIdToken;
    (global as any).mongoose = { conn: null, promise: null };
    await disconnectIsolatedTestDB({ dropDatabase: true });
    process.env = origEnv;
  });

  beforeEach(async () => {
    process.env.NEXTAUTH_SECRET = TEST_NEXTAUTH_SECRET;
    process.env.NEXTAUTH_SECRET_PREVIOUS = TEST_PREV_SECRET;
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_VAULT_KEY;
    process.env.GOOGLE_CLIENT_ID = TEST_GOOGLE_CID;
    delete process.env.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS;
    delete process.env.SPOTIFY_ACCESS_TOKEN;
    delete process.env.LIFEOS_LOCAL_BRIDGE;
    delete process.env.VERCEL;
    OAuth2Client.prototype.verifyIdToken = origVerifyIdToken;

    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      UserProviderConnection.deleteMany({}),
      FoodItem.deleteMany({}),
    ]);
  });

  // =========================================================================
  // GA-1: Identity Chain Hardening (MOB-SEC-001)
  // =========================================================================
  it("GA-1: /api/mobile-auth rejects unverified email payloads and enforces Google idToken + bcrypt verification", async () => {
    // 1. Client-supplied email without password or idToken MUST return 401
    const resEmailOnly = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "victim@example.com", name: "Attacker" }),
      })
    );
    assert.equal(resEmailOnly.status, 401);

    // 2. Tampered or wrong-audience Google idToken MUST return 401
    OAuth2Client.prototype.verifyIdToken = (async () => {
      throw new Error("Wrong recipient / bad signature");
    }) as any;
    const resBadToken = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "forged.jwt.token" }),
      })
    );
    assert.equal(resBadToken.status, 401);

    // 3. Unverified email claim MUST return 401
    OAuth2Client.prototype.verifyIdToken = (async () => ({
      getPayload: () => ({
        email: "unverified@example.com",
        email_verified: false,
        iss: "https://accounts.google.com",
      }),
    })) as any;
    const resUnverified = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "valid_sig_unverified_email" }),
      })
    );
    assert.equal(resUnverified.status, 401);

    // 4. Wrong issuer MUST return 401
    OAuth2Client.prototype.verifyIdToken = (async () => ({
      getPayload: () => ({
        email: "alice@example.com",
        email_verified: true,
        iss: "https://evil-idp.example",
      }),
    })) as any;
    const resWrongIss = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "wrong_iss_token" }),
      })
    );
    assert.equal(resWrongIss.status, 401);

    // 5. Verified Google idToken MUST succeed and create persistent Session + signed JWT
    OAuth2Client.prototype.verifyIdToken = (async (opts: any) => {
      assert.ok(Array.isArray(opts.audience) && opts.audience.includes(TEST_GOOGLE_CID));
      return {
        getPayload: () => ({
          email: "alice@example.com",
          email_verified: true,
          name: "Alice Sovereign",
          picture: "https://example.com/alice.png",
          iss: "https://accounts.google.com",
        }),
      };
    }) as any;

    const resOk = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "verified.google.id.token", deviceOs: "Android", deviceModel: "Pixel 9" }),
      })
    );
    assert.equal(resOk.status, 200);
    const data = await resOk.json();
    assert.ok(data.token && data.sessionId && data.user?.id);
    const sessionRow = await Session.findOne({ sessionToken: data.sessionId }).lean();
    assert.ok(sessionRow && (sessionRow as any).isRevoked === false);

    // 6. Password login succeeds for valid bcrypt password and fails 401 for wrong password
    await User.create({
      name: "Bob Password",
      email: "bob@example.com",
      password: "CorrectHorseBattery123!",
    });
    const resWrongPw = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob@example.com", password: "wrong-password" }),
      })
    );
    assert.equal(resWrongPw.status, 401);

    const resRightPw = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob@example.com", password: "CorrectHorseBattery123!" }),
      })
    );
    assert.equal(resRightPw.status, 200);
  });

  // =========================================================================
  // GA-2 & GA-9: Fail-Closed Secrets & Desktop/Web Regression (MOB-SEC-002)
  // =========================================================================
  it("GA-2 & GA-9: Secrets fail closed when unset, reject fallback literals, and pass rolling rotation + Desktop/Web regression", async () => {
    const user = await User.create({
      name: "Desktop User",
      email: "desktop@example.com",
      password: "StrongPassword123!",
    });

    // Token signed under legacy fallback secret MUST be rejected everywhere
    const forgedFallbackToken = jwt.sign(
      { id: String(user._id), email: user.email, sessionId: "fake_sess" },
      "fallback-secret-key-12345",
      { expiresIn: "1h" }
    );
    assert.equal(verifyAppJwt(forgedFallbackToken), null);
    assert.equal(
      await getMobileSession(
        new Request("http://localhost:3456/api/test", {
          headers: { Authorization: `Bearer ${forgedFallbackToken}` },
        })
      ),
      null
    );

    // Rolling secret rotation: JWT signed under NEXTAUTH_SECRET_PREVIOUS verifies cleanly
    const prevToken = jwt.sign(
      { id: String(user._id), email: user.email },
      TEST_PREV_SECRET,
      { expiresIn: "5m" }
    );
    const verifiedPrev = verifyAppJwt(prevToken);
    assert.equal(verifiedPrev?.email, user.email);

    // Desktop CredentialsProvider loopback authorize regression
    const credProvider = authOptions.providers.find((p: any) => p.id === "credentials") as any;
    assert.ok(credProvider?.options?.authorize || credProvider?.authorize);
    const authorize = credProvider.options?.authorize || credProvider.authorize;

    const desktopAuthed = await authorize({ token: prevToken }, {});
    assert.equal(desktopAuthed?.email, user.email);

    const webPasswordAuthed = await authorize(
      { email: user.email, password: "StrongPassword123!" },
      {}
    );
    assert.equal(webPasswordAuthed?.id, String(user._id));

    await assert.rejects(() => authorize({ token: forgedFallbackToken }, {}));

    // When NEXTAUTH_SECRET is unset, everything MUST fail closed
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.NEXTAUTH_SECRET_PREVIOUS;
    assert.equal(verifyAppJwt(prevToken), null);

    const noSecretRes = await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email, password: "StrongPassword123!" }),
      })
    );
    assert.equal(noSecretRes.status, 500);
  });

  // =========================================================================
  // GA-3: Historical enc:v1: -> enc:v2: DB Migration + Plaintext Token Strip
  // =========================================================================
  it("GA-3: migrate-credential-vault safely backs up, re-encrypts enc:v1: -> enc:v2:, and strips preferences.token", async () => {
    // Seed enc:v1: using only NEXTAUTH_SECRET (simulating pre-migration production DB records)
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    const encV1Payload = CredentialVault.encrypt("ya29.legacy_google_access_token");
    const encV1Refresh = CredentialVault.encrypt("1//legacy_refresh_token");
    assert.ok(encV1Payload.startsWith("enc:v1:"));

    await UserProviderConnection.create({
      userId: "user_mig_1",
      providerId: "google_calendar",
      providerDisplayName: "Google Calendar",
      status: "ACTIVE",
      authType: "OAUTH2",
      encryptedTokenPayload: encV1Payload,
      preferences: {
        token: "ya29.legacy_google_access_token",
        accessToken: "ya29.legacy_google_access_token",
        refreshToken: encV1Refresh,
        clientId: "public_client_id",
      },
    });

    // Enable new v2 key (and retain legacy fallback check via enc:v1: NEXTAUTH_SECRET)
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_VAULT_KEY;
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "lifeos-mig-backup-"));

    try {
      const drySummary = await runCredentialVaultMigration({
        useExistingConnection: true,
        execute: false,
      });
      assert.equal(drySummary.migratedPayloads, 1);
      assert.equal(drySummary.strippedRedundantPrefTokens, 2);
      assert.equal(drySummary.backupPath, null);

      const beforeExec = await UserProviderConnection.findOne({ userId: "user_mig_1" }).lean();
      assert.equal((beforeExec as any).encryptedTokenPayload, encV1Payload);

      const execSummary = await runCredentialVaultMigration({
        useExistingConnection: true,
        execute: true,
        backupDir,
      });
      assert.equal(execSummary.migratedPayloads, 1);
      assert.equal(execSummary.migratedPrefSecrets, 1);
      assert.equal(execSummary.strippedRedundantPrefTokens, 2);
      assert.ok(execSummary.backupPath && fs.existsSync(execSummary.backupPath));

      const afterExec = await UserProviderConnection.findOne({ userId: "user_mig_1" }).lean() as any;
      assert.ok(afterExec.encryptedTokenPayload.startsWith("enc:v2:"));
      assert.equal(CredentialVault.decrypt(afterExec.encryptedTokenPayload), "ya29.legacy_google_access_token");
      assert.equal(afterExec.keyVersion, 2);

      const prefs = afterExec.preferences instanceof Map
        ? Object.fromEntries(afterExec.preferences)
        : afterExec.preferences;
      assert.equal(prefs.token, undefined);
      assert.equal(prefs.accessToken, undefined);
      assert.equal(prefs.clientId, "public_client_id");
      assert.ok(prefs.refreshToken.startsWith("enc:v2:"));
      assert.equal(CredentialVault.decrypt(prefs.refreshToken), "1//legacy_refresh_token");
    } finally {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // GA-4: Session Revocation End-to-End (MOB-SEC-006)
  // =========================================================================
  it("GA-4: Revoked sessions fail closed across getAuthSession, /api/user, /api/user/upload, DELETE /sessions/current & password change", async () => {
    const user = await User.create({
      name: "Revoke Tester",
      email: "revoke@example.com",
      password: "PasswordBefore123!",
    });

    const loginRes = async (device: string) =>
      (await mobileAuthPost(
        new Request("http://localhost:3456/api/mobile-auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: user.email, password: "PasswordBefore123!", deviceModel: device }),
        })
      )).json();

    const sessA = await loginRes("PhoneA");
    const sessB = await loginRes("PhoneB");

    // 1. Valid session passes getAuthSession + GET /api/user
    const resValid = await runWithNextHeaders({ authorization: `Bearer ${sessA.token}` }, () =>
      userGet()
    );
    assert.equal(resValid.status, 200);

    // 2. Unauthenticated /api/user/upload MUST fail 401
    const uploadUnauth = await runWithNextHeaders({}, () =>
      userUploadPost(
        new Request("http://localhost:3456/api/user/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ base64Image: "data:image/png;base64,iVBORw0KGgo=" }),
        })
      )
    );
    assert.equal(uploadUnauth.status, 401);

    // 3. DELETE /api/sessions/current revokes Session A while leaving Session B untouched
    const delRes = await runWithNextHeaders({ authorization: `Bearer ${sessA.token}` }, () =>
      currentSessionDelete()
    );
    assert.equal(delRes.status, 200);

    const revokedGetUser = await runWithNextHeaders({ authorization: `Bearer ${sessA.token}` }, () =>
      userGet()
    );
    assert.equal(revokedGetUser.status, 401);

    const revokedUpload = await runWithNextHeaders({ authorization: `Bearer ${sessA.token}` }, () =>
      userUploadPost(
        new Request("http://localhost:3456/api/user/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ base64Image: "data:image/png;base64,iVBORw0KGgo=" }),
        })
      )
    );
    assert.equal(revokedUpload.status, 401);

    // 4. Token WITHOUT a backing Session record in DB fails closed
    const orphanJwt = jwt.sign(
      { id: String(user._id), email: user.email, sessionId: "nonexistent_session_id" },
      TEST_NEXTAUTH_SECRET,
      { expiresIn: "1h" }
    );
    const orphanSession = await runWithNextHeaders({ authorization: `Bearer ${orphanJwt}` }, () =>
      getAuthSession()
    );
    assert.equal(orphanSession, null);

    // 5. Password change via PUT /api/user revokes all OTHER sessions (login C revokes B)
    const sessC = await loginRes("PhoneC");
    const pwChangeRes = await runWithNextHeaders({ authorization: `Bearer ${sessC.token}` }, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ oldPassword: "PasswordBefore123!", password: "PasswordAfter123!" }),
        })
      )
    );
    assert.equal(pwChangeRes.status, 200);

    const sessBAfterPw = await Session.findOne({ sessionToken: sessB.sessionId }).lean() as any;
    const sessCAfterPw = await Session.findOne({ sessionToken: sessC.sessionId }).lean() as any;
    assert.equal(sessBAfterPw.isRevoked, true);
    assert.equal(sessCAfterPw.isRevoked, false);
  });

  // =========================================================================
  // GA-6: Private Voice & STT Protection (MOB-SEC-003, MOB-SEC-014)
  // =========================================================================
  it("GA-6: TTS enforces 401 + private/no-store cache control and STT endpoints fail closed in dev/test env", async () => {
    const ttsUnauthGet = await runWithNextHeaders({}, () =>
      ttsGet(new NextRequest("http://localhost:3456/api/voice/tts?text=secret&userName=Arjun"))
    );
    assert.equal(ttsUnauthGet.status, 401);
    assert.equal(ttsUnauthGet.headers.get("cache-control"), "private, no-store");

    const ttsUnauthPost = await runWithNextHeaders({}, () =>
      ttsPost(
        new NextRequest("http://localhost:3456/api/voice/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "Private voice journal entry" }),
        })
      )
    );
    assert.equal(ttsUnauthPost.status, 401);
    assert.equal(ttsUnauthPost.headers.get("cache-control"), "private, no-store");

    // Verify STT endpoints reject unauthenticated requests even in non-production NODE_ENV
    const fd1 = new FormData();
    fd1.append("file", new Blob(["fakeaudio"], { type: "audio/wav" }), "note.wav");
    const voiceSttRes = await runWithNextHeaders({}, () =>
      voiceTranscribePost(
        new Request("http://localhost:3456/api/voice/transcribe", { method: "POST", body: fd1 })
      )
    );
    assert.equal(voiceSttRes.status, 401);

    const fd2 = new FormData();
    fd2.append("file", new Blob(["fakeaudio"], { type: "audio/m4a" }), "note.m4a");
    const legacySttRes = await runWithNextHeaders({}, () =>
      transcribePost(
        new Request("http://localhost:3456/api/transcribe", { method: "POST", body: fd2 })
      )
    );
    assert.equal(legacySttRes.status, 401);
  });

  // =========================================================================
  // GA-7: OAuth CSRF/XSS, Tenant Isolation, Upload SSRF & Catalog Schemas
  // =========================================================================
  it("GA-7: HMAC OAuth state, HTML XSS escaping, origin lock, encrypted connect, tenant isolation, SSRF & Zod validation", async () => {
    const user = await User.create({ name: "OAuth User", email: "oauth@example.com", password: "Password123!" });
    const login = await (await mobileAuthPost(
      new Request("http://localhost:3456/api/mobile-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email, password: "Password123!" }),
      })
    )).json();

    // 1. OAuth HMAC state validation & tamper detection
    const signedMobileState = encodeOAuthState(String(user._id), "mobile");
    const decodedOk = decodeOAuthState(signedMobileState);
    assert.deepEqual(decodedOk, { userId: String(user._id), source: "mobile", valid: true });

    const [p, s] = signedMobileState.split(".");
    const tampered = `${Buffer.from(JSON.stringify({ userId: "victim", source: "web", nonce: "00", exp: Date.now() + 99999 })).toString("base64url")}.${s}`;
    assert.equal(decodeOAuthState(tampered).valid, false);
    assert.equal(decodeOAuthState(`${p}.wrongsig`).valid, false);

    // 2. Callback routes MUST return 403 on forged/tampered OAuth state
    const badGoogleCb = await runWithNextHeaders({}, () =>
      googleCallbackGet(
        new NextRequest(`http://localhost:3456/api/connections/google/callback?code=abc&state=${encodeURIComponent(tampered)}`)
      )
    );
    assert.equal(badGoogleCb.status, 403);

    const badSpotifyCb = await runWithNextHeaders({}, () =>
      spotifyCallbackGet(
        new NextRequest(`http://localhost:3456/api/connections/spotify/callback?code=abc&state=${encodeURIComponent(tampered)}`)
      )
    );
    assert.equal(badSpotifyCb.status, 403);

    // 3. XSS escaping & window.location.origin lock + source redirect preservation
    const xssHtml = renderConnectionCallbackHtml({
      title: 'Evil <script>alert("xss")</script>',
      subtitle: '"><img src=x onerror=alert(1)>',
      account: "<svg onload=alert(1)>@gmail.com",
      provider: "google",
      source: "web",
      webRedirectUrl: "/settings?tab=connections",
    });
    assert.ok(xssHtml.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
    assert.ok(!xssHtml.includes("<svg onload"));
    assert.ok(xssHtml.includes("window.location.origin"));
    assert.ok(!xssHtml.includes('postMessage({ type: "LIFEOS_OAUTH_SUCCESS", provider: "google" }, "*")'));

    const mobileHtml = renderConnectionCallbackHtml({
      title: "Connected",
      subtitle: "Done",
      account: "user@gmail.com",
      provider: "google",
      source: "mobile",
      webRedirectUrl: "/settings",
    });
    assert.ok(mobileHtml.includes("mobile://oauth-complete"));

    // 4. POST /api/connections/github/connect encrypts accessToken via CredentialVault
    const connRes = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      providerConnectPost(
        new NextRequest("http://localhost:3456/api/connections/github/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accessToken: "ghp_secret_pat_123" }),
        }),
        { params: Promise.resolve({ providerId: "github" }) }
      )
    );
    assert.equal(connRes.status, 200);
    const savedConn = await UserProviderConnection.findOne({ userId: String(user._id), providerId: "github" }).lean() as any;
    assert.ok(savedConn.encryptedTokenPayload.startsWith("enc:v2:"));
    assert.equal(CredentialVault.decrypt(savedConn.encryptedTokenPayload), "ghp_secret_pat_123");

    // 5. Spotify tenant isolation & Obsidian non-bridge FS block
    await UserProviderConnection.create({
      userId: String(user._id),
      providerId: "spotify",
      providerDisplayName: "Spotify",
      status: "ACTIVE",
      authType: "OAUTH2",
    });
    process.env.SPOTIFY_ACCESS_TOKEN = "owner_env_spotify_token_must_not_leak";
    const spotifyTestRes = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      providerTestPost(new NextRequest("http://localhost:3456/api/connections/spotify/test", { method: "POST" }), {
        params: Promise.resolve({ providerId: "spotify" }),
      })
    );
    const spotifyJson = await spotifyTestRes.json();
    assert.equal(spotifyJson.data?.hasToken, false);

    await UserProviderConnection.create({
      userId: String(user._id),
      providerId: "obsidian_vault",
      providerDisplayName: "Obsidian",
      status: "ACTIVE",
      authType: "LOCAL_STDIO",
      preferences: { vaultPath: "/etc/passwd" },
    });
    const obsidianRes = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      providerTestPost(new NextRequest("http://localhost:3456/api/connections/obsidian_vault/test", { method: "POST" }), {
        params: Promise.resolve({ providerId: "obsidian_vault" }),
      })
    );
    assert.equal(obsidianRes.status, 403);

    // 6. Upload SSRF & folder allowlist
    const ssrfRes = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      uploadPost(
        new Request("http://localhost:3456/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: "http://169.254.169.254/latest/meta-data/", folder: "life-os-uploads" }),
        })
      )
    );
    assert.equal(ssrfRes.status, 400);

    const badFolderRes = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      uploadPost(
        new Request("http://localhost:3456/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: "data:image/png;base64,iVBORw0KGgo=", folder: "../../evil-folder" }),
        })
      )
    );
    assert.equal(badFolderRes.status, 400);

    // 7. Catalog Zod schemas prevent mass assignment & reject bad payloads
    const badFood = await runWithNextHeaders({ authorization: `Bearer ${login.token}` }, () =>
      foodLibraryPost(
        new Request("http://localhost:3456/api/nutrition/library", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "" }),
        })
      )
    );
    assert.equal(badFood.status, 400);

    const strippedFood = FoodItemCreateSchema.parse({
      name: "Oats",
      baseWeight: 100,
      macros: { calories: 380, protein: 13, carbs: 67, fats: 7 },
      userId: "other_victim_user_id",
      __v: 99,
    });
    assert.equal("userId" in strippedFood, false);
    assert.equal(
      DayTemplateCreateSchema.safeParse({
        name: "Cutting",
        meals: [{ mealType: "breakfast", foodItemId: "food_1", customAmount: 80 }],
      }).success,
      true
    );
    assert.equal(
      WorkoutRoutineCreateSchema.safeParse({
        gymId: "gym_1",
        routineName: "Push Pull",
        splitDays: [{ dayName: "Push", exercises: [{ equipmentName: "Bench", targetSets: 3, targetReps: 8 }] }],
      }).success,
      true
    );
  });

  // =========================================================================
  // GA-8: Deep-Link Safety, Manifest Hardening & Repo Secret Scan
  // =========================================================================
  it("GA-8: Android manifest hardening and zero hardcoded secrets or insecure mobile auth patterns across repo", () => {
    const repoRoot = path.resolve(process.cwd());
    const manifest = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/android/app/src/main/AndroidManifest.xml"),
      "utf8"
    );
    assert.ok(manifest.includes('android:allowBackup="false"'));
    assert.ok(manifest.includes('android:value="${googleMapsApiKey}"'));
    assert.ok(/AvenActivity[\s\S]*?android:exported="false"/.test(manifest));

    const loginSrc = fs.readFileSync(path.join(repoRoot, "apps/mobile/app/login.tsx"), "utf8");
    assert.equal(loginSrc.includes("handleDemobypass"), false);
    assert.equal(loginSrc.includes("AsyncStorage"), false);

    const headlessSrc = fs.readFileSync(path.join(repoRoot, "apps/mobile/services/HeadlessActionReceiver.ts"), "utf8");
    assert.equal(headlessSrc.includes("clientSessionToken"), false);

    const bridgeKt = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/android/app/src/main/java/com/overforge/lifeos/LifeOsWidgetBridgeModule.kt"),
      "utf8"
    );
    assert.equal(bridgeKt.includes('.putString("auth_token"'), false);

    const receiverKt = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/android/app/src/main/java/com/overforge/lifeos/WidgetActionReceiver.kt"),
      "utf8"
    );
    assert.equal(receiverKt.includes('prefs.getString("auth_token"'), false);

    // Scan source trees for prohibited secret literals or removed app.json
    assert.equal(fs.existsSync(path.join(repoRoot, "apps/mobile/app.json")), false);
    assert.equal(fs.existsSync(path.join(repoRoot, "apps/mobile/app.config.js")), true);

    const badHits: string[] = [];
    const scanTree = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".git", ".next", "build", ".gradle", ".expo", "dist"].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scanTree(full);
        else if (/\.(ts|tsx|js|jsx|kt|xml|gradle|json)$/.test(entry.name) && !entry.name.endsWith("lock.json")) {
          if (
            full.endsWith("phase0SecurityGateADb.test.ts") ||
            full.endsWith("phase0Security.test.mjs") ||
            full.endsWith("credentialVault.test.ts")
          ) continue;
          const content = fs.readFileSync(full, "utf8");
          if (content.includes("AIzaSy")) badHits.push(`AIzaSy:${full}`);
          if (content.includes("fallback-secret-key-12345")) badHits.push(`fallback-secret:${full}`);
          if (content.includes("lifeos-sovereign-vault-root-entropy-key-2026")) badHits.push(`vault-root:${full}`);
        }
      }
    };
    scanTree(path.join(repoRoot, "apps"));
    scanTree(path.join(repoRoot, "packages"));
    scanTree(path.join(repoRoot, "scripts"));
    assert.deepEqual(badHits, []);
  });
});
