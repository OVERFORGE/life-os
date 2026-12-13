import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatLocalDateOnly,
  getRelativeLocalDateOnly,
  parseLocalDateOnly,
} from '../timezone.ts';
import {
  buildCompleteBlockMutation,
  buildFocusBlockMutation,
  buildLogTimeMutation,
  buildRescheduleOccurrenceMutation,
  buildScheduleOccurrenceMutation,
  minutesToHHMM,
} from '../calendarMutations.ts';

describe('Phase 1 Mobile Contracts — Calendar Payloads, Timezone & Native Envelope', () => {
  it('MOB-API-014: Local date formatters never shift across midnight due to UTC conversion', () => {
    // Construct local time 2026-12-11 23:55:00 local time regardless of host timezone offset
    const lateNightLocal = new Date(2026, 11, 11, 23, 55, 0, 0);
    assert.equal(formatLocalDateOnly(lateNightLocal), '2026-12-11');
    assert.equal(getRelativeLocalDateOnly(1, lateNightLocal), '2026-12-12');
    assert.equal(getRelativeLocalDateOnly(-1, lateNightLocal), '2026-12-10');

    const parsed = parseLocalDateOnly('2026-12-11');
    assert.equal(parsed.getFullYear(), 2026);
    assert.equal(parsed.getMonth(), 11);
    assert.equal(parsed.getDate(), 11);
  });

  it('MOB-API-001: Serializes all 6 calendar mutation callers with canonical { actionType, payload }', () => {
    assert.equal(minutesToHHMM(600), '10:00');
    assert.equal(minutesToHHMM(570), '09:30');

    // 1. Schedule task / occurrence
    const sched = buildScheduleOccurrenceMutation({
      title: 'Architecture Review',
      dateOnly: '2026-12-12',
      startMinute: 540,
      durationMinutes: 60,
      taskId: 'task_abc',
      timezone: 'America/New_York',
    });
    assert.equal(sched.actionType, 'schedule_occurrence');
    assert.equal(sched.payload.dateOnly, '2026-12-12');
    assert.equal(sched.payload.startTime, '09:00');
    assert.equal(sched.payload.durationMinutes, 60);
    assert.equal(sched.payload.timezone, 'America/New_York');
    assert.deepEqual(sched.payload.linkedEntity, {
      entityType: 'task',
      entityId: 'task_abc',
      taskTitle: 'Architecture Review',
    });

    // 2 & 3. Floating drag & quick +/- hour reschedule
    const resched = buildRescheduleOccurrenceMutation({
      occurrenceId: 'occ_123',
      dateOnly: '2026-12-12',
      startMinute: 630,
      durationMinutes: 45,
      timezone: 'Asia/Kolkata',
    });
    assert.equal(resched.actionType, 'reschedule_occurrence');
    assert.equal(resched.payload.occurrenceId, '123');
    assert.equal(resched.payload.newStartTime, '10:30');
    assert.equal(resched.payload.timezone, 'Asia/Kolkata');

    // 4a. Complete standalone calendar block
    const compBlock = buildCompleteBlockMutation({
      occurrenceId: 'occ_999',
      title: 'Deep Focus',
      dateOnly: '2026-12-12',
      durationMinutes: 50,
      completedAtMs: 1_797_000_000_000,
      timezone: 'Europe/London',
    });
    assert.equal(compBlock.actionType, 'log_execution_interval');
    assert.equal(compBlock.payload.occurrenceId, '999');
    assert.equal(compBlock.payload.durationMinutes, 50);

    // 4b. Complete task-backed block
    const compTaskBlock = buildCompleteBlockMutation({
      occurrenceId: 'task_occ_t77',
      title: 'Write specs',
      dateOnly: '2026-12-12',
      completedAtMs: 1_797_000_000_000,
      timezone: 'Europe/London',
    });
    assert.equal(compTaskBlock.actionType, 'complete_task');
    assert.equal(compTaskBlock.payload.taskId, 't77');

    // 5. Log execution time (preserving selectedBlock occurrenceId)
    const logTime = buildLogTimeMutation({
      occurrenceId: 'occ_456',
      title: 'Gym Session',
      minutesSpent: 75,
      dateOnly: '2026-12-12',
      endedAtMs: 1_797_000_000_000,
      timezone: 'UTC',
    });
    assert.equal(logTime.actionType, 'log_execution_interval');
    assert.equal(logTime.payload.occurrenceId, '456');
    assert.equal(logTime.payload.durationMinutes, 75);

    // 6. Focus block
    const focus = buildFocusBlockMutation({ dateOnly: '2026-12-12', timezone: 'America/Chicago' });
    assert.equal(focus.actionType, 'schedule_occurrence');
    assert.equal(focus.payload.startTime, '10:00');
    assert.equal(focus.payload.durationMinutes, 90);
    assert.equal(focus.payload.timezone, 'America/Chicago');
  });

  it('MOB-WDG-001 / MOB-API-003 / MOB-API-005 / MOB-API-010: Static verification of mobile contract repairs', () => {
    const root = path.resolve(process.cwd());

    const receiverKt = fs.readFileSync(
      path.join(root, 'apps/mobile/android/app/src/main/java/com/overforge/lifeos/WidgetActionReceiver.kt'),
      'utf8'
    );
    assert.ok(receiverKt.includes('put("sourceSurface", "ANDROID_WIDGET")'));
    assert.ok(receiverKt.includes('put("payload", JSONObject())'));
    assert.ok(receiverKt.includes('java.util.TimeZone.getDefault().id'));
    assert.equal(receiverKt.includes('"Asia/Kolkata"'), false);

    const calSrc = fs.readFileSync(path.join(root, 'apps/mobile/app/(dashboard)/calendar.tsx'), 'utf8');
    assert.ok(calSrc.includes('unscheduledTasks'));
    assert.equal(calSrc.includes(".toISOString().split('T')[0]"), false);

    const brainSrc = fs.readFileSync(path.join(root, 'apps/mobile/app/(dashboard)/brain.tsx'), 'utf8');
    assert.ok(brainSrc.includes('../(modals)/aven'));

    const avenWorkspaceSrc = fs.readFileSync(
      path.join(root, 'apps/mobile/components/aven/AvenWorkspace.tsx'),
      'utf8'
    );
    assert.equal(avenWorkspaceSrc.includes('/messages'), false);
    assert.ok(avenWorkspaceSrc.includes('/conversations/${encodeURIComponent(convId)}'));

    const persSrc = fs.readFileSync(path.join(root, 'apps/mobile/app/(dashboard)/personalization.tsx'), 'utf8');
    assert.ok(persSrc.includes("formData.append('audio'"));
    assert.ok(persSrc.includes('result.phoneticSpelling'));
  });
});
