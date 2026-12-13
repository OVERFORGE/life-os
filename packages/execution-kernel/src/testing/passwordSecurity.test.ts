import "./helpers/registerNextAls";
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import {
  evaluatePasswordStrength,
  validatePasswordForm,
} from "../../../../apps/web/features/settings/passwordSecurityUtils";
import { User } from "../../../../apps/web/server/db/models/User";
import { Session } from "../../../../apps/web/server/db/models/Session";
import { GET as userGet, PUT as userPut } from "../../../../apps/web/app/api/user/route";
import { authOptions } from "../../../../apps/web/lib/authOptions";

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

describe("Password Security Utils & Desktop/Web Password Flows", () => {
  const origEnv = { ...process.env };

  before(async () => {
    process.env.NEXTAUTH_SECRET = "test-nextauth-secret-for-password-suite-32chars";
    process.env.CREDENTIAL_ENCRYPTION_KEY = "test-vault-master-key-for-password-suite";
    const isolated = await connectIsolatedTestDB({ dbName: "life-os-password-security-test" });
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

  it("validates password strength and create/change forms cleanly", () => {
    assert.equal(evaluatePasswordStrength("").label, "Too short");
    assert.equal(evaluatePasswordStrength("12345").label, "Too short");
    assert.equal(evaluatePasswordStrength("abcdef").label, "Weak");
    assert.equal(evaluatePasswordStrength("abcdefgh").label, "Fair");
    assert.equal(evaluatePasswordStrength("Abcdef12").label, "Strong");

    // Google user (no password yet)
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: false,
        oldPassword: "",
        newPassword: "123",
        confirmPassword: "123",
      }),
      { ok: false, error: "New password must be at least 6 characters." }
    );
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: false,
        oldPassword: "",
        newPassword: "Stronger99!",
        confirmPassword: "Different99!",
      }),
      { ok: false, error: "New passwords do not match." }
    );
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: false,
        oldPassword: "",
        newPassword: "Stronger99!",
        confirmPassword: "Stronger99!",
      }),
      { ok: true }
    );

    // Existing password user
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: true,
        oldPassword: "",
        newPassword: "NewPassword1!",
        confirmPassword: "NewPassword1!",
      }),
      { ok: false, error: "Enter your current password." }
    );
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: true,
        oldPassword: "OldPassword1!",
        newPassword: "OldPassword1!",
        confirmPassword: "OldPassword1!",
      }),
      { ok: false, error: "Choose a different password from your current one." }
    );
    assert.deepEqual(
      validatePasswordForm({
        hasPassword: true,
        oldPassword: "OldPassword1!",
        newPassword: "NewPassword1!",
        confirmPassword: "NewPassword1!",
      }),
      { ok: true }
    );
  });

  it("supports Google-first set password, password validation, password login, and password change with session revocation", async () => {
    const googleUser = await User.create({
      name: "Google User",
      email: "googleuser@example.com",
      avatar: "https://example.com/avatar.png",
    });

    const currentSessionId = "desktop_sess_active";
    const otherSessionId = "other_device_sess";
    await Session.create([
      {
        userId: String(googleUser._id),
        sessionToken: currentSessionId,
        deviceType: "desktop",
        platform: "Desktop App",
        isRevoked: false,
      },
      {
        userId: String(googleUser._id),
        sessionToken: otherSessionId,
        deviceType: "web",
        platform: "Web Browser",
        isRevoked: false,
      },
    ]);

    const bearer = jwt.sign(
      { id: String(googleUser._id), email: googleUser.email, sessionId: currentSessionId },
      process.env.NEXTAUTH_SECRET!,
      { expiresIn: "1h" }
    );
    const authHeaders = { authorization: `Bearer ${bearer}` };

    // 1. GET /api/user initially reports hasPassword: false
    const get1 = await runWithHeaders(authHeaders, () => userGet());
    assert.equal(get1.status, 200);
    const body1 = await get1.json();
    assert.equal(body1.hasPassword, false);

    // 2. Rejects short password (<6) cleanly with 400 (not silent 200)
    const shortRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ password: "123", confirmPassword: "123" }),
        })
      )
    );
    assert.equal(shortRes.status, 400);

    // 3. Rejects mismatched confirmPassword cleanly with 400
    const mismatchRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ password: "FirstPassword1!", confirmPassword: "WrongConfirm1!" }),
        })
      )
    );
    assert.equal(mismatchRes.status, 400);

    // 4. First-time set password succeeds without oldPassword
    const setRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ password: "FirstPassword1!", confirmPassword: "FirstPassword1!" }),
        })
      )
    );
    assert.equal(setRes.status, 200);
    const setJson = await setRes.json();
    assert.equal(setJson.hasPassword, true);

    // 5. GET /api/user now reports hasPassword: true
    const get2 = await runWithHeaders(authHeaders, () => userGet());
    assert.equal((await get2.json()).hasPassword, true);

    // 6. CredentialsProvider sign-in works with mixed-case email and new password
    const credProvider = authOptions.providers.find(
      (p: any) => p.id === "credentials" || p.options?.id === "credentials"
    ) as any;
    const authorize = credProvider?.options?.authorize || credProvider?.authorize;
    assert.ok(authorize);
    const signedUser = await authorize(
      {
        email: "  GoogleUser@Example.COM ",
        password: "FirstPassword1!",
      },
      {}
    );
    assert.equal(signedUser.email, "googleuser@example.com");

    // 7. Changing password requires correct oldPassword
    const missingOldRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ password: "SecondPassword2!", confirmPassword: "SecondPassword2!" }),
        })
      )
    );
    assert.equal(missingOldRes.status, 400);

    const wrongOldRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            oldPassword: "WrongOldPassword!",
            password: "SecondPassword2!",
            confirmPassword: "SecondPassword2!",
          }),
        })
      )
    );
    assert.equal(wrongOldRes.status, 401);

    // 8. Changing password with right oldPassword succeeds, updates login, and keeps current session while revoking other devices
    const changeRes = await runWithHeaders(authHeaders, () =>
      userPut(
        new Request("http://localhost:3456/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            oldPassword: "FirstPassword1!",
            password: "SecondPassword2!",
            confirmPassword: "SecondPassword2!",
          }),
        })
      )
    );
    assert.equal(changeRes.status, 200);

    const updatedSignedUser = await authorize(
      {
        email: "googleuser@example.com",
        password: "SecondPassword2!",
      },
      {}
    );
    assert.equal(updatedSignedUser.email, "googleuser@example.com");

    await assert.rejects(() =>
      authorize(
        {
          email: "googleuser@example.com",
          password: "FirstPassword1!",
        },
        {}
      )
    );

    const currSess = await Session.findOne({ sessionToken: currentSessionId }).lean();
    const otherSess = await Session.findOne({ sessionToken: otherSessionId }).lean();
    assert.equal((currSess as any)?.isRevoked, false);
    assert.equal((otherSess as any)?.isRevoked, true);
  });
});
