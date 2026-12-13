/// <reference types="jest" />
import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { darkTheme, palette } from '@life-os/design-system';
import {
  PROVENANCE_WEIGHTS,
  getActiveDate,
  mapProjectionToWidgetDTO,
  type IInteractionSurfaceProjection,
} from '@life-os/execution-kernel/contracts';
import { ApiError, apiClient, createApiClient, redactSensitiveData } from '../utils/apiClient';
import {
  QUERY_CACHE_STORAGE_KEY,
  clearQueryCacheOnSignOut,
  queryClient,
  shouldPersistQuery,
} from '../utils/queryClient';
import { extractCompleteSseFrames } from '../services/InteractionEventTransport';
import { DashboardTaskCard } from '../components/dashboard/TaskCard';
import { ToastProvider, useToast } from '../components/ui/Toast';
import * as apiModule from '../utils/api';

jest.mock('../utils/notifications', () => ({
  scheduleAllTaskReminders: jest.fn(async () => {}),
  registerForPushNotificationsAsync: jest.fn(async () => null),
  scheduleDailyReminder: jest.fn(async () => {}),
}));

describe('Phase 2 Shared Architecture & Gate C Verification', () => {
  test('MOB-UI-001: Integrates @life-os/design-system Warm Intelligence tokens cleanly', () => {
    expect(darkTheme.colors.background.base).toBe('#111113');
    expect(darkTheme.colors.background.card).toBe('#17171A');
    expect(darkTheme.colors.brand.primary).toBe('#D98B2B');
    expect(darkTheme.colors.brand.lighter).toBe('#F5E6C8');
    expect(darkTheme.colors.status.success).toBe('#6B8E7B');
    expect(palette.primary[500]).toBe('#D98B2B');
  });

  test('MOB-XPL-001: Consumes Hermes-safe @life-os/execution-kernel/contracts without Node or server imports', () => {
    expect(PROVENANCE_WEIGHTS.DIRECT_USER).toBe(1);
    const activeDate = getActiveDate('UTC', Date.UTC(2026, 11, 11, 10, 0, 0), 4);
    expect(activeDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const projection: IInteractionSurfaceProjection = {
      schemaVersion: 2,
      projectionVersion: 3,
      generatedAtMs: 1797000000000,
      userId: 'user_test_1',
      interactionMode: 'GLANCE',
      activeExecution: null,
      upcomingCommitment: null,
      pendingIntervention: null,
      conversationContext: {
        activeConversationId: 'conv_test_1',
      },
    };
    const widgetDto = mapProjectionToWidgetDTO(projection);
    expect(widgetDto.displayState).toBe('CLEAR');
    expect(widgetDto.primaryTitle).toBe("You're clear.");
  });

  test('MOB-API-015 (apiClient): Enforces auth/timezone headers, multipart boundary, non-retry on 4xx, single-flight 401', async () => {
    let unauthorizedCalls = 0;
    let flakyGetAttempts = 0;
    let flakyPostAttempts = 0;
    const seenHeaders: Array<{ url: string; tz: string | null; auth: string | null; contentType: string | null }> = [];

    const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenHeaders.push({
        url,
        tz: headers.get('x-timezone'),
        auth: headers.get('Authorization'),
        contentType: headers.get('Content-Type'),
      });

      if (url.endsWith('/unauth')) {
        return new Response(JSON.stringify({ error: 'Token revoked' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/bad-request')) {
        return new Response(JSON.stringify({ error: 'Invalid input' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/flaky-get')) {
        flakyGetAttempts++;
        if (flakyGetAttempts < 2) {
          return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/flaky-post')) {
        flakyPostAttempts++;
        return new Response(JSON.stringify({ error: 'Server error' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ uploaded: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createApiClient({
      getBaseUrl: () => 'https://example.test/api',
      getToken: async () => 'jwt_secret_123',
      getTimezone: () => 'America/New_York',
      fetchFn: mockFetch as unknown as typeof fetch,
      onUnauthorized: async () => {
        unauthorizedCalls++;
      },
      isDev: () => false,
    });

    await expect(
      Promise.allSettled([client.get('/unauth'), client.get('/unauth'), client.get('/unauth')])
    ).resolves.toHaveLength(3);
    expect(unauthorizedCalls).toBe(1);

    await expect(client.get('/bad-request')).rejects.toBeInstanceOf(ApiError);
    expect(seenHeaders.filter((h) => h.url.endsWith('/bad-request'))).toHaveLength(1);

    const res = await client.get<{ ok: boolean }>('/flaky-get');
    expect(res.ok).toBe(true);
    expect(flakyGetAttempts).toBe(2);

    await expect(client.post('/flaky-post', { a: 1 })).rejects.toMatchObject({ status: 503 });
    expect(flakyPostAttempts).toBe(1);

    const fd = new FormData();
    fd.append('audio', 'dummy');
    await client.post('/upload', fd);
    const uploadHeader = seenHeaders.find((h) => h.url.endsWith('/upload'));
    expect(uploadHeader?.auth).toBe('Bearer jwt_secret_123');
    expect(uploadHeader?.tz).toBe('America/New_York');
    expect(uploadHeader?.contentType).toBeNull();

    const redacted = redactSensitiveData({ authorization: 'Bearer abc', safe: 42 }) as Record<string, unknown>;
    expect(redacted.authorization).toBe('[REDACTED]');
    expect(redacted.safe).toBe(42);
  });

  test('MOB-STATE-001: TanStack Query persistence excludes private keys and clears cleanly on logout', async () => {
    expect(shouldPersistQuery({ state: { status: 'success' }, queryKey: ['timeline', '2026-12-11'] })).toBe(true);
    expect(shouldPersistQuery({ state: { status: 'success' }, queryKey: ['timeline'], meta: { persist: false } })).toBe(false);
    expect(shouldPersistQuery({ state: { status: 'success' }, queryKey: ['aven', 'thread', '123'] })).toBe(false);
    expect(shouldPersistQuery({ state: { status: 'success' }, queryKey: ['credentials', 'connections'] })).toBe(false);
    expect(shouldPersistQuery({ state: { status: 'success' }, queryKey: ['location', 'saved'] })).toBe(false);

    queryClient.setQueryData(['timeline', '2026-12-11'], { blocks: [] });
    await AsyncStorage.setItem(QUERY_CACHE_STORAGE_KEY, '{"cached":true}');
    await clearQueryCacheOnSignOut();
    expect(queryClient.getQueryData(['timeline', '2026-12-11'])).toBeUndefined();
    expect(await AsyncStorage.getItem(QUERY_CACHE_STORAGE_KEY)).toBeNull();
  });

  test('MOB-API-015 (SSE): Buffers split chunks across \\n\\n and concatenates multi-line data frames', () => {
    const chunk1 = 'id: 11\nevent: message\ndata: {"type":"INVALIDATE",';
    const chunk2 = '\ndata: "tags":["timeline","tasks"]}\n\n: keepalive\n\nevent: system.resync_required\n';
    const first = extractCompleteSseFrames(chunk1);
    expect(first.frames).toHaveLength(0);

    const second = extractCompleteSseFrames(first.remainder + chunk2);
    expect(second.frames).toHaveLength(1);
    expect(second.frames[0].eventId).toBe(11);
    expect(JSON.parse(second.frames[0].rawData!.replace(/\n/g, ''))).toEqual({
      type: 'INVALIDATE',
      tags: ['timeline', 'tasks'],
    });
    expect(second.remainder).toContain('system.resync_required');
  });

  test('TaskCard & Toast UI regression checks via RNTL', async () => {
    const spy = jest.spyOn(apiClient, 'get').mockResolvedValueOnce({
      today: [
        { _id: '1', title: 'T1', status: 'pending' },
        { _id: '2', title: 'T2', status: 'pending' },
        { _id: '3', title: 'T3', status: 'pending' },
        { _id: '4', title: 'T4', status: 'pending' },
        { _id: '5', title: 'T5', status: 'completed' },
        { _id: '6', title: 'T6', status: 'completed' },
      ],
      overdue: [],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const taskScreen = await render(
      <QueryClientProvider client={qc}>
        <DashboardTaskCard />
      </QueryClientProvider>
    );
    await waitFor(() => {
      expect(taskScreen.getByText('2/6 completed')).toBeTruthy();
      expect(taskScreen.getByText('33%')).toBeTruthy();
      expect(taskScreen.getByText('Focus Tasks')).toBeTruthy();
    });
    spy.mockRestore();

    function Trigger() {
      const toast = useToast();
      return (
        <TouchableOpacity onPress={() => toast.error('Sync Failed', 'Try again')}>
          <Text>Trigger Toast</Text>
        </TouchableOpacity>
      );
    }
    const toastScreen = await render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );
    await fireEvent.press(toastScreen.getByText('Trigger Toast'));
    expect(toastScreen.getByText('Sync Failed')).toBeTruthy();
    await fireEvent.press(toastScreen.getByLabelText('Dismiss notification'));
    await waitFor(() => {
      expect(toastScreen.queryByText('Sync Failed')).toBeNull();
    });
  });
});
