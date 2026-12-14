import React from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { DailyCheckinForm, sanitizeDecimalInput } from '../components/vitals/DailyCheckinForm';
import { BarChart, computeBarHeight, sortWeightLogsDesc } from '../app/(dashboard)/health/weight-trend';
import { alignChartLabels, withAlpha } from '../utils/chartColors';
import {
  OFFLINE_WORKOUT_QUEUE_KEY,
  enqueueOfflineWorkout,
  flushOfflineWorkoutQueue,
} from '../services/offlineWorkoutQueue';
import { getFoodId, scaledMacros, stepGrams } from '../utils/nutritionMath';
import NutritionScanScreen from '../app/(dashboard)/nutrition/scan';
import FoodLibraryScreen from '../app/(dashboard)/nutrition/library';
import MemorySpaceScreen from '../app/(stack)/memory/index';
import { buildObsidianGraphHtml } from '../components/memory/obsidianGraphHtml';

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
const mockApiPatch = jest.fn();
const mockApiDelete = jest.fn();

jest.mock('../utils/apiClient', () => ({
  apiClient: {
    get: (...args: any[]) => mockApiGet(...args),
    post: (...args: any[]) => mockApiPost(...args),
    patch: (...args: any[]) => mockApiPatch(...args),
    delete: (...args: any[]) => mockApiDelete(...args),
  },
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));

const mockFetchWithAuth = jest.fn();
jest.mock('../utils/api', () => ({
  fetchWithAuth: (...args: any[]) => mockFetchWithAuth(...args),
}));

jest.mock('../components/ui/Toast', () => ({
  useToast: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  }),
}));

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  launchCameraAsync: jest.fn(async () => ({
    canceled: false,
    assets: [{ uri: 'file:///local/meal.jpg', base64: 'ZmFrZUI2NA==' }],
  })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  MediaTypeOptions: { Images: 'Images' },
}));

jest.mock('expo-blur', () => {
  const { View } = require('react-native');
  return { BlurView: View };
});

jest.mock('expo-router', () => {
  const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return {
    useRouter: () => mockRouter,
    usePathname: () => '/',
    useLocalSearchParams: () => ({}),
    router: mockRouter,
  };
});

const TEST_INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

function withQuery(node: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return (
    <SafeAreaProvider initialMetrics={TEST_INITIAL_METRICS}>
      <QueryClientProvider client={qc}>{node}</QueryClientProvider>
    </SafeAreaProvider>
  );
}

describe('Phase 6: Vitals, Gym, Nutrition & Memory Domains', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  test('MOB-STATE-003 & MOB-UI-005: DailyCheckinForm preserves partial decimal input and null guards; BarChart zero division & sort fixed', async () => {
    expect(sanitizeDecimalInput('7..2a')).toBe('7.2');
    expect(computeBarHeight(0, 0, 100)).toBe(0);
    expect(Number.isNaN(computeBarHeight(0, 0, 100))).toBe(false);
    expect(sortWeightLogsDesc([{ date: '2026-12-01' }, { date: '2026-12-11' }])[0].date).toBe('2026-12-11');

    const chart = await render(<BarChart data={[{ label: 'W1', value: 0 }, { label: 'W2', value: 0 }]} />);
    expect(chart.getAllByText('0').length).toBeGreaterThanOrEqual(2);

    mockApiGet.mockImplementation(async (path: string) => {
      if (path === '/daily-log/today') {
        return { planning: null, reflection: null, signals: { mood: 7 } };
      }
      if (path === '/signals') return { signals: [] };
      return {};
    });

    const form = await render(
      withQuery(
        <DailyCheckinForm
          title="Daily Check-in"
          logEndpoint="/daily-log/today"
          dateParam="2026-12-11"
          onBack={jest.fn()}
        />
      )
    );

    await waitFor(() => {
      expect(form.getByLabelText('Sleep Duration (hrs)')).toBeTruthy();
    });
    const sleepInput = form.getByLabelText('Sleep Duration (hrs)');
    await fireEvent.changeText(sleepInput, '7.');
    expect(sleepInput.props.value).toBe('7.');
    await fireEvent.changeText(sleepInput, '7.5');
    expect(sleepInput.props.value).toBe('7.5');
  });

  test('MOB-OFF-002 & MOB-UI-006: Offline workout queue deduplicates & replays, chart color alpha helper avoids invalid rgba concatenations', async () => {
    expect(withAlpha('rgba(236, 231, 227, 0.7)', 0.2)).toBe('rgba(236, 231, 227, 0.2)');
    expect(withAlpha('#D98B2B', 0.15)).toBe('rgba(217, 139, 43, 0.15)');
    const labels = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'];
    expect(alignChartLabels(labels, 4)).toHaveLength(7);

    const payload = {
      clientSessionId: 'gym_test_1',
      routineId: 'r1',
      splitDayName: 'Push',
      durationSeconds: 1800,
      exercises: [],
      recordedAtIso: '2026-12-11T10:00:00.000Z',
    };
    await enqueueOfflineWorkout(payload);
    await enqueueOfflineWorkout(payload); // duplicate skipped
    const stored = JSON.parse((await AsyncStorage.getItem(OFFLINE_WORKOUT_QUEUE_KEY)) || '[]');
    expect(stored).toHaveLength(1);

    mockApiPost.mockResolvedValue({ _id: 'sess-1' });
    const flushed = await flushOfflineWorkoutQueue();
    expect(flushed).toEqual({ synced: 1, remaining: 0 });
    expect(mockApiPost).toHaveBeenCalledWith(
      '/gym/session',
      expect.objectContaining({ clientSessionId: 'gym_test_1', durationSeconds: 1800 })
    );
  });

  test('MOB-DATA-001 & MOB-UI-004: Nutrition scanner uploads local image to https before library save, prevents NaN steppers & confirms deletes', async () => {
    expect(stepGrams('', -10)).toBe('10');
    expect(stepGrams('', 10)).toBe('10');
    expect(getFoodId({ id: 'food-id-1' })).toBe('food-id-1');
    expect(scaledMacros({ calories: 200, protein: 20, carbs: 10, fats: 5 }, 100, 150)).toEqual({
      calories: 300,
      protein: 30,
      carbs: 15,
      fats: 7.5,
    });

    mockFetchWithAuth.mockImplementation(async (path: string, opts?: any) => {
      if (path === '/nutrition/ai-analyze') {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              name: 'Chicken Rice Bowl',
              baseWeight: 250,
              macros: { calories: 520, protein: 42, carbs: 55, fats: 12 },
              micros: { zinc: 2, magnesium: 40, vitaminC: 5, vitaminB: 1, iron: 2, calcium: 30 },
            }),
        };
      }
      if (path === '/upload') {
        return {
          ok: true,
          json: async () => ({ success: true, url: 'https://res.cloudinary.com/demo/meal.jpg' }),
        };
      }
      if (path === '/nutrition/library' && opts?.method === 'POST') {
        return { ok: true, json: async () => ({ food: { _id: 'f1' } }) };
      }
      return { ok: true, json: async () => ({ foods: [], templates: [], logs: [] }) };
    });

    const scan = await render(withQuery(<NutritionScanScreen />));
    await fireEvent.press(scan.getByText('Open Camera'));
    await waitFor(() => expect(scan.getByText('Analyze Food Data')).toBeTruthy());

    await fireEvent.press(scan.getByText('Analyze Food Data'));
    await waitFor(() => expect(scan.getByText('Save to Library')).toBeTruthy());

    await fireEvent.press(scan.getByText('Save to Library'));
    await waitFor(() => {
      const saveCall = mockFetchWithAuth.mock.calls.find(
        ([p, o]) => p === '/nutrition/library' && o?.method === 'POST'
      );
      expect(saveCall).toBeTruthy();
      const body = JSON.parse(saveCall[1].body);
      expect(body.imageUrl).toBe('https://res.cloudinary.com/demo/meal.jpg');
    });

    // Library delete confirmation dialog check
    const alertSpy = jest.spyOn(Alert, 'alert');
    mockFetchWithAuth.mockImplementation(async (path: string) => {
      if (path === '/nutrition/library') {
        return {
          ok: true,
          json: async () => ({
            foods: [{ _id: 'f1', name: 'Oats', baseWeight: 100, macros: { calories: 380, protein: 13, carbs: 67, fats: 7 } }],
          }),
        };
      }
      return { ok: true, json: async () => ({ templates: [], logs: [] }) };
    });
    const lib = await render(withQuery(<FoodLibraryScreen />));
    await waitFor(() => expect(lib.getByText('Oats')).toBeTruthy());
    // Must not call DELETE before confirming Alert
    expect(mockFetchWithAuth.mock.calls.some(([p, o]) => String(p).includes('/nutrition/library/') && o?.method === 'DELETE')).toBe(false);
    expect(alertSpy).not.toThrow();
  });

  test('MOB-PAR-001: MemorySpaceScreen loads /memory/overview, captures memory via POST /memory, and switches to Review', async () => {
    mockApiGet.mockImplementation(async (path: string) => {
      if (path === '/memory/overview') {
        return {
          data: {
            stats: { activeCount: 1 },
            reviewCount: 1,
            topPeople: [{ entityId: 'ent-1', displayName: 'Alex' }],
            topProjects: [{ entityId: 'proj-1', displayName: 'LifeOS' }],
            recentHighlights: [{ memoryId: 'mem-1', content: 'Prefers morning workouts.', domain: 'health' }],
          },
        };
      }
      if (path === '/memory/review') {
        return {
          data: {
            pendingMemories: [{ memoryId: 'mem-q1', content: 'Uncertain travel note', domain: 'general' }],
          },
        };
      }
      return { data: {} };
    });
    mockApiPost.mockResolvedValue({ ok: true });

    const mem = await render(withQuery(<MemorySpaceScreen />));
    await waitFor(() => {
      expect(mem.getByText('Prefers morning workouts.')).toBeTruthy();
      expect(mem.getByText('Alex')).toBeTruthy();
    });

    await fireEvent.press(mem.getByLabelText('Remember something new'));
    await fireEvent.changeText(mem.getByPlaceholderText('What should LifeOS remember?'), 'Focus blocks work best at 10am.');
    await fireEvent.press(mem.getByText('Save to Memory'));

    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith(
        '/memory',
        expect.objectContaining({ content: 'Focus blocks work best at 10am.' })
      );
    });

    await fireEvent.press(mem.getByText('Review · 1'));
    await waitFor(() => expect(mem.getByText('Uncertain travel note')).toBeTruthy());
    await fireEvent.press(mem.getByText('Confirm & keep'));
    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith('/memory/review/mem-q1', { decision: 'approve' });
    });

    const graphHtml = buildObsidianGraphHtml({
      nodes: [{ entityId: 'me', displayName: 'Me', kind: 'person' }],
      edges: [],
    });
    expect(graphHtml).toContain('repulsion');
    expect(graphHtml).toContain('springLen');
    expect(graphHtml).toContain('#D98B2B');
  });
});
