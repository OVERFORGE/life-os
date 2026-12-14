import React from 'react';
import * as expoRouter from 'expo-router';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SystemInsightCard } from '../components/dashboard/StatCards';
import { InsightsGrid } from '../components/dashboard/Lists';
import {
  DEFAULT_PINNED_SHORTCUT_IDS,
  MAX_PINNED_SHORTCUTS,
  resolvePinnedShortcuts,
} from '../components/cockpit/shortcutCatalog';
import { ShortcutsSheet } from '../components/cockpit/ShortcutsSheet';
import { TasksFocusView } from '../components/day/TasksFocusView';
import { computeWeekDays, isBlockCompleted } from '../components/day/types';
import ActivityInboxScreen from '../app/(stack)/activity';
import CockpitScreen from '../app/(tabs)/cockpit';
import LoginScreen from '../app/login';
import { SplitLuminousDock } from '../components/navigation/SplitLuminousDock';
import { AvenOrb } from '../components/aven/AvenOrb';
import { buildAvenBlobHtml } from '../components/aven/avenBlobHtml';
import { GoalsStrip } from '../components/day/GoalsStrip';
import { CockpitGoalLoadCard } from '../components/cockpit/CockpitGoalLoadCard';
import { CockpitEnergyCard } from '../components/cockpit/CockpitEnergyCard';
import { ContinuousStreamCard } from '../components/cockpit/ContinuousStreamCard';
import NewTaskScreen from '../app/(dashboard)/tools/tasks/new';
import EditTaskScreen from '../app/(dashboard)/tools/tasks/[id]';
import CalendarScreen from '../app/(dashboard)/calendar';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  scheduleNotificationAsync: jest.fn(async () => 'id'),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  AndroidNotificationPriority: { HIGH: 'high' },
}));

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    createChannel: jest.fn(async () => 'ch'),
    displayNotification: jest.fn(async () => {}),
    cancelNotification: jest.fn(async () => {}),
    cancelDisplayedNotifications: jest.fn(async () => {}),
    createTriggerNotification: jest.fn(async () => {}),
    getTriggerNotificationIds: jest.fn(async () => []),
  },
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  AndroidVisibility: { PRIVATE: 0, PUBLIC: 1 },
  TriggerType: { TIMESTAMP: 0 },
  EventType: { ACTION_PRESS: 2, PRESS: 1 },
}));

jest.mock('../utils/notifications', () => ({
  scheduleAllTaskReminders: jest.fn(async () => {}),
  scheduleTaskReminders: jest.fn(async () => {}),
}));

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
const mockApiPut = jest.fn();
const mockApiPatch = jest.fn();

jest.mock('../utils/apiClient', () => ({
  apiClient: {
    get: (...args: any[]) => mockApiGet(...args),
    post: (...args: any[]) => mockApiPost(...args),
    put: (...args: any[]) => mockApiPut(...args),
    patch: (...args: any[]) => mockApiPatch(...args),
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
  getBaseUrl: () => 'https://life-os-gamma-ten.vercel.app/api',
}));

jest.mock('@react-native-community/datetimepicker', () => {
  const React = require('react');
  const { View } = require('react-native');
  return function MockDateTimePicker() {
    return React.createElement(View, { testID: 'mock-date-time-picker' });
  };
});

jest.mock('expo-router', () => {
  const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return {
    useRouter: () => mockRouter,
    usePathname: () => '/',
    useLocalSearchParams: () => ({ id: 'task-1' }),
    router: mockRouter,
    Stack: Object.assign(({ children }: any) => children, { Screen: () => null }),
    Tabs: Object.assign(({ children }: any) => children, { Screen: () => null }),
    Redirect: () => null,
    useFocusEffect: (cb: any) => {
      const React = require('react');
      React.useEffect(() => cb(), [cb]);
    },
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

describe('Phase 5: Cockpit V3, Unified Day, Tasks & Activity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('MOB-API-011: SystemInsightCard maps real /api/insights/system payload & empty state', async () => {
    const view = await render(
      withQuery(
        <SystemInsightCard
          insight={{
            phase: 'HighMomentum',
            confidence: 0.86,
            capacity: { effectiveCapacity: 0.78 },
            sleepRecovery: { recoveryScore: 0.82 },
            goalPressure: { overallPressure: 0.44 },
            insights: ['Deep work consistency rose 18% this week.'],
          }}
        />
      )
    );
    expect(view.getByText('High Momentum')).toBeTruthy();
    expect(view.getByText('86%')).toBeTruthy();
    expect(view.getByText('78%')).toBeTruthy();
    expect(view.getByText('82%')).toBeTruthy();
    expect(view.getByText('Deep work consistency rose 18% this week.')).toBeTruthy();

    const emptyView = await render(withQuery(<SystemInsightCard insight={null} />));
    expect(emptyView.getByText(/No daily telemetry recorded yet/i)).toBeTruthy();
  });

  test('MOB-UI-003: InsightsGrid rejects hardcoded false positives with 0..2 logs and computes real 3-day signals', async () => {
    const twoLogs = [
      { date: '2026-12-09', mental: { mood: 3, energy: 4 } },
      { date: '2026-12-10', mental: { mood: 3, energy: 4 } },
    ];
    const v2 = await render(<InsightsGrid logs={twoLogs} />);
    expect(v2.getByText(/2\/3 complete/i)).toBeTruthy();
    expect(v2.queryByText(/Sustained positive energy correlation with Gym days/i)).toBeNull();
    expect(v2.queryByText(/3 consecutive days/i)).toBeNull();

    const threeLowMood = [
      { date: '2026-12-08', mental: { mood: 4, energy: 6 } },
      { date: '2026-12-09', mental: { mood: 3, energy: 5 } },
      { date: '2026-12-10', mental: { mood: 4, energy: 5 } },
    ];
    const v3 = await render(<InsightsGrid logs={threeLowMood} />);
    expect(v3.getByText(/Mood has stayed below baseline across your last 3 logged days/i)).toBeTruthy();
  });

  test('MOB-PAR-002: Shortcut resolver filters invalid IDs and ShortcutsSheet persists selection up to 5 items', async () => {
    const resolved = resolvePinnedShortcuts(['invalid_id', 'gym', 'goals', 'tasks', 'sleep', 'nutrition', 'memory']);
    expect(resolved.invalidIds).toEqual(['invalid_id']);
    expect(resolved.resolved.length).toBe(MAX_PINNED_SHORTCUTS);

    const onSave = jest.fn();
    const sheet = await render(
      <ShortcutsSheet
        visible
        initialPinnedIds={[...DEFAULT_PINNED_SHORTCUT_IDS]}
        onClose={jest.fn()}
        onSave={onSave}
      />
    );
    await fireEvent.press(sheet.getByLabelText('Pin Goals & Habits'));
    await fireEvent.press(sheet.getByLabelText('Save Cockpit shortcuts'));
    expect(onSave).toHaveBeenCalledWith(['gym', 'nutrition', 'tasks', 'memory', 'goals']);
  });

  test('MOB-UI-002: Unified Day week cache stability, null variance guard, PAUSED timer & Log Time occurrence preservation', async () => {
    // 1. Null variance safety
    expect(isBlockCompleted({ blockId: 'b1', title: 'Focus', kind: 'WORK_SESSION', variance: null })).toBe(false);
    expect(
      isBlockCompleted({ blockId: 'b2', title: 'Done', kind: 'WORK_SESSION', variance: { status: 'ON_TRACK' } })
    ).toBe(true);

    // 2. Week start key invariance within the same Mon-Sun week
    const tue = computeWeekDays('2026-12-08');
    const fri = computeWeekDays('2026-12-11');
    expect(tue.weekStartKey).toBe(fri.weekStartKey);

    // 3. PAUSED session card renders & triggers resume_execution
    const onExec = jest.fn();
    const tasksView = await render(
      <TasksFocusView
        tasksData={{
          today: [{ _id: 't1', title: 'Write specs', status: 'pending' }],
          upcoming: [{ _id: 't2', title: 'Recurring standup', status: 'pending', recurring: { type: 'daily' } }],
        }}
        activeExecution={{
          taskId: 't1',
          occurrenceId: 'occ_1',
          title: 'Deep Focus Block',
          status: 'PAUSED',
          elapsedMinutes: 12,
          plannedDurationMinutes: 45,
        }}
        onToggleTask={jest.fn()}
        onExecutionAction={onExec}
      />
    );
    expect(tasksView.getByText('PAUSED SESSION')).toBeTruthy();
    await fireEvent.press(tasksView.getByLabelText('Resume focus session'));
    expect(onExec).toHaveBeenCalledWith('resume_execution');

    // Filter recurring chip
    await fireEvent.press(tasksView.getByText('Recurring'));
    expect(tasksView.getByText('Recurring standup')).toBeTruthy();

    // 4. CalendarScreen Log Time preserves occurrenceId after closing BlockActionsModal + null variance renders cleanly
    mockApiGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/calendar/timeline')) {
        return {
          ok: true,
          data: {
            dateOnly: path.split('date=')[1]?.split('&')[0] || '2026-12-11',
            timezone: 'UTC',
            blocks: [
              {
                blockId: 'occ_abc',
                occurrenceId: 'occ_abc',
                title: 'Morning Architecture',
                kind: 'WORK_SESSION',
                planned: { startMinute: 540, endMinute: 600, durationMinutes: 60 },
                variance: null,
              },
            ],
            summary: { totalPlannedMinutes: 60, totalActualMinutes: 0, completedOccurrencesCount: 0 },
          },
        };
      }
      if (path === '/goals/list') return [];
      if (path === '/dashboard/goal-load') return { goalLoad: { perGoal: [] } };
      if (path === '/tasks/list') return { today: [] };
      if (path === '/surface/state') return { activeExecution: null };
      return {};
    });
    mockApiPost.mockResolvedValue({ ok: true });

    const cal = await render(withQuery(<CalendarScreen />));
    await waitFor(() => {
      expect(cal.getAllByText('Morning Architecture').length).toBeGreaterThan(0);
    });

    await fireEvent.press(cal.getAllByText('Morning Architecture')[0]);
    await waitFor(() => {
      expect(cal.getByText('Log Time')).toBeTruthy();
    });
    await fireEvent.press(cal.getByText('Log Time'));
    await waitFor(() => {
      expect(cal.getByText('Save Execution Log')).toBeTruthy();
    });
    await fireEvent.press(cal.getByText('Save Execution Log'));

    await waitFor(() => {
      const logCall = mockApiPost.mock.calls.find(([p, body]) => p === '/calendar/mutate' && body?.actionType === 'log_execution_interval');
      expect(logCall).toBeTruthy();
      expect(logCall?.[1]?.payload?.occurrenceId).toBe('abc');
    });
  });

  test('MOB-STATE-004: NewTaskScreen submits reminders + calls scheduleAllTaskReminders, EditTaskScreen toggles subtasks immutably', async () => {
    const { scheduleAllTaskReminders, scheduleTaskReminders } = require('../utils/notifications');
    mockFetchWithAuth.mockImplementation(async (path: string, opts?: any) => {
      if (path === '/goals/list') return { ok: true, json: async () => [] };
      if (path === '/tasks/create') {
        return { ok: true, json: async () => ({ task: { _id: 'new-t', title: 'Ship build', reminders: [] } }) };
      }
      if (path === '/tasks/list') {
        return {
          ok: true,
          json: async () => ({
            all: [
              Object.freeze({
                _id: 'task-1',
                title: 'Frozen Subtask Test',
                subtasks: [Object.freeze({ title: 'Check build', done: false })],
                reminders: ['2026-12-12T10:00:00.000Z'],
              }),
            ],
          }),
        };
      }
      if (path === '/tasks/update') {
        return { ok: true, json: async () => ({ task: { _id: 'task-1', title: 'Frozen Subtask Test', reminders: [] } }) };
      }
      return { ok: true, json: async () => ({}) };
    });

    const newScreen = await render(withQuery(<NewTaskScreen />));
    await fireEvent.changeText(newScreen.getByPlaceholderText('Task title...'), 'Ship build');
    await fireEvent.press(newScreen.getByText('Create Task'));

    await waitFor(() => {
      const createCall = mockFetchWithAuth.mock.calls.find(([p]) => p === '/tasks/create');
      expect(createCall).toBeTruthy();
      const body = JSON.parse(createCall[1].body);
      expect(Array.isArray(body.reminders)).toBe(true);
      expect(scheduleAllTaskReminders).toHaveBeenCalled();
    });

    const editScreen = await render(withQuery(<EditTaskScreen />));
    await waitFor(() => {
      expect(editScreen.getByText('Check build')).toBeTruthy();
    });
    // Should not throw on frozen subtask object!
    await fireEvent.press(editScreen.getByLabelText('Toggle subtask Check build'));
    await fireEvent.press(editScreen.getByText('Save Changes'));
    await waitFor(() => {
      expect(scheduleTaskReminders).toHaveBeenCalled();
    });
  });

  test('MOB-PAR-003: ActivityInboxScreen dispatches attention prompts and renders calm empty state', async () => {
    mockApiGet.mockImplementation(async (path: string) => {
      if (path === '/tray/pending') {
        return {
          visible: true,
          activePrompt: {
            id: 'prompt-1',
            kind: 'TASK_START_PROMPT',
            taskId: 't1',
            occurrenceId: 'occ_1',
            title: 'Architecture Review',
            plannedDurationMinutes: 45,
          },
        };
      }
      if (path === '/notifications') {
        return { notifications: [{ _id: 'n1', title: 'Goal updated', body: 'On track', read: false, createdAt: '2026-12-11T10:00:00.000Z' }] };
      }
      return {};
    });
    mockApiPut.mockResolvedValue({ success: true });
    mockApiPost.mockResolvedValue({ ok: true });

    const inbox = await render(withQuery(<ActivityInboxScreen />));
    await waitFor(() => {
      expect(inbox.getByText('Architecture Review')).toBeTruthy();
      expect(inbox.getByText('Goal updated')).toBeTruthy();
    });

    await fireEvent.press(inbox.getByLabelText('Start Architecture Review'));
    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith(
        '/kernel/dispatch',
        expect.objectContaining({
          actionType: 'start_execution',
          entityId: 'occ_1',
        })
      );
    });

    // Empty state test
    mockApiGet.mockImplementation(async (path: string) => {
      if (path === '/tray/pending') return { visible: false, activePrompt: null };
      if (path === '/notifications') return { notifications: [] };
      return {};
    });
    const emptyInbox = await render(withQuery(<ActivityInboxScreen />));
    await waitFor(() => {
      expect(emptyInbox.getByText('All clear — nothing needs your input')).toBeTruthy();
    });
  });

  test('Cockpit V3 matches Image 5 layout with Goal Load between Energy and Focus and zero clutter', async () => {
    const router = expoRouter.useRouter();
    (router.push as jest.Mock).mockClear();

    mockApiGet.mockImplementation(async (path: string) => {
      if (path === '/user') {
        return {
          name: 'Daksh Kumar',
          email: 'daksh@example.com',
          preferences: { mobileShortcuts: ['gym', 'nutrition', 'tasks', 'memory'] },
        };
      }
      if (path === '/dashboard') {
        return {
          lifeState: { state: 'FocusedExecution', confidence: 0.84 },
        };
      }
      if (path === '/insights/system') {
        return { insight: { phase: 'FocusedExecution', confidence: 0.84 } };
      }
      if (path.startsWith('/calendar/timeline')) {
        const nowRef = new Date();
        const nowMin = nowRef.getHours() * 60 + nowRef.getMinutes();
        const activeStart = Math.max(0, nowMin - 30);
        const activeEnd = Math.min(1435, activeStart + 90);
        const nextStart = Math.min(1430, activeEnd + 60);
        const nextEnd = Math.min(1439, nextStart + 90);
        return {
          blocks: [
            {
              blockId: 'b1',
              title: 'Architecture Spec',
              kind: 'FOCUS',
              status: 'PLANNED',
              planned: { startMinute: activeStart, endMinute: activeEnd, durationMinutes: 90 },
            },
            {
              blockId: 'b2',
              title: 'Gym — Push Day',
              kind: 'WORKOUT',
              status: 'PLANNED',
              planned: { startMinute: nextStart, endMinute: nextEnd, durationMinutes: 120 },
            },
          ],
        };
      }
      if (path.startsWith('/telemetry/energy-history')) {
        return {
          range: '1d',
          points: [
            { label: '09:00', minuteOfDay: 540, energyPct: 68, xRatio: 0.1 },
            { label: '16:30', minuteOfDay: 990, energyPct: 78, xRatio: 0.65 },
          ],
          peakPoint: { label: '16:30', minuteOfDay: 990, energyPct: 78 },
          window: { startLabel: '08:30', endLabel: '23:30' },
          summary: { currentEnergyPct: 78, clarityPct: 84 },
        };
      }
      if (path === '/dashboard/goal-load') {
        return {
          goalLoad: {
            perGoal: [
              { id: 'g1', pressureScore: 0.45, status: 'aligned' },
              { id: 'g2', pressureScore: 0.55, status: 'strained' },
            ],
          },
        };
      }
      if (path.startsWith('/tasks/list')) {
        return {
          inProgress: [],
          today: [
            {
              _id: 't1',
              title: 'Review PR #412',
              status: 'pending',
              dueTime: '15:45',
              metadata: { estimatedDuration: 30 },
            },
            {
              _id: 't2',
              title: 'Book phone screen repair',
              status: 'pending',
            },
          ],
          overdue: [],
          completed: [
            {
              _id: 't0',
              title: 'Finalize mobile IA spec',
              status: 'completed',
            },
          ],
        };
      }
      if (path === '/notifications') return { notifications: [] };
      if (path === '/tray/pending') return { visible: false, prompts: [] };
      return {};
    });

    const screen = await render(withQuery(<CockpitScreen />));

    await waitFor(() => {
      expect(screen.getByText(/Good (morning|afternoon|evening|night)/)).toBeTruthy();
      expect(screen.getByText(/Daksh\./)).toBeTruthy();
      expect(screen.getByText('CADENCE STATE')).toBeTruthy();
      expect(screen.getByText('Focused Execution')).toBeTruthy();
      expect(screen.getByText('84% clarity')).toBeTruthy();
      expect(screen.getByText('SHIELDED TIME')).toBeTruthy();
      expect(screen.getByText('3.5h')).toBeTruthy();
      expect(screen.getByText('uninterrupted')).toBeTruthy();
      expect(screen.getByText('CONTINUOUS STREAM')).toBeTruthy();
      expect(screen.getByText('Architecture Spec')).toBeTruthy();
      expect(screen.getByText('Gym — Push Day')).toBeTruthy();
      expect(screen.getByTestId('aven-orb-hero')).toBeTruthy();
      expect(screen.getByText('Ask Aven anything...')).toBeTruthy();
      expect(screen.getByText('Gym')).toBeTruthy();
      expect(screen.getByText('Nutrition')).toBeTruthy();
      expect(screen.getByText('+ Edit')).toBeTruthy();
      expect(screen.getByText('ENERGY & DAILY RHYTHM')).toBeTruthy();
      expect(screen.getByText('78% Energy')).toBeTruthy();
      expect(screen.getByText('14D')).toBeTruthy();
      expect(screen.getByText('GOAL LOAD')).toBeTruthy();
      expect(screen.getByText('50% · Balanced')).toBeTruthy();
      expect(screen.getByText("TODAY'S FOCUS")).toBeTruthy();
      expect(screen.getByText('1 / 3')).toBeTruthy();
      expect(screen.getByText('Review PR #412')).toBeTruthy();
      expect(screen.getAllByText('Anytime').length).toBe(2);
    });

    // Verify Goal Load is positioned after Energy & Daily Rhythm and before Today's Focus
    const treeJson = JSON.stringify(screen.toJSON());
    const energyIdx = treeJson.indexOf('ENERGY & DAILY RHYTHM');
    const goalIdx = treeJson.indexOf('GOAL LOAD');
    const focusIdx = treeJson.indexOf("TODAY'S FOCUS");
    expect(energyIdx).toBeGreaterThan(-1);
    expect(goalIdx).toBeGreaterThan(energyIdx);
    expect(focusIdx).toBeGreaterThan(goalIdx);

    // Verify removed legacy clutter is gone
    expect(screen.queryByText('7-Day Telemetry')).toBeNull();
    expect(screen.queryByText('Current Streaks')).toBeNull();
    expect(screen.queryByText('Personal Records')).toBeNull();
    expect(screen.queryByText('Consistency Matrix')).toBeNull();
    expect(screen.queryByText('Current Era')).toBeNull();
    expect(screen.queryByText('Recent Insights')).toBeNull();
    expect(screen.queryByText(/User is in \[FocusedExecution\] state/i)).toBeNull();

    // Verify tapping Ask Aven opens Aven chat immediately with autoFocus
    await fireEvent.press(screen.getByLabelText('Ask Aven anything'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/aven',
      params: { autoFocus: '1' },
    });

    // Verify SplitLuminousDock uses mini AvenOrb & navigates directly to Aven chat
    (router.push as jest.Mock).mockClear();
    const dock = await render(
      withQuery(
        <SplitLuminousDock
          state={{
            index: 0,
            routes: [
              { key: 'cockpit-1', name: 'cockpit' },
              { key: 'day-1', name: 'day' },
              { key: 'explore-1', name: 'explore' },
            ],
          }}
          descriptors={{
            'cockpit-1': { options: { title: 'Cockpit' } },
            'day-1': { options: { title: 'Day' } },
            'explore-1': { options: { title: 'Explore' } },
          }}
          navigation={{
            emit: jest.fn(() => ({ defaultPrevented: false })),
            navigate: jest.fn(),
          }}
        />
      )
    );
    expect(dock.getByTestId('aven-orb-mini')).toBeTruthy();
    await fireEvent.press(dock.getByLabelText('Aven'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/aven');
  });

  test('LoginScreen renders Warm Intelligence UI and handles inline errors + sign-in cleanly', async () => {
    const router = expoRouter.useRouter();
    (router.replace as jest.Mock).mockClear();
    const origFetch = globalThis.fetch;

    try {
      const view = await render(withQuery(<LoginScreen />));
      expect(view.getByText('Life')).toBeTruthy();
      expect(view.getByText('OS')).toBeTruthy();
      expect(view.getByTestId('aven-orb-hero')).toBeTruthy();
      expect(view.getByPlaceholderText('you@example.com')).toBeTruthy();
      expect(view.getByLabelText('Show password')).toBeTruthy();
      expect(view.getByLabelText('Continue with Google')).toBeTruthy();
      expect(view.queryByText(/Personal Analytics Engine/i)).toBeNull();

      // Inline validation error when submitting empty form
      await fireEvent.press(view.getByLabelText('Sign In'));
      await waitFor(() => {
        expect(view.getByText('Please enter both email and password.')).toBeTruthy();
      });

      // Toggle password visibility
      await fireEvent.press(view.getByLabelText('Show password'));
      expect(view.getByLabelText('Hide password')).toBeTruthy();

      // Network failure renders inline reachable-URL message cleanly
      globalThis.fetch = jest.fn(async () => {
        throw new Error('Network request failed');
      }) as any;
      await fireEvent.changeText(view.getByPlaceholderText('you@example.com'), 'daksh@example.com');
      await fireEvent.changeText(view.getByPlaceholderText('••••••••••••'), 'Secret123!');
      await fireEvent.press(view.getByLabelText('Sign In'));
      await waitFor(() => {
        expect(view.getByText(/Could not reach/i)).toBeTruthy();
      });

      // Successful sign-in navigates to Cockpit
      globalThis.fetch = jest.fn(async () =>
        new Response(
          JSON.stringify({
            token: 'jwt-token-123',
            sessionId: 'sess-123',
            user: { id: 'u1', name: 'Daksh', email: 'daksh@example.com' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;
      await fireEvent.press(view.getByLabelText('Sign In'));
      await waitFor(() => {
        expect(router.replace).toHaveBeenCalledWith('/(tabs)/cockpit');
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('AvenOrb embeds exact desktop WebGL2 shader and forwards interactive tap/longPress events', async () => {
    const html = buildAvenBlobHtml({ variant: 'hero', interactive: true });
    expect(html).toContain('#version 300 es');
    expect(html).toContain('snoise3');
    expect(html).toContain('uReach');
    expect(html).toContain('uEcho');
    expect(html).toContain('innerActivity');
    expect(html).toContain('#D98B2B');
    expect(html).toContain('#F5E6C8');
    expect(html).toContain('#8C5212');
    expect(html).toContain('window.__setAvenState');

    const onTap = jest.fn();
    const onLongPress = jest.fn();
    const orb = await render(
      <AvenOrb
        state="IDLE"
        variant="hero"
        interactive
        onTap={onTap}
        onLongPress={onLongPress}
      />
    );
    const webview = orb.getByTestId('mock-aven-webview');
    webview.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'tap' }) } });
    expect(onTap).toHaveBeenCalledTimes(1);

    webview.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'longPress' }) } });
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  test('Regression: GoalsStrip non-array guard, GoalLoad real distribution, Energy 1D-14D toggle & ContinuousStream 3-block window', async () => {
    // 1. GoalsStrip must not crash if a non-array payload slips in
    const strip = await render(
      withQuery(<GoalsStrip goals={{ perGoal: [] } as any} goalLoad={{ perGoal: [] }} compact />)
    );
    expect(strip.queryByText(/Ship/)).toBeNull();
    const fullStrip = await render(
      withQuery(<GoalsStrip goals={{ perGoal: [] } as any} goalLoad={{ perGoal: [] }} />)
    );
    expect(fullStrip.getByText('No active goals yet')).toBeTruthy();

    // 2. CockpitGoalLoadCard maps backend distribution & pressureStatus accurately
    const goalLoadCard = await render(
      <CockpitGoalLoadCard
        goalLoad={{
          global: {
            mode: 'balanced',
            score: 0.24,
            distribution: { aligned: 2, strained: 1, conflicting: 0, toxic: 0 },
          },
          perGoal: [
            { goalId: 'g1', pressureScore: 0.2, pressureStatus: 'BALANCED' },
            { goalId: 'g2', pressureScore: 0.28, pressureStatus: 'BALANCED' },
            { goalId: 'g3', pressureScore: 0.42, pressureStatus: 'STRAINED' },
          ],
        }}
        onPress={jest.fn()}
      />
    );
    expect(goalLoadCard.getByText('24% · Light')).toBeTruthy();
    expect(goalLoadCard.getByText('2')).toBeTruthy();
    expect(goalLoadCard.getByText('1')).toBeTruthy();
    expect(goalLoadCard.getByText('3 active goals')).toBeTruthy();

    // 3. CockpitEnergyCard supports 1D, 2D, 7D, 14D range switching
    mockApiGet.mockResolvedValue({
      points: [{ label: '9:00 AM', minuteOfDay: 540, energyPct: 80, xRatio: 0.2 }],
      summary: { currentEnergyPct: 80, clarityPct: 85 },
      window: { startMinuteOfDay: 480, endMinuteOfDay: 1320, startLabel: '8:00 AM', midLabel: '3:00 PM', endLabel: '10:00 PM' },
    });
    const energy = await render(withQuery(<CockpitEnergyCard />));
    await waitFor(() => {
      expect(energy.getByText('1D')).toBeTruthy();
      expect(energy.getByText('2D')).toBeTruthy();
      expect(energy.getByText('7D')).toBeTruthy();
      expect(energy.getByText('14D')).toBeTruthy();
    });
    await fireEvent.press(energy.getByText('14D'));
    await waitFor(() => {
      expect(mockApiGet).toHaveBeenCalledWith(expect.stringContaining('/telemetry/energy-history?range=14d'));
    });

    // 4. ContinuousStreamCard shows 3-block sliding window with Past / Active / Next states
    const now = new Date(2026, 11, 13, 15, 0, 0);
    const stream = await render(
      <ContinuousStreamCard
        now={now}
        onPress={jest.fn()}
        blocks={[
          { blockId: 'b1', title: 'Morning Sync', planned: { startMinute: 540, endMinute: 600, durationMinutes: 60 } },
          { blockId: 'b2', title: 'Deep Build', planned: { startMinute: 840, endMinute: 960, durationMinutes: 120 } },
          { blockId: 'b3', title: 'DDIA Ch. 9', planned: { startMinute: 1275, endMinute: 1365, durationMinutes: 90 } },
        ]}
      />
    );
    expect(stream.getByText('Morning Sync')).toBeTruthy();
    expect(stream.getByText('Deep Build')).toBeTruthy();
    expect(stream.getByText('DDIA Ch. 9')).toBeTruthy();
    expect(stream.getByText('DONE')).toBeTruthy();
    expect(stream.getByText('NOW')).toBeTruthy();
  });
});
