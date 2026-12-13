import AsyncStorage from "@react-native-async-storage/async-storage";

const MOBILE_DEVICE_ID_KEY = "lifeos_mobile_device_id_v1";

function fallbackUuid(): string {
  return `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Persistent mobile installation ID so re-login on the same phone replaces the
 * previous session on this device instead of stacking duplicates toward the 5-device cap.
 */
export async function getOrCreateMobileDeviceId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(MOBILE_DEVICE_ID_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `mob_${crypto.randomUUID()}`
        : fallbackUuid();
    await AsyncStorage.setItem(MOBILE_DEVICE_ID_KEY, id);
    return id;
  } catch {
    return fallbackUuid();
  }
}
