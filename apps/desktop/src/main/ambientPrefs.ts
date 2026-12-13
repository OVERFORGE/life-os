import fs from "fs";
import path from "path";

export interface AmbientPreferences {
  wakeWordEnabled: boolean;
  hudEnabled: boolean;
}

export const DEFAULT_AMBIENT_PREFERENCES: AmbientPreferences = {
  wakeWordEnabled: true,
  hudEnabled: true,
};

export function resolveAmbientPrefsPath(userDataDir: string): string {
  return path.join(userDataDir, "ambient-prefs.json");
}

export function loadAmbientPrefs(filePath: string): AmbientPreferences {
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_AMBIENT_PREFERENCES };
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      wakeWordEnabled:
        typeof parsed?.wakeWordEnabled === "boolean"
          ? parsed.wakeWordEnabled
          : DEFAULT_AMBIENT_PREFERENCES.wakeWordEnabled,
      hudEnabled:
        typeof parsed?.hudEnabled === "boolean"
          ? parsed.hudEnabled
          : DEFAULT_AMBIENT_PREFERENCES.hudEnabled,
    };
  } catch {
    return { ...DEFAULT_AMBIENT_PREFERENCES };
  }
}

export function saveAmbientPrefs(
  filePath: string,
  prefs: AmbientPreferences
): AmbientPreferences {
  const normalized: AmbientPreferences = {
    wakeWordEnabled: Boolean(prefs.wakeWordEnabled),
    hudEnabled: Boolean(prefs.hudEnabled),
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(normalized, null, 2), "utf-8");
  return normalized;
}

export function updateAmbientPrefs(
  filePath: string,
  current: AmbientPreferences,
  patch: Partial<AmbientPreferences>
): AmbientPreferences {
  const next: AmbientPreferences = {
    wakeWordEnabled:
      patch.wakeWordEnabled !== undefined
        ? Boolean(patch.wakeWordEnabled)
        : current.wakeWordEnabled,
    hudEnabled:
      patch.hudEnabled !== undefined
        ? Boolean(patch.hudEnabled)
        : current.hudEnabled,
  };
  try {
    return saveAmbientPrefs(filePath, next);
  } catch {
    return next;
  }
}

export function shouldStartWakeSupervisor(
  isAuthenticated: boolean,
  prefs: AmbientPreferences
): boolean {
  return Boolean(isAuthenticated) && Boolean(prefs.wakeWordEnabled);
}
