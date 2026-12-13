"use client";

const STORAGE_KEY = "lifeos_device_id_v1";
export const DEVICE_ID_COOKIE_NAME = "lifeos_device_id";

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function readCookieDeviceId(): string | null {
  if (typeof document === "undefined") return null;
  try {
    const match = document.cookie
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${DEVICE_ID_COOKIE_NAME}=`));
    if (!match) return null;
    const raw = decodeURIComponent(match.slice(DEVICE_ID_COOKIE_NAME.length + 1)).trim();
    return raw || null;
  } catch {
    return null;
  }
}

function writeCookieDeviceId(id: string): void {
  if (typeof document === "undefined") return;
  try {
    const secure =
      typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${DEVICE_ID_COOKIE_NAME}=${encodeURIComponent(id)}; path=/; max-age=31536000; SameSite=Lax${secure}`;
  } catch {}
}

/**
 * Returns a persistent installation-level device ID (preserved across logouts)
 * and mirrors it into a first-party cookie so NextAuth server callbacks receive it.
 */
export function ensureClientDeviceId(prefix: "web" | "desktop" = "web"): string {
  if (typeof window === "undefined") return "";

  let existing: string | null = null;
  try {
    existing = window.localStorage.getItem(STORAGE_KEY);
  } catch {}
  if (!existing) {
    existing = readCookieDeviceId();
  }

  const isElectron =
    typeof navigator !== "undefined" && /lifeos-desktop/i.test(navigator.userAgent || "");
  const effectivePrefix = isElectron ? "desktop" : prefix;

  const deviceId =
    existing && existing.trim() ? existing.trim() : `${effectivePrefix}_${generateUuid()}`;

  try {
    window.localStorage.setItem(STORAGE_KEY, deviceId);
  } catch {}
  writeCookieDeviceId(deviceId);
  return deviceId;
}
