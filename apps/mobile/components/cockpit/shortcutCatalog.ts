export interface CockpitShortcutItem {
  id: string;
  label: string;
  subtitle: string;
  route: string;
  iconName:
    | 'dumbbell'
    | 'utensils'
    | 'check-square'
    | 'brain'
    | 'target'
    | 'moon'
    | 'scan'
    | 'activity'
    | 'mic'
    | 'calendar'
    | 'compass';
}

export const MAX_PINNED_SHORTCUTS = 5;

export const DEFAULT_PINNED_SHORTCUT_IDS = ['gym', 'nutrition', 'tasks', 'memory'] as const;

export const COCKPIT_SHORTCUT_CATALOG: CockpitShortcutItem[] = [
  {
    id: 'gym',
    label: 'Gym Protocol',
    subtitle: 'Workouts & progression',
    route: '/(dashboard)/gym',
    iconName: 'dumbbell',
  },
  {
    id: 'nutrition',
    label: 'Nutrition Hub',
    subtitle: 'Macros, food log & library',
    route: '/(dashboard)/nutrition',
    iconName: 'utensils',
  },
  {
    id: 'tasks',
    label: 'Focus Tasks',
    subtitle: 'Execution queue & reminders',
    route: '/(dashboard)/tools/tasks',
    iconName: 'check-square',
  },
  {
    id: 'memory',
    label: 'Memory Space',
    subtitle: 'Personal knowledge graph',
    route: '/(stack)/memory',
    iconName: 'brain',
  },
  {
    id: 'goals',
    label: 'Goals & Habits',
    subtitle: 'Active commitments & load',
    route: '/(dashboard)/tools/goals',
    iconName: 'target',
  },
  {
    id: 'sleep',
    label: 'Vitals & Sleep',
    subtitle: 'Recovery & biometrics',
    route: '/(dashboard)/health',
    iconName: 'moon',
  },
  {
    id: 'scan_meal',
    label: 'AI Meal Scan',
    subtitle: 'Capture & analyze food',
    route: '/(dashboard)/nutrition/scan',
    iconName: 'scan',
  },
  {
    id: 'daily_log',
    label: 'Daily Check-in',
    subtitle: 'Energy, mood & sleep signal',
    route: '/(dashboard)/tools/daily-log',
    iconName: 'activity',
  },
  {
    id: 'aven_voice',
    label: 'Aven Voice',
    subtitle: 'Instant hands-free session',
    route: '/(modals)/voice',
    iconName: 'mic',
  },
  {
    id: 'day_flow',
    label: 'Day Flow',
    subtitle: 'Schedule & time blocks',
    route: '/(tabs)/day',
    iconName: 'calendar',
  },
  {
    id: 'trajectory',
    label: 'Trajectory',
    subtitle: 'Momentum & life eras',
    route: '/(dashboard)/trajectory',
    iconName: 'compass',
  },
];

const SHORTCUT_MAP = new Map(COCKPIT_SHORTCUT_CATALOG.map((item) => [item.id, item]));

export function resolvePinnedShortcuts(savedIds?: string[] | null): {
  resolved: CockpitShortcutItem[];
  invalidIds: string[];
} {
  if (!Array.isArray(savedIds) || savedIds.length === 0) {
    return {
      resolved: DEFAULT_PINNED_SHORTCUT_IDS
        .map((id) => SHORTCUT_MAP.get(id))
        .filter((x): x is CockpitShortcutItem => Boolean(x)),
      invalidIds: [],
    };
  }

  const seen = new Set<string>();
  const resolved: CockpitShortcutItem[] = [];
  const invalidIds: string[] = [];

  for (const rawId of savedIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const match = SHORTCUT_MAP.get(id);
    if (match) {
      resolved.push(match);
    } else {
      invalidIds.push(id);
    }
    if (resolved.length >= MAX_PINNED_SHORTCUTS) break;
  }

  if (resolved.length === 0) {
    return {
      resolved: DEFAULT_PINNED_SHORTCUT_IDS
        .map((id) => SHORTCUT_MAP.get(id))
        .filter((x): x is CockpitShortcutItem => Boolean(x)),
      invalidIds,
    };
  }

  return { resolved, invalidIds };
}
