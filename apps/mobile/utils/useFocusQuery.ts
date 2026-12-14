import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import {
  useQuery,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query';

function useSafeIsFocused(): boolean {
  try {
    return useIsFocused();
  } catch {
    return true;
  }
}

/**
 * Safe focus hook built on React Navigation's useIsFocused() + AppState.
 * Fires only on focus acquisition or foreground resume (never on blur).
 */
export function useFocusCallback(callback: () => void | Promise<void> | (() => void)): void {
  const isFocused = useSafeIsFocused();
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const cleanupRef = useRef<void | (() => void)>(undefined);

  useEffect(() => {
    if (!isFocused) return;
    const result = callbackRef.current();
    if (typeof result === 'function') {
      cleanupRef.current = result;
    }

    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        const res = callbackRef.current();
        if (typeof res === 'function') cleanupRef.current = res;
      }
    });

    return () => {
      sub.remove();
      if (typeof cleanupRef.current === 'function') {
        cleanupRef.current();
        cleanupRef.current = undefined;
      }
    };
  }, [isFocused]);
}

/**
 * TanStack Query wrapper that revalidates stale queries ONLY when:
 * 1) the screen gains focus (false -> true transition), or
 * 2) the app returns to foreground,
 * AND respects options.enabled !== false without polling while idle.
 */
export function useFocusQuery<
  TQueryFnData = unknown,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>): UseQueryResult<TData, TError> {
  const result = useQuery(options);
  const isFocused = useSafeIsFocused();
  const enabled = options.enabled !== false;

  const isStaleRef = useRef(result.isStale);
  isStaleRef.current = result.isStale;
  const refetchRef = useRef(result.refetch);
  refetchRef.current = result.refetch;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const prevFocusedRef = useRef(isFocused);

  useEffect(() => {
    const wasFocused = prevFocusedRef.current;
    prevFocusedRef.current = isFocused;
    if (!wasFocused && isFocused && enabledRef.current && isStaleRef.current) {
      void refetchRef.current();
    }
  }, [isFocused]);

  useEffect(() => {
    let prevAppState = AppState.currentState;
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      const becameActive = prevAppState !== 'active' && state === 'active';
      prevAppState = state;
      if (becameActive && isFocused && enabledRef.current && isStaleRef.current) {
        void refetchRef.current();
      }
    });
    return () => sub.remove();
  }, [isFocused]);

  return result;
}
