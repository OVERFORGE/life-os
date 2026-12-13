import mongoose from "mongoose";
import { Session } from "@/server/db/models/Session";
import { DeviceInfo } from "@/server/utils/deviceDetect";
import {
  formatCleanNetwork,
  formatCleanOs,
  formatDeviceDisplay,
  sanitizeDeviceModel,
} from "@/lib/deviceDisplay";

export const MAX_ACTIVE_DEVICES = 5;

export interface SanitizedSessionItem {
  id: string;
  deviceId: string | null;
  deviceType: "mobile" | "desktop" | "tablet" | "web";
  platform: string;
  browser: string;
  os: string;
  deviceName: string;
  ipAddress: string;
  title: string;
  subtitle: string;
  networkLabel: string;
  lastActive: string | Date;
  createdAt: string | Date;
  isCurrent: boolean;
}

export function sanitizeSessionRow(
  doc: any,
  currentSessionId?: string | null
): SanitizedSessionItem {
  const platform = doc.platform || "Web Browser";
  const cleanOs = formatCleanOs(doc.os, platform);
  const cleanModel = sanitizeDeviceModel(doc.deviceName || doc.browser);
  const networkLabel = formatCleanNetwork(doc.ipAddress);
  const display = formatDeviceDisplay({
    deviceType: doc.deviceType,
    platform,
    browser: doc.browser,
    os: cleanOs,
    deviceName: cleanModel,
    ipAddress: networkLabel,
    lastActive: doc.lastActive,
  });

  return {
    id: String(doc._id),
    deviceId: typeof doc.deviceId === "string" && doc.deviceId ? doc.deviceId : null,
    deviceType: (doc.deviceType as SanitizedSessionItem["deviceType"]) || "web",
    platform,
    browser: sanitizeDeviceModel(doc.browser) || doc.browser || "Browser",
    os: cleanOs,
    deviceName: display.title,
    ipAddress: networkLabel,
    title: display.title,
    subtitle: display.subtitle,
    networkLabel,
    lastActive: doc.lastActive,
    createdAt: doc.createdAt,
    isCurrent: Boolean(currentSessionId && doc.sessionToken === currentSessionId),
  };
}

export function normalizeDeviceId(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 128);
  return trimmed.length > 0 ? trimmed : null;
}

export async function listActiveSessions(
  userId: string,
  currentSessionId?: string | null
): Promise<SanitizedSessionItem[]> {
  const docs = await Session.find({ userId, isRevoked: false })
    .sort({ lastActive: -1 })
    .lean();
  return docs.map((d) => sanitizeSessionRow(d, currentSessionId));
}

export async function revokeSelectedSessions(params: {
  userId: string;
  sessionIds?: string[];
  revokeAllOthers?: boolean;
  exceptSessionToken?: string | null;
}): Promise<number> {
  const { userId, sessionIds, revokeAllOthers, exceptSessionToken } = params;

  if (revokeAllOthers) {
    const res = await Session.updateMany(
      {
        userId,
        ...(exceptSessionToken ? { sessionToken: { $ne: exceptSessionToken } } : {}),
        isRevoked: false,
      },
      { $set: { isRevoked: true, lastActive: new Date() } }
    );
    return res.modifiedCount ?? 0;
  }

  const validIds = (sessionIds || [])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  if (validIds.length === 0) return 0;

  const res = await Session.updateMany(
    {
      _id: { $in: validIds },
      userId,
      ...(exceptSessionToken ? { sessionToken: { $ne: exceptSessionToken } } : {}),
      isRevoked: false,
    },
    { $set: { isRevoked: true, lastActive: new Date() } }
  );
  return res.modifiedCount ?? 0;
}

/**
 * Checks whether a login from `deviceId` can proceed without exceeding MAX_ACTIVE_DEVICES.
 * Same-device sessions are excluded because login on that same device replaces them cleanly.
 */
export async function checkDeviceCapacity(params: {
  userId: string;
  deviceId?: string | null;
}): Promise<
  | { allowed: true; maxDevices: number; activeCount: number; activeDevices: SanitizedSessionItem[] }
  | { allowed: false; maxDevices: number; activeCount: number; activeDevices: SanitizedSessionItem[] }
> {
  const cleanDeviceId = normalizeDeviceId(params.deviceId);
  const allActive = await Session.find({ userId: params.userId, isRevoked: false })
    .sort({ lastActive: -1 })
    .lean();

  const remainingIfReplaced = cleanDeviceId
    ? allActive.filter((s: any) => s.deviceId !== cleanDeviceId)
    : allActive;

  if (remainingIfReplaced.length >= MAX_ACTIVE_DEVICES) {
    return {
      allowed: false,
      maxDevices: MAX_ACTIVE_DEVICES,
      activeCount: remainingIfReplaced.length,
      activeDevices: remainingIfReplaced.map((d) => sanitizeSessionRow(d, null)),
    };
  }

  return {
    allowed: true,
    maxDevices: MAX_ACTIVE_DEVICES,
    activeCount: remainingIfReplaced.length,
    activeDevices: remainingIfReplaced.map((d) => sanitizeSessionRow(d, null)),
  };
}

export type AdmitSessionResult =
  | { status: "ALLOWED"; session: any }
  | { status: "REVOKED" }
  | {
      status: "LIMIT_REACHED";
      maxDevices: number;
      activeCount: number;
      activeDevices: SanitizedSessionItem[];
    };

/**
 * Enforces same-device session replacement and the 5-device cap before admitting a new Session.
 */
export async function admitOrEnforceDeviceSession(params: {
  userId: string;
  sessionToken: string;
  deviceId?: string | null;
  deviceInfo: DeviceInfo;
  ipAddress?: string;
  replaceSessionIds?: string[];
  revokeAllOthers?: boolean;
}): Promise<AdmitSessionResult> {
  const {
    userId,
    sessionToken,
    deviceInfo,
    ipAddress = "",
    replaceSessionIds,
    revokeAllOthers,
  } = params;
  const cleanDeviceId = normalizeDeviceId(params.deviceId);
  const cleanIp = formatCleanNetwork(ipAddress);
  const cleanName = sanitizeDeviceModel(deviceInfo.deviceName || deviceInfo.browser);

  // 1. Existing session token lookup
  const existing: any = await Session.findOne({ sessionToken }).lean();
  if (existing) {
    if (existing.isRevoked) {
      return { status: "REVOKED" };
    }
    const updated = await Session.findOneAndUpdate(
      { sessionToken, isRevoked: false },
      {
        $set: {
          userId,
          lastActive: new Date(),
          deviceType: deviceInfo.deviceType,
          platform: deviceInfo.platform,
          browser: sanitizeDeviceModel(deviceInfo.browser) || deviceInfo.browser,
          os: formatCleanOs(deviceInfo.os, deviceInfo.platform),
          deviceName: cleanName || existing.deviceName || "",
          ipAddress: cleanIp,
          ...(cleanDeviceId ? { deviceId: cleanDeviceId } : {}),
        },
      },
      { new: true }
    );
    return { status: "ALLOWED", session: updated || existing };
  }

  // 2. Apply explicit device removal if user chose devices to swap out
  if (revokeAllOthers) {
    await revokeSelectedSessions({
      userId,
      revokeAllOthers: true,
      exceptSessionToken: sessionToken,
    });
  } else if (Array.isArray(replaceSessionIds) && replaceSessionIds.length > 0) {
    await revokeSelectedSessions({
      userId,
      sessionIds: replaceSessionIds,
      exceptSessionToken: sessionToken,
    });
  }

  // 3. Always revoke older active session(s) from the SAME physical/app installation
  if (cleanDeviceId) {
    await Session.updateMany(
      {
        userId,
        deviceId: cleanDeviceId,
        sessionToken: { $ne: sessionToken },
        isRevoked: false,
      },
      { $set: { isRevoked: true, lastActive: new Date() } }
    );
  }

  // 4. Enforce 5-device concurrent limit across distinct devices
  const activeOthers = await Session.find({
    userId,
    isRevoked: false,
    sessionToken: { $ne: sessionToken },
  })
    .sort({ lastActive: -1 })
    .lean();

  if (activeOthers.length >= MAX_ACTIVE_DEVICES) {
    return {
      status: "LIMIT_REACHED",
      maxDevices: MAX_ACTIVE_DEVICES,
      activeCount: activeOthers.length,
      activeDevices: activeOthers.map((d) => sanitizeSessionRow(d, null)),
    };
  }

  // 5. Admit new session (atomic conditional insert guarded by sessionToken uniqueness)
  const created = await Session.findOneAndUpdate(
    { sessionToken },
    {
      $set: {
        userId,
        lastActive: new Date(),
        deviceId: cleanDeviceId,
        deviceName: cleanName,
        deviceType: deviceInfo.deviceType,
        platform: deviceInfo.platform,
        browser: sanitizeDeviceModel(deviceInfo.browser) || deviceInfo.browser,
        os: formatCleanOs(deviceInfo.os, deviceInfo.platform),
        ipAddress: cleanIp,
      },
      $setOnInsert: {
        sessionToken,
        isRevoked: false,
      },
    },
    { upsert: true, new: true }
  );

  return { status: "ALLOWED", session: created };
}
