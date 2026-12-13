import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import {
  checkDeviceCapacity,
  normalizeDeviceId,
  revokeSelectedSessions,
} from "@/server/services/sessionManager";

export const runtime = "nodejs";

function getSecret(): string {
  const s = process.env.NEXTAUTH_SECRET?.trim();
  if (!s) throw new Error("NEXTAUTH_SECRET is not configured");
  return s;
}

function verifyChallengeToken(
  token: string,
  expectedDeviceId: string | null
): { userId: string; email: string } | null {
  const secrets = [
    process.env.NEXTAUTH_SECRET?.trim(),
    process.env.NEXTAUTH_SECRET_PREVIOUS?.trim(),
  ].filter((v): v is string => Boolean(v));

  for (const s of secrets) {
    try {
      const decoded: any = jwt.verify(token, s);
      if (
        decoded &&
        decoded.purpose === "device_gate" &&
        typeof decoded.userId === "string" &&
        typeof decoded.email === "string"
      ) {
        if (decoded.deviceId && expectedDeviceId && decoded.deviceId !== expectedDeviceId) {
          return null;
        }
        return { userId: decoded.userId, email: decoded.email };
      }
    } catch {
      // Try rolling key
    }
  }
  return null;
}

export async function POST(req: Request) {
  try {
    const body: any = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const secret = getSecret();
    await connectDB();

    const rawDeviceId =
      typeof body.deviceId === "string"
        ? body.deviceId
        : req.headers.get("x-lifeos-device-id");
    const deviceId = normalizeDeviceId(rawDeviceId);

    // Phase 2: Resolve an active device-limit challenge by signing out chosen device(s)
    if (typeof body.challengeToken === "string" && body.challengeToken.trim()) {
      const claim = verifyChallengeToken(body.challengeToken.trim(), deviceId);
      if (!claim) {
        return NextResponse.json(
          { error: "Device verification expired. Please sign in again." },
          { status: 401 }
        );
      }

      const revokeIds = Array.isArray(body.revokeSessionIds)
        ? body.revokeSessionIds
        : typeof body.revokeSessionId === "string"
          ? [body.revokeSessionId]
          : [];

      await revokeSelectedSessions({
        userId: claim.userId,
        sessionIds: revokeIds,
        revokeAllOthers: Boolean(body.revokeAllOthers),
      });

      const capacity = await checkDeviceCapacity({ userId: claim.userId, deviceId });
      if (!capacity.allowed) {
        return NextResponse.json({
          allowed: false,
          code: "DEVICE_LIMIT_REACHED",
          maxDevices: capacity.maxDevices,
          activeCount: capacity.activeCount,
          devices: capacity.activeDevices,
          challengeToken: body.challengeToken.trim(),
        });
      }

      const loginToken = jwt.sign(
        { id: claim.userId, email: claim.email, purpose: "device_gate_pass" },
        secret,
        { expiresIn: "2m" }
      );
      return NextResponse.json({ allowed: true, loginToken });
    }

    // Phase 1: Credential verification + active session quota check
    const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!rawEmail || !password) {
      return NextResponse.json(
        { error: "Please enter both email and password." },
        { status: 400 }
      );
    }

    const normalizedEmail = rawEmail.toLowerCase();
    let user = await User.findOne({ email: normalizedEmail }).select("+password");
    if (!user && normalizedEmail !== rawEmail) {
      user = await User.findOne({ email: rawEmail }).select("+password");
    }

    if (!user) {
      return NextResponse.json(
        { error: "No account found with this email" },
        { status: 401 }
      );
    }
    if (!user.password) {
      return NextResponse.json(
        {
          error:
            "No password set for this account yet. Sign in with Google, then create one in Settings.",
        },
        { status: 401 }
      );
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }

    const userId = String(user._id);
    const capacity = await checkDeviceCapacity({ userId, deviceId });
    if (capacity.allowed) {
      return NextResponse.json({ allowed: true });
    }

    const challengeToken = jwt.sign(
      {
        purpose: "device_gate",
        userId,
        email: user.email,
        deviceId,
      },
      secret,
      { expiresIn: "5m" }
    );

    return NextResponse.json({
      allowed: false,
      code: "DEVICE_LIMIT_REACHED",
      maxDevices: capacity.maxDevices,
      activeCount: capacity.activeCount,
      devices: capacity.activeDevices,
      challengeToken,
    });
  } catch (err: any) {
    console.error("Device gate error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to verify login session" },
      { status: 500 }
    );
  }
}
