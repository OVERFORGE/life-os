import * as Location from 'expo-location';
import { fetchWithAuth } from './api';

type SavedLocation = {
  name: string;
  lat: number;
  lng: number;
  radius: number;
  voiceAssistantEnabled: boolean;
};

let cachedLocations: SavedLocation[] = [];
let lastFetchTime = 0;

// Haversine formula to calculate distance in meters
function getDistanceInMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371e3; // Earth radius in meters
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) *
    Math.sin(dl / 2) * Math.sin(dl / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export async function isVoiceAssistantEnabledAtCurrentLocation(): Promise<boolean> {
  try {
    // Refresh locations cache every 10 seconds to quickly pick up new additions
    if (Date.now() - lastFetchTime > 10000 || cachedLocations.length === 0) {
      const res = await fetchWithAuth('/user');
      if (res.ok) {
        const data = await res.json();
        cachedLocations = data.preferences?.savedLocations || [];
        lastFetchTime = Date.now();
        if (__DEV__) {
          console.log('[Loc] Fetched', cachedLocations.length, 'locations.');
        }
      }
    }

    if (cachedLocations.length === 0) {
      return false;
    }

    // Do not trigger an unsolicited modal permission prompt during background audio checks
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') {
      if (__DEV__) {
        console.log('[Loc] Foreground location permission not granted.');
      }
      return false;
    }

    const fiveMinutesMs = 5 * 60 * 1000;
    let location = await Location.getLastKnownPositionAsync({
      maxAge: fiveMinutesMs,
      requiredAccuracy: 150,
    });
    if (!location || (typeof location.timestamp === 'number' && Date.now() - location.timestamp > fiveMinutesMs)) {
      location = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
    }

    if (!location) {
      return false;
    }

    if (__DEV__) {
      console.log(`[Loc] Acquired GPS: lat=${location.coords.latitude}, lng=${location.coords.longitude}`);
    }

    // Check if within any enabled zone (minimum 150m indoor GPS buffer)
    for (const loc of cachedLocations) {
      if (!loc.voiceAssistantEnabled) continue;

      const distance = getDistanceInMeters(
        location.coords.latitude,
        location.coords.longitude,
        loc.lat,
        loc.lng
      );

      const effectiveRadius = Math.max(loc.radius || 100, 150);
      if (__DEV__) {
        console.log(`[Loc] Distance to '${loc.name}': ${Math.round(distance)}m (<= ${effectiveRadius}m)`);
      }

      if (distance <= effectiveRadius) {
        return true;
      }
    }

    return false;
  } catch (error) {
    if (__DEV__) {
      console.error('[Loc] Location check failed completely:', error);
    }
    return false;
  }
}

export function clearCachedLocations(): void {
  cachedLocations = [];
  lastFetchTime = 0;
}
