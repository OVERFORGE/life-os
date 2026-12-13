// server/utils/deviceDetect.ts
// Parse User-Agent to determine clean device type, browser, OS, and platform.
import { formatCleanNetwork, formatCleanOs, sanitizeDeviceModel } from "@/lib/deviceDisplay";

export interface DeviceInfo {
  deviceType: "mobile" | "desktop" | "tablet" | "web";
  platform: "Web Browser" | "Desktop App" | "Mobile App";
  browser: string;
  os: string;
  deviceName?: string;
}

export function parseUserAgent(ua: string = ""): DeviceInfo {
  const u = ua.toLowerCase();

  // Platform detection — Electron desktop shell sets LifeOS-Desktop marker
  let platform: DeviceInfo["platform"] = "Web Browser";
  if (u.includes("lifeos-desktop") || u.includes("electron/")) {
    platform = "Desktop App";
  } else if (
    u.includes("lifeos-mobile") ||
    u.includes("expo") ||
    u.includes("react-native") ||
    u.includes("okhttp")
  ) {
    platform = "Mobile App";
  }

  // Device type
  let deviceType: DeviceInfo["deviceType"] = "web";
  if (platform === "Desktop App") {
    deviceType = "desktop";
  } else if (platform === "Mobile App") {
    deviceType = "mobile";
  } else if (/ipad|tablet|playbook|silk/.test(u)) {
    deviceType = "tablet";
  } else if (/mobile|iphone|ipod|android|blackberry|opera mini|iemobile/.test(u)) {
    deviceType = "mobile";
  } else {
    deviceType = "desktop";
  }

  // OS detection
  let os = "Unknown";
  if (u.includes("windows")) os = "Windows";
  else if (u.includes("iphone") || u.includes("ipod")) os = "iOS";
  else if (u.includes("ipad")) os = "iPadOS";
  else if (u.includes("android")) os = "Android";
  else if (u.includes("mac os") || u.includes("macos")) os = "macOS";
  else if (u.includes("linux")) os = "Linux";

  // Browser / client detection (must check Desktop/Mobile app BEFORE Chrome/Chromium!)
  let browser = "Unknown";
  if (platform === "Desktop App") {
    browser = "LifeOS Desktop";
  } else if (platform === "Mobile App") {
    browser = "LifeOS Mobile";
  } else if (u.includes("edg/") || u.includes("edge/")) {
    browser = "Edge";
  } else if (u.includes("opr/") || u.includes("opera")) {
    browser = "Opera";
  } else if (u.includes("chrome") && !u.includes("chromium")) {
    browser = "Chrome";
  } else if (u.includes("safari") && !u.includes("chrome")) {
    browser = "Safari";
  } else if (u.includes("firefox")) {
    browser = "Firefox";
  } else if (u.includes("chromium")) {
    browser = "Chromium";
  }

  const cleanOs = formatCleanOs(os, platform);
  const deviceName =
    platform === "Desktop App"
      ? `LifeOS Desktop`
      : platform === "Mobile App"
        ? cleanOs === "iOS"
          ? "iPhone"
          : "Android Phone"
        : `${browser !== "Unknown" ? browser : "Web Browser"} on ${cleanOs}`;

  return {
    deviceType,
    platform,
    browser,
    os: cleanOs,
    deviceName: sanitizeDeviceModel(deviceName) || deviceName,
  };
}

export function cleanClientIp(rawIp: string = ""): string {
  return formatCleanNetwork(rawIp);
}
