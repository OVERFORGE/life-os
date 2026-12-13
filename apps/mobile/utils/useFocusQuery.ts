import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { usePathname } from 'expo-router';
import { useQuery, type QueryKey, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';

/**
 * Safe focus hook built on Expo Router's usePathname() + AppState, replacing the
 * broken useSafeFocusEffect helper without coupling to @react-navigation/native context.
 */
export function useFocusCallback(callback: () => void | Promise<void> | (() => void)): void {
  const pathname = usePathname();
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    let cleanup: void | (() => void);
    const run = () => {
      const result = callbackRef.current();
      if (typeof result === 'function') {
        cleanup = result;
      }
    };

    run();

    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        run();
      }
    });

    return () => {
      sub.remove();
      if (typeof cleanup === 'function') {
        cleanup();
      }
    };
  }, [pathname]);
}

/**
 * TanStack Query wrapper that revalidates stale queries when returning to the screen
 * or resuming the app to foreground.
 */
export function useFocusQuery<
  TQueryFnData = unknown,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>): UseQueryResult<TData, TError> {
  const result = useQuery(options);
  const { isStale, refetch } = result;
  const pathname = usePathname();
  const didMountRef = useRef(false);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (isStale) {
      void refetch();
    }
  }, [pathname, isStale, refetch]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active' && isStale) {
        void refetch();
      }
    });
    return () => sub.remove();
  }, [isStale, refetch]);

  return result;
}
