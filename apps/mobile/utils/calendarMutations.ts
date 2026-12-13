import { getDeviceTimezone } from './timezone';

export function minutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface CalendarMutateEnvelope {
  [key: string]: unknown;
  actionType:
    | 'schedule_occurrence'
    | 'reschedule_occurrence'
    | 'complete_task'
    | 'log_execution_interval'
    | 'cancel_occurrence';
  payload: Record<string, unknown>;
}

export function buildScheduleOccurrenceMutation(params: {
  title: string;
  dateOnly: string;
  startMinute: number;
  durationMinutes: number;
  kind?: string;
  taskId?: string | null;
  timezone?: string;
}): CalendarMutateEnvelope {
  const tz = params.timezone || getDeviceTimezone();
  return {
    actionType: 'schedule_occurrence',
    payload: {
      title: params.title,
      dateOnly: params.dateOnly,
      startTime: minutesToHHMM(params.startMinute),
      durationMinutes: params.durationMinutes,
      kind: params.kind || 'WORK_SESSION',
      timezone: tz,
      ...(params.taskId
        ? {
            linkedEntity: {
              entityType: 'task',
              entityId: params.taskId,
              taskTitle: params.title,
            },
          }
        : {}),
    },
  };
}

export function buildRescheduleOccurrenceMutation(params: {
  occurrenceId: string;
  dateOnly: string;
  startMinute: number;
  durationMinutes: number;
  timezone?: string;
}): CalendarMutateEnvelope {
  const tz = params.timezone || getDeviceTimezone();
  return {
    actionType: 'reschedule_occurrence',
    payload: {
      occurrenceId: params.occurrenceId.replace(/^occ_/, ''),
      newDateOnly: params.dateOnly,
      newStartTime: minutesToHHMM(params.startMinute),
      newDurationMinutes: params.durationMinutes,
      timezone: tz,
    },
  };
}

export function buildCompleteBlockMutation(params: {
  occurrenceId?: string;
  blockId?: string;
  title: string;
  dateOnly: string;
  durationMinutes?: number;
  completedAtMs?: number;
  timezone?: string;
}): CalendarMutateEnvelope {
  const tz = params.timezone || getDeviceTimezone();
  const completedAtMs = params.completedAtMs ?? Date.now();
  const rawId = params.occurrenceId || params.blockId || '';

  if (rawId.startsWith('task_occ_')) {
    return {
      actionType: 'complete_task',
      payload: {
        taskId: rawId.replace(/^task_occ_/, ''),
        occurrenceId: rawId,
        completedAtMs,
        timezone: tz,
      },
    };
  }

  const durationMinutes = Math.max(1, Math.round(params.durationMinutes ?? 30));
  return {
    actionType: 'log_execution_interval',
    payload: {
      occurrenceId: rawId.replace(/^occ_/, ''),
      title: params.title || 'Completed Focus Block',
      dateOnly: params.dateOnly,
      durationMinutes,
      startedAtMs: completedAtMs - durationMinutes * 60 * 1000,
      endedAtMs: completedAtMs,
      source: 'mobile_touch',
      timezone: tz,
    },
  };
}

export function buildLogTimeMutation(params: {
  occurrenceId?: string;
  title: string;
  minutesSpent: number;
  dateOnly: string;
  endedAtMs?: number;
  timezone?: string;
}): CalendarMutateEnvelope {
  const tz = params.timezone || getDeviceTimezone();
  const durationMinutes = Math.max(1, Math.round(params.minutesSpent));
  const endedAtMs = params.endedAtMs ?? Date.now();
  return {
    actionType: 'log_execution_interval',
    payload: {
      ...(params.occurrenceId ? { occurrenceId: params.occurrenceId.replace(/^occ_/, '') } : {}),
      title: params.title || 'Focused Execution',
      dateOnly: params.dateOnly,
      durationMinutes,
      startedAtMs: endedAtMs - durationMinutes * 60 * 1000,
      endedAtMs,
      source: 'mobile_touch',
      timezone: tz,
    },
  };
}

export function buildFocusBlockMutation(params: {
  dateOnly: string;
  startMinute?: number;
  durationMinutes?: number;
  timezone?: string;
}): CalendarMutateEnvelope {
  return buildScheduleOccurrenceMutation({
    title: 'Deep Work & Strategic Focus',
    dateOnly: params.dateOnly,
    startMinute: params.startMinute ?? 600,
    durationMinutes: params.durationMinutes ?? 90,
    kind: 'WORK_SESSION',
    timezone: params.timezone,
  });
}
