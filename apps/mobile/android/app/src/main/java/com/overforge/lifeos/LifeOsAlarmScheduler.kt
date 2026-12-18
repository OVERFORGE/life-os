package com.overforge.lifeos

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

object LifeOsAlarmScheduler {
    private const val TAG = "LifeOsAlarmScheduler"
    private const val CHECKIN_REQUEST_CODE = 884422

    fun canScheduleExactAlarms(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        return am.canScheduleExactAlarms()
    }

    fun syncAlarms(context: Context, rawAlarmsJson: String): List<String> {
        val prev = LifeOsAlarmStore.getAlarms(context)
        val incoming = LifeOsAlarmStore.parseAlarmsJson(rawAlarmsJson)
        val incomingIds = incoming.map { it.alarmId }.toSet()

        // Cancel alarms that were removed or cancelled on server
        for (oldAlarm in prev) {
            if (!incomingIds.contains(oldAlarm.alarmId)) {
                cancelAlarmInternal(context, oldAlarm.alarmId)
            }
        }

        val now = System.currentTimeMillis()
        val activeToKeep = mutableListOf<StoredAlarm>()
        val syncedIds = mutableListOf<String>()

        for (alarm in incoming) {
            val isSchedulable = alarm.enabled &&
                (alarm.status == "SCHEDULED" || alarm.status == "SNOOZED") &&
                alarm.triggerAtUtc > now - 30_000L
            if (isSchedulable) {
                scheduleSingleAlarm(context, alarm)
                activeToKeep.add(alarm)
                syncedIds.add(alarm.alarmId)
            } else {
                cancelAlarmInternal(context, alarm.alarmId)
            }
        }

        LifeOsAlarmStore.saveAlarms(context, activeToKeep)
        return syncedIds
    }

    fun scheduleSingleAlarm(context: Context, alarm: StoredAlarm) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val triggerMs = maxOf(alarm.triggerAtUtc, System.currentTimeMillis() + 1_000L)

        val triggerIntent = Intent(context, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_ALARM_TRIGGER
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarm.alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_LABEL, alarm.label)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, alarm.purpose)
            putExtra(LifeOsAlarmReceiver.EXTRA_LOCAL_TIME, alarm.localTime)
            putExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT, alarm.linkedEventTitle ?: "")
        }

        val reqCode = alarm.alarmId.hashCode()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val triggerPi = PendingIntent.getBroadcast(context, reqCode, triggerIntent, flags)

        val showIntent = Intent(context, MainActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val showPi = PendingIntent.getActivity(context, reqCode + 1, showIntent, flags)

        try {
            val info = AlarmManager.AlarmClockInfo(triggerMs, showPi)
            am.setAlarmClock(info, triggerPi)
        } catch (se: SecurityException) {
            Log.w(TAG, "Exact alarm permission missing; falling back to setAndAllowWhileIdle", se)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, triggerPi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerMs, triggerPi)
            }
        }
    }

    fun cancelAlarm(context: Context, alarmId: String) {
        cancelAlarmInternal(context, alarmId)
        val remaining = LifeOsAlarmStore.getAlarms(context).filter { it.alarmId != alarmId }
        LifeOsAlarmStore.saveAlarms(context, remaining)
    }

    private fun cancelAlarmInternal(context: Context, alarmId: String) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val triggerIntent = Intent(context, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_ALARM_TRIGGER
        }
        val flags = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        val existing = PendingIntent.getBroadcast(context, alarmId.hashCode(), triggerIntent, flags)
        if (existing != null) {
            am.cancel(existing)
            existing.cancel()
        }
    }

    fun rescheduleAllStoredAlarms(context: Context) {
        val now = System.currentTimeMillis()
        val alarms = LifeOsAlarmStore.getAlarms(context)
        val valid = alarms.filter {
            it.enabled && (it.status == "SCHEDULED" || it.status == "SNOOZED") && it.triggerAtUtc > now - 30_000L
        }
        for (alarm in valid) {
            scheduleSingleAlarm(context, alarm)
        }
        LifeOsAlarmStore.saveAlarms(context, valid)

        // Also restore pending post-dismiss check-in if one was waiting
        val pending = LifeOsAlarmStore.getPendingCheckin(context)
        if (pending != null) {
            val targetDelay = if (pending.retryCount == 0) 240_000L else 600_000L
            val elapsed = now - pending.dismissedAtUtc
            val remaining = maxOf(5_000L, targetDelay - elapsed)
            schedulePostDismissCheckin(
                context,
                pending.alarmId,
                pending.purpose,
                pending.dismissedAtUtc,
                remaining,
                pending.retryCount
            )
        }
    }

    fun calculateNextRecurrenceTriggerUtc(localTime: String, recurrenceDays: List<Int>, nowMs: Long): Long? {
        if (recurrenceDays.isEmpty()) return null
        val parts = localTime.split(":")
        if (parts.size != 2) return null
        val hour = parts[0].toIntOrNull() ?: return null
        val minute = parts[1].toIntOrNull() ?: return null
        val cal = java.util.Calendar.getInstance().apply {
            timeInMillis = nowMs
            set(java.util.Calendar.HOUR_OF_DAY, hour)
            set(java.util.Calendar.MINUTE, minute)
            set(java.util.Calendar.SECOND, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }
        // JS weekday: 0=Sun..6=Sat -> Calendar.DAY_OF_WEEK: 1=Sun..7=Sat
        val targetCalendarDays = recurrenceDays.map { it + 1 }.toSet()
        for (offset in 1..7) {
            val candidate = (cal.clone() as java.util.Calendar).apply {
                add(java.util.Calendar.DAY_OF_YEAR, offset)
            }
            if (targetCalendarDays.contains(candidate.get(java.util.Calendar.DAY_OF_WEEK))) {
                return candidate.timeInMillis
            }
        }
        return null
    }

    fun schedulePostDismissCheckin(
        context: Context,
        alarmId: String,
        purpose: String,
        dismissedAtUtc: Long,
        delayMs: Long,
        retryCount: Int
    ) {
        LifeOsAlarmStore.setPendingCheckin(
            context,
            PendingCheckinState(alarmId, purpose, dismissedAtUtc, retryCount)
        )

        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(context, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_POST_DISMISS_CHECKIN
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
            putExtra(LifeOsAlarmReceiver.EXTRA_RETRY_COUNT, retryCount)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pi = PendingIntent.getBroadcast(context, CHECKIN_REQUEST_CODE, intent, flags)
        val triggerAt = System.currentTimeMillis() + delayMs

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
        } catch (_: SecurityException) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
        }
    }

    fun cancelPostDismissCheckin(context: Context) {
        LifeOsAlarmStore.clearPendingCheckin(context)
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(context, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_POST_DISMISS_CHECKIN
        }
        val flags = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        val pi = PendingIntent.getBroadcast(context, CHECKIN_REQUEST_CODE, intent, flags)
        if (pi != null) {
            am.cancel(pi)
            pi.cancel()
        }
    }
}
