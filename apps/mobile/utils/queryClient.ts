import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { ApiError } from './apiClient';
import { registerSignOutCleanup } from './secureSession';

export const QUERY_CACHE_STORAGE_KEY = 'lifeos_query_cache_v1';

export const STALE_TIMES = {
  surfaceState: 15_000,
  timeline: 30_000,
  tasks: 30_000,
  goals: 60_000,
  insights: 60_000,
  health: 60_000,
  userProfile: 120_000,
  memory: 120_000,
  gymLibrary: 300_000,
} as const;

export const QUERY_KEYS = {
  surfaceState: () => ['surface', 'state'] as const,
  userProfile: () => ['user', 'profile'] as const,
  timeline: (dateKey?: string) => (dateKey ? (['timeline', dateKey] as const) : (['timeline'] as const)),
  tasks: (scope = 'list') => ['tasks', scope] as const,
  goals: () => ['goals'] as const,
  health: (dateKey?: string) => (dateKey ? (['health', dateKey] as const) : (['health'] as const)),
  gym: (scope = 'overview') => ['gym', scope] as const,
  nutrition: (scope = 'overview') => ['nutrition', scope] as const,
  memory: (scope = 'overview') => ['memory', scope] as const,
  insights: (scope = 'overview') => ['insights', scope] as const,
  activity: () => ['activity'] as const,
  // Explicitly marked non-persisted sensitive prefixes
  avenConversations: () => ['aven', 'conversations'] as const,
  avenThread: (id: string) => ['aven', 'thread', id] as const,
  connections: () => ['credentials', 'connections'] as const,
  devices: () => ['devices'] as const,
  locations: () => ['location', 'saved'] as const,
} as const;

const NON_PERSISTED_QUERY_PREFIXES = new Set([
  'aven',
  'chat',
  'conversation',
  'conversations',
  'credentials',
  'connections',
  'devices',
  'location',
  'locations',
  'secret',
  'secrets',
  'auth',
  'voice',
]);

export function shouldPersistQuery(query: {
  state: { status: string };
  meta?: Record<string, unknown>;
  queryKey: readonly unknown[];
}): boolean {
  if (query.state.status !== 'success') return false;
  if (query.meta?.persist === false) return false;
  const firstSegment = String(query.queryKey[0] ?? '').toLowerCase();
  if (NON_PERSISTED_QUERY_PREFIXES.has(firstSegment)) return false;
  return true;
}

export function createLifeOsQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIMES.timeline,
        gcTime: 24 * 60 * 60 * 1000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status > 0 && error.status < 500) {
            return false;
          }
          return failureCount < 1;
        },
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export const queryClient = createLifeOsQueryClient();

export const queryPersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: QUERY_CACHE_STORAGE_KEY,
  throttleTime: 1000,
});

const TAG_TO_QUERY_PREFIX: Record<string, readonly unknown[]> = {
  surface: ['surface'],
  timeline: ['timeline'],
  calendar: ['timeline'],
  tasks: ['tasks'],
  goals: ['goals'],
  insights: ['insights'],
  user: ['user'],
  health: ['health'],
  dailylog: ['health'],
  gym: ['gym'],
  nutrition: ['nutrition'],
  memory: ['memory'],
  activity: ['activity'],
};

export async function invalidateQueriesForTags(tags: string[]): Promise<void> {
  const uniquePrefixes = new Set<string>();
  const tasks: Promise<void>[] = [];

  for (const tag of tags) {
    const normalized = String(tag || '').toLowerCase().trim();
    const mapped = TAG_TO_QUERY_PREFIX[normalized];
    if (mapped) {
      const key = String(mapped[0]);
      if (!uniquePrefixes.has(key)) {
        uniquePrefixes.add(key);
        tasks.push(queryClient.invalidateQueries({ queryKey: mapped }));
      }
    }
  }

  await Promise.all(tasks);
}

export async function clearQueryCacheOnSignOut(): Promise<void> {
  queryClient.clear();
  try {
    await AsyncStorage.removeItem(QUERY_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage failures during forced sign-out
  }
}

registerSignOutCleanup(() => clearQueryCacheOnSignOut());
