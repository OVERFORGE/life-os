import React from 'react';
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
      expect(emptyInbox.getByText('All clear. Nothing needs you right now')).toBeTruthy();
    });
  });
});
