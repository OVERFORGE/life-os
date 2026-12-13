export interface RawSessionDeviceInfo {
  deviceType?: string;
  platform?: string;
  browser?: string;
  os?: string;
  deviceName?: string;
  ipAddress?: string;
  lastActive?: string | Date;
}

/**
 * Strips long Android/iOS build/release tags and internal User-Agent noise
 * while preserving concise human-friendly device names.
 */
export function sanitizeDeviceModel(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  let s = raw.trim();
  if (!s) return "";

  // Drop common Android / Chromium UA fragments & build/release metadata
  s = s
    .replace(/\bBuild\/[^\s;)]+/gi, "")
    .replace(/\((?:REL|OPM|QP1A|RP1A|SP1A|TP1A|UP1A|AP\d+[A-Z]?)[^)]*\)/gi, "")
    .replace(/\b(?:RELEASE|SDK_INT|wv)\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/^[·•\-/\s]+|[·•\-/\s]+$/g, "")
    .trim();

  if (s.length > 36) {
    s = s.slice(0, 36).trim();
  }
  return s;
}

export function formatCleanNetwork(rawIp?: string | null): string {
  const ip = (rawIp || "").trim();
  if (
    !ip ||
    ip === "::1" ||
    ip === "::1::1" ||
    ip === "127.0.0.1" ||
    ip === "::ffff:127.0.0.1" ||
    ip.toLowerCase() === "localhost"
  ) {
    return "Local network";
  }
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

export function formatCleanOs(rawOs?: string | null, platform?: string): string {
  const os = (rawOs || "").trim();
  if (!os || os === "Unknown") {
    if (platform === "Desktop App") return "Desktop";
    if (platform === "Mobile App") return "Mobile";
    return "Web";
  }
  if (/^android/i.test(os)) return "Android";
  if (/^ios/i.test(os)) return "iOS";
  if (/^ipados/i.test(os)) return "iPadOS";
  if (/^windows/i.test(os)) return "Windows";
  if (/^mac/i.test(os)) return "macOS";
  if (/^linux/i.test(os)) return "Linux";
  return sanitizeDeviceModel(os) || os;
}

export function formatDeviceDisplay(s: RawSessionDeviceInfo): {
  title: string;
  subtitle: string;
  networkLabel: string;
} {
  const platform = s.platform || "Web Browser";
  const cleanOs = formatCleanOs(s.os, platform);
  const cleanModel = sanitizeDeviceModel(s.deviceName || s.browser);
  const networkLabel = formatCleanNetwork(s.ipAddress);

  if (platform === "Desktop App") {
    return {
      title: cleanModel && cleanModel !== "Chrome" && cleanModel !== "LifeOS App"
        ? cleanModel
        : "LifeOS Desktop",
      subtitle: `${cleanOs} App`,
      networkLabel,
    };
  }

  if (platform === "Mobile App") {
    const mobileTitle =
      cleanModel && !/^unknown$/i.test(cleanModel) && !/^lifeos mobile$/i.test(cleanModel)
        ? cleanModel
        : cleanOs === "iOS"
          ? "iPhone"
          : "Android Phone";
    return {
      title: mobileTitle,
      subtitle: `${cleanOs} App`,
      networkLabel,
    };
  }

  const browserName =
    cleanModel && cleanModel !== "Unknown" ? cleanModel : "Web Browser";
  return {
    title: cleanOs && cleanOs !== "Web" ? `${browserName} on ${cleanOs}` : browserName,
    subtitle: "Browser",
    networkLabel,
  };
}

export function formatRelativeActiveTime(lastActive?: string | Date | null): string {
  if (!lastActive) return "Recently";
  const ts = new Date(lastActive).getTime();
  if (!Number.isFinite(ts)) return "Recently";
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) return "Active now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
