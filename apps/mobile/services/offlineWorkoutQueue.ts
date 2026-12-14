import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient, ApiError } from '../utils/apiClient';
import { queryClient } from '../utils/queryClient';

import { getSecureUserId } from '../utils/secureSession';

export const OFFLINE_WORKOUT_QUEUE_KEY = '@lifeos_offline_workout_queue';
export const CACHED_GYM_ROUTINES_KEY = '@lifeos_cached_gym_routines';

export interface QueuedWorkoutPayload {
  userId?: string;
  clientSessionId: string;
  routineId: string;
  splitDayName: string;
  durationSeconds: number;
  exercises: any[];
  recordedAtIso: string;
}

export async function getOfflineWorkoutQueue(): Promise<QueuedWorkoutPayload[]> {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_WORKOUT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function enqueueOfflineWorkout(payload: QueuedWorkoutPayload): Promise<number> {
  const existing = await getOfflineWorkoutQueue();
  if (existing.some((item) => item.clientSessionId === payload.clientSessionId)) {
    return existing.length;
  }
  const currentUserId = payload.userId || (await getSecureUserId()) || undefined;
  const next = [...existing, { ...payload, ...(currentUserId ? { userId: currentUserId } : {}) }];
  await AsyncStorage.setItem(OFFLINE_WORKOUT_QUEUE_KEY, JSON.stringify(next));
  return next.length;
}

export async function flushOfflineWorkoutQueue(): Promise<{
  synced: number;
  remaining: number;
}> {
  const queue = await getOfflineWorkoutQueue();
  if (queue.length === 0) return { synced: 0, remaining: 0 };

  const activeUserId = await getSecureUserId();
  const remaining: QueuedWorkoutPayload[] = [];
  let synced = 0;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.userId && activeUserId && item.userId !== activeUserId) {
      // Cross-account isolation: drop stale workout belonging to a different user
      continue;
    }
    try {
      await apiClient.post('/gym/session', {
        clientSessionId: item.clientSessionId,
        routineId: item.routineId,
        splitDayName: item.splitDayName,
        durationSeconds: item.durationSeconds,
        exercises: item.exercises,
        date: item.recordedAtIso,
      });
      synced++;
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        // Non-retriable validation/client failure; skip dropping or keep? Discard poison 4xx item except 401
        if (err.status === 401) {
          remaining.push(item, ...queue.slice(i + 1));
          break;
        }
        continue;
      }
      remaining.push(item, ...queue.slice(i + 1));
      break;
    }
  }

  if (remaining.length === 0) {
    await AsyncStorage.removeItem(OFFLINE_WORKOUT_QUEUE_KEY);
  } else {
    await AsyncStorage.setItem(OFFLINE_WORKOUT_QUEUE_KEY, JSON.stringify(remaining));
  }

  if (synced > 0) {
    void queryClient.invalidateQueries({ queryKey: ['gym'] });
    void queryClient.invalidateQueries({ queryKey: ['health'] });
  }

  return { synced, remaining: remaining.length };
}

export async function saveCachedGymRoutines(routines: any[]): Promise<void> {
  try {
    await AsyncStorage.setItem(CACHED_GYM_ROUTINES_KEY, JSON.stringify(routines));
  } catch {
    // non-fatal cache write
  }
}

export async function loadCachedGymRoutines(): Promise<any[]> {
  try {
    const raw = await AsyncStorage.getItem(CACHED_GYM_ROUTINES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
