package com.overforge.lifeos

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class LifeOsAlarmReceiver : BroadcastReceiver() {
    companion object {
        private const val TAG = "LifeOsAlarmReceiver"
        const val ACTION_ALARM_TRIGGER = "com.overforge.lifeos.ACTION_ALARM_TRIGGER"
        const val ACTION_ALARM_DISMISS = "com.overforge.lifeos.ACTION_ALARM_DISMISS"
        const val ACTION_ALARM_SNOOZE = "com.overforge.lifeos.ACTION_ALARM_SNOOZE"
        const val ACTION_POST_DISMISS_CHECKIN = "com.overforge.lifeos.ACTION_POST_DISMISS_CHECKIN"

        const val EXTRA_ALARM_ID = "alarmId"
        const val EXTRA_LABEL = "label"
        const val EXTRA_PURPOSE = "purpose"
        const val EXTRA_LOCAL_TIME = "localTime"
        const val EXTRA_LINKED_EVENT = "linkedEvent"
        const val EXTRA_RETRY_COUNT = "retryCount"

        private const val CHECKIN_CHANNEL_ID = "lifeos_aven_checkin"
        private const val CHECKIN_NOTIFICATION_ID = 9412

        private val executor = Executors.newSingleThreadExecutor()
    }

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val alarmId = intent.getStringExtra(EXTRA_ALARM_ID) ?: ""
        val purpose = intent.getStringExtra(EXTRA_PURPOSE) ?: "WAKE_UP"

        when (action) {
            ACTION_ALARM_TRIGGER -> {
                // If a backup alarm in a cascade fires, reset any pending check-in timer
                LifeOsAlarmScheduler.cancelPostDismissCheckin(context)
                LifeOsAlarmStore.updateAlarmStatus(context, alarmId, "RINGING")

                val svcIntent = Intent(context, LifeOsAlarmRingingService::class.java).apply {
                    putExtra(EXTRA_ALARM_ID, alarmId)
                    putExtra(EXTRA_LABEL, intent.getStringExtra(EXTRA_LABEL) ?: "Wake up")
                    putExtra(EXTRA_PURPOSE, purpose)
                    putExtra(EXTRA_LOCAL_TIME, intent.getStringExtra(EXTRA_LOCAL_TIME) ?: "")
                    putExtra(EXTRA_LINKED_EVENT, intent.getStringExtra(EXTRA_LINKED_EVENT) ?: "")
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svcIntent)
                } else {
                    context.startService(svcIntent)
                }

                reportAlarmEventAsync(context, alarmId, "RINGING")
            }

            ACTION_ALARM_SNOOZE -> {
                context.stopService(Intent(context, LifeOsAlarmRingingService::class.java))
                val snoozeAt = System.currentTimeMillis() + 10 * 60_000L
                val existing = LifeOsAlarmStore.getAlarmById(context, alarmId)
                val snoozedAlarm = StoredAlarm(
                    alarmId = alarmId,
                    groupId = existing?.groupId,
                    label = intent.getStringExtra(EXTRA_LABEL) ?: existing?.label ?: "Wake up",
                    purpose = purpose,
                    triggerAtUtc = snoozeAt,
                    localDate = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(snoozeAt)),
                    localTime = SimpleDateFormat("HH:mm", Locale.US).format(Date(snoozeAt)),
                    linkedEventTitle = intent.getStringExtra(EXTRA_LINKED_EVENT) ?: existing?.linkedEventTitle,
                    status = "SNOOZED"
                )
                LifeOsAlarmStore.updateAlarmStatus(context, alarmId, "SNOOZED", snoozeAt)
                LifeOsAlarmScheduler.scheduleSingleAlarm(context, snoozedAlarm)
                GlanceWidgetProvider.updateAllWidgets(context)
                reportAlarmEventAsync(context, alarmId, "SNOOZED", 10)
            }

            ACTION_ALARM_DISMISS -> {
                context.stopService(Intent(context, LifeOsAlarmRingingService::class.java))
                val dismissedAt = System.currentTimeMillis()
                val existing = LifeOsAlarmStore.getAlarmById(context, alarmId)
                val nextRecurUtc = if (existing != null && existing.enabled && existing.recurrenceDays.isNotEmpty()) {
                    LifeOsAlarmScheduler.calculateNextRecurrenceTriggerUtc(
                        existing.localTime,
                        existing.recurrenceDays,
                        dismissedAt
                    )
                } else {
                    null
                }
                if (existing != null && nextRecurUtc != null) {
                    val nextAlarm = existing.copy(
                        status = "SCHEDULED",
                        triggerAtUtc = nextRecurUtc,
                        localDate = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(nextRecurUtc))
                    )
                    LifeOsAlarmStore.updateAlarmStatus(context, alarmId, "SCHEDULED", nextRecurUtc)
                    LifeOsAlarmScheduler.scheduleSingleAlarm(context, nextAlarm)
                } else {
                    LifeOsAlarmStore.updateAlarmStatus(context, alarmId, "DISMISSED")
                }
                GlanceWidgetProvider.updateAllWidgets(context)

                // Schedule gentle Aven check-in +4 min later (ONLY for WAKE_UP or NAP_WAKE)
                if (purpose == "WAKE_UP" || purpose == "NAP_WAKE") {
                    LifeOsAlarmScheduler.schedulePostDismissCheckin(
                        context = context,
                        alarmId = alarmId,
                        purpose = purpose,
                        dismissedAtUtc = dismissedAt,
                        delayMs = 240_000L,
                        retryCount = 0
                    )
                }
                reportAlarmEventAsync(context, alarmId, "DISMISSED")
            }

            ACTION_POST_DISMISS_CHECKIN -> {
                val retryCount = intent.getIntExtra(EXTRA_RETRY_COUNT, 0)
                val pending = LifeOsAlarmStore.getPendingCheckin(context) ?: return
                postGentleCheckinNotification(context, pending.alarmId, pending.purpose)

                // Max 2 pings total: schedule 1 final retry +10 min later
                if (retryCount == 0) {
                    LifeOsAlarmScheduler.schedulePostDismissCheckin(
                        context = context,
                        alarmId = pending.alarmId,
                        purpose = pending.purpose,
                        dismissedAtUtc = pending.dismissedAtUtc,
                        delayMs = 600_000L,
                        retryCount = 1
                    )
                } else {
                    LifeOsAlarmStore.clearPendingCheckin(context)
                }
            }
        }
    }

    private fun postGentleCheckinNotification(context: Context, alarmId: String, purpose: String) {
        // Compute biological active date (4 AM rollover) to coalesce with synced MORNING_WAKE_CHECKIN
        val cal = java.util.Calendar.getInstance()
        if (cal.get(java.util.Calendar.HOUR_OF_DAY) < 4) {
            cal.add(java.util.Calendar.DAY_OF_MONTH, -1)
        }
        val activeDate = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.time)
        val isNap = purpose == "NAP_WAKE"
        val promptId = if (isNap) "nap_$alarmId" else "wake_$activeDate"

        // Deduplicate: if morning check-in was already completed on Phone or Desktop, skip firing
        if (!isNap && LifeOsCheckinScheduler.isResolved(context, promptId)) {
            return
        }

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = if (isNap) CHECKIN_CHANNEL_ID else "lifeos_sync_checkins"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(channelId) == null) {
            val ch = NotificationChannel(
                channelId,
                if (isNap) "Aven Wake Check-in" else "LifeOS Check-ins & Prompts",
                NotificationManager.IMPORTANCE_HIGH
            )
            nm.createNotificationChannel(ch)
        }

        val title = if (isNap) "Back from your nap" else "Good morning"
        val body = if (isNap) {
            "Feeling refreshed? Tap to log your energy."
        } else {
            "How rested do you feel, and how's your energy starting off?"
        }

        // Launch the native check-in card (LifeOsCheckinPopupActivity) directly instead of Aven Chat
        val popupIntent = Intent(context, LifeOsCheckinPopupActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(LifeOsCheckinReceiver.EXTRA_PROMPT_ID, promptId)
            putExtra(LifeOsCheckinReceiver.EXTRA_KIND, if (isNap) "ENERGY_STRESS_PULSE" else "MORNING_WAKE_CHECKIN")
            putExtra(LifeOsCheckinReceiver.EXTRA_DATE, activeDate)
            putExtra(LifeOsCheckinReceiver.EXTRA_SLOT_INDEX, 0)
            putExtra(LifeOsCheckinReceiver.EXTRA_TITLE, title)
            putExtra(LifeOsCheckinReceiver.EXTRA_SUBTITLE, body)
        }
        val notifId = if (isNap) CHECKIN_NOTIFICATION_ID else LifeOsCheckinReceiver.notificationIdFor(promptId)
        val pi = PendingIntent.getActivity(
            context,
            notifId,
            popupIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        nm.notify(notifId, notif)
    }

    private fun reportAlarmEventAsync(
        context: Context,
        alarmId: String,
        eventType: String,
        snoozeMinutes: Int? = null
    ) {
        if (alarmId.isEmpty()) return
        val pendingResult = goAsync()
        executor.execute {
            try {
                val session = LifeOsSecureVault.getActiveSession(context)
                if (session != null && !session.isExpired) {
                    val prefs = context.getSharedPreferences(GlanceWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
                    val baseUrl = (prefs.getString("api_base_url", WidgetActionReceiver.DEFAULT_API_URL)
                        ?: WidgetActionReceiver.DEFAULT_API_URL).trimEnd('/')
                    val conn = (URL("$baseUrl/alarms/$alarmId/event").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 8000
                        readTimeout = 8000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json")
                        setRequestProperty("Authorization", "Bearer ${session.token}")
                    }
                    val body = JSONObject().apply {
                        put("type", eventType)
                        put("timestampUtc", System.currentTimeMillis())
                        if (snoozeMinutes != null) put("snoozeMinutes", snoozeMinutes)
                    }
                    OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use {
                        it.write(body.toString())
                    }
                    conn.responseCode
                    conn.disconnect()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed reporting alarm event $eventType", e)
            } finally {
                pendingResult.finish()
            }
        }
    }
}

