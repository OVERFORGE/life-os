import { NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { cleanClientIp, parseUserAgent } from "@/server/utils/deviceDetect";
import { formatCleanOs, sanitizeDeviceModel } from "@/lib/deviceDisplay";
import {
  admitOrEnforceDeviceSession,
  normalizeDeviceId,
} from "@/server/services/sessionManager";
import { OAuth2Client } from "google-auth-library";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export const runtime = "nodejs";

const googleOAuthClient = new OAuth2Client();

function getAllowedGoogleAudiences(): string[] {
  return [
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_MOBILE_WEB_CLIENT_ID,
    process.env.GOOGLE_ANDROID_CLIENT_ID,
    process.env.GOOGLE_IOS_CLIENT_ID,
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));
}

function verifyMobileChallengeToken(
  token: string,
  expectedDeviceId: string | null
): { userId: string } | null {
  const secrets = [
    process.env.NEXTAUTH_SECRET?.trim(),
    process.env.NEXTAUTH_SECRET_PREVIOUS?.trim(),
  ].filter((v): v is string => Boolean(v));

  for (const s of secrets) {
    try {
      const decoded: any = jwt.verify(token, s);
      if (
        decoded &&
        decoded.purpose === "mobile_device_gate" &&
        typeof decoded.userId === "string"
      ) {
        if (decoded.deviceId && expectedDeviceId && decoded.deviceId !== expectedDeviceId) {
          return null;
        }
        return { userId: decoded.userId };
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
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const secret = process.env.NEXTAUTH_SECRET?.trim();
    if (!secret) {
      throw new Error("NEXTAUTH_SECRET not set");
    }

    await connectDB();

    const rawDeviceId =
      typeof body.deviceId === "string"
        ? body.deviceId
        : req.headers.get("x-lifeos-device-id");
    const deviceId = normalizeDeviceId(rawDeviceId);

    let dbUser: any = null;

    // 0. Device-limit retry challenge (already verified Google or credentials within 5m)
    if (typeof body.challengeToken === "string" && body.challengeToken.trim()) {
      const claim = verifyMobileChallengeToken(body.challengeToken.trim(), deviceId);
      if (!claim) {
        return NextResponse.json(
          { error: "Device verification expired. Please sign in again." },
          { status: 401 }
        );
      }
      dbUser = await User.findById(claim.userId);
      if (!dbUser) {
        return NextResponse.json({ error: "Account not found" }, { status: 401 });
      }
    } else if (typeof body.password === "string" && body.password.length > 0) {
      const normalizedEmail = typeof body.email === "string" ? body.email.toLowerCase().trim() : "";
      if (!normalizedEmail) {
        return NextResponse.json({ error: "Missing email" }, { status: 400 });
      }

      dbUser = await User.findOne({ email: normalizedEmail }).select("+password");
      if (!dbUser) {
        return NextResponse.json({ error: "No account found with this email" }, { status: 401 });
      }
      if (!dbUser.password) {
        return NextResponse.json(
          { error: "This account was created via Google. Please sign in with Google or set a password in Settings." },
          { status: 401 }
        );
      }

      const isMatch = await bcrypt.compare(body.password, dbUser.password);
      if (!isMatch) {
        return NextResponse.json({ error: "Invalid password" }, { status: 401 });
      }
    } else {
      // 2. Google OAuth Sign-In: Cryptographically verified Google ID Token REQUIRED
      const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";
      if (!idToken) {
        return NextResponse.json(
          { error: "Verified Google ID token or password is required" },
          { status: 401 }
        );
      }

      const allowedAudiences = getAllowedGoogleAudiences();
      if (allowedAudiences.length === 0) {
        return NextResponse.json(
          { error: "Google authentication audiences are not configured on server" },
          { status: 500 }
        );
      }

      let payload: any;
      try {
        const ticket = await googleOAuthClient.verifyIdToken({
          idToken,
          audience: allowedAudiences,
        });
        payload = ticket.getPayload();
      } catch {
        return NextResponse.json({ error: "Invalid or expired Google ID token" }, { status: 401 });
      }

      const issuerOk =
        payload?.iss === "https://accounts.google.com" ||
        payload?.iss === "accounts.google.com";
      if (!payload?.email || payload.email_verified !== true || !issuerOk) {
        return NextResponse.json(
          { error: "Google account email is missing or unverified" },
          { status: 401 }
        );
      }

      const verifiedEmail = String(payload.email).toLowerCase().trim();
      const verifiedName =
        (typeof payload.name === "string" && payload.name.trim()) ||
        verifiedEmail.split("@")[0];
      const verifiedPicture =
        typeof payload.picture === "string" ? payload.picture : "";

      dbUser = await User.findOne({ email: verifiedEmail });
      if (!dbUser) {
        dbUser = await User.create({
          name: verifiedName,
          email: verifiedEmail,
          avatar: verifiedPicture,
        });
      } else if (verifiedPicture && !dbUser.avatar) {
        await User.updateOne(
          { _id: dbUser._id },
          { $set: { avatar: verifiedPicture } }
        ).catch(() => {});
      }
    }

    const sessionId = crypto.randomUUID();
    const ua = req.headers.get("user-agent") || "";
    const rawIp =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      "";

    const deviceInfo = parseUserAgent(ua);
    const bodyDeviceOs = typeof body.deviceOs === "string" ? body.deviceOs : "";
    const bodyDeviceModel = typeof body.deviceModel === "string" ? body.deviceModel : "";
    const cleanModel = sanitizeDeviceModel(bodyDeviceModel);

    if (deviceInfo.platform === "Web Browser" || bodyDeviceOs || cleanModel) {
      deviceInfo.platform = "Mobile App";
      deviceInfo.deviceType = "mobile";
      const cleanOs = formatCleanOs(bodyDeviceOs || deviceInfo.os, "Mobile App");
      if (cleanOs && cleanOs !== "Unknown") {
        deviceInfo.os = cleanOs;
      }
      if (cleanModel) {
        deviceInfo.browser = cleanModel;
        deviceInfo.deviceName = cleanModel;
      } else if (!deviceInfo.deviceName) {
        deviceInfo.deviceName = deviceInfo.os === "iOS" ? "iPhone" : "Android Phone";
      }
    }

    const replaceSessionIds = Array.isArray(body.replaceSessionIds)
      ? body.replaceSessionIds.filter((v: any) => typeof v === "string")
      : typeof body.replaceSessionId === "string"
        ? [body.replaceSessionId]
        : [];

    const admit = await admitOrEnforceDeviceSession({
      userId: String(dbUser._id),
      sessionToken: sessionId,
      deviceId,
      deviceInfo,
      ipAddress: cleanClientIp(rawIp),
      replaceSessionIds,
      revokeAllOthers: Boolean(body.revokeAllOthers),
    });

    if (admit.status === "LIMIT_REACHED") {
      const challengeToken = jwt.sign(
        {
          purpose: "mobile_device_gate",
          userId: String(dbUser._id),
          deviceId,
        },
        secret,
        { expiresIn: "5m" }
      );
      return NextResponse.json(
        {
          error: `Device limit reached (${admit.activeCount}/${admit.maxDevices}). Sign out a device to continue.`,
          code: "DEVICE_LIMIT_REACHED",
          maxDevices: admit.maxDevices,
          activeCount: admit.activeCount,
          devices: admit.activeDevices,
          challengeToken,
        },
        { status: 409 }
      );
    }

    if (admit.status !== "ALLOWED" || !admit.session) {
      return NextResponse.json({ error: "Unable to create session" }, { status: 401 });
    }

    const createdSession = admit.session;

    const token = jwt.sign(
      {
        id: dbUser._id.toString(),
        email: dbUser.email,
        name: dbUser.name,
        sessionId,
      },
      secret,
      { expiresIn: "30d" }
    );

    return NextResponse.json({
      token,
      sessionId,
      sessionRecordId: String(createdSession._id),
      user: {
        id: dbUser._id.toString(),
        name: dbUser.name,
        email: dbUser.email,
        image: dbUser.avatar,
      },
    });
  } catch (error: any) {
    console.error("Mobile auth error:", error);
    return NextResponse.json(
      { error: error.message || "Internal Server Error" },
      { status: 500 }
    );
  }
}
