package com.overforge.lifeos

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

class LifeOsCheckinReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_CHECKIN_DUE = "com.overforge.lifeos.ACTION_CHECKIN_DUE"
        const val EXTRA_PROMPT_ID = "promptId"
        const val EXTRA_KIND = "kind"
        const val EXTRA_DATE = "date"
        const val EXTRA_SLOT_INDEX = "slotIndex"
        const val EXTRA_TITLE = "title"
        const val EXTRA_SUBTITLE = "subtitle"
        const val EXTRA_TASK_ID = "taskId"
        const val EXTRA_OCCURRENCE_ID = "occurrenceId"
        private const val CHANNEL_ID = "lifeos_sync_checkins"

        fun notificationIdFor(promptId: String): Int {
            return 9600 + Math.abs(promptId.hashCode() % 300)
        }

        fun postCheckinNotification(context: Context, p: StoredCheckinPrompt) {
            if (LifeOsCheckinScheduler.isResolved(context, p.promptId)) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "LifeOS Check-ins & Prompts",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Synced energy pulses, morning wake, and wind-down prompts"
                }
                nm.createNotificationChannel(ch)
            }

            val popupIntent = Intent(context, LifeOsCheckinPopupActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(EXTRA_PROMPT_ID, p.promptId)
                putExtra(EXTRA_KIND, p.kind)
                putExtra(EXTRA_DATE, p.date)
                putExtra(EXTRA_SLOT_INDEX, p.slotIndex)
                putExtra(EXTRA_TITLE, p.title)
                putExtra(EXTRA_SUBTITLE, p.subtitle)
                putExtra(EXTRA_TASK_ID, p.taskId)
                putExtra(EXTRA_OCCURRENCE_ID, p.occurrenceId)
            }
            val pi = PendingIntent.getActivity(
                context,
                notificationIdFor(p.promptId),
                popupIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val notif = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.notification_icon)
                .setContentTitle(p.title)
                .setContentText(p.subtitle)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build()

            nm.notify(notificationIdFor(p.promptId), notif)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_CHECKIN_DUE) return
        val promptId = intent.getStringExtra(EXTRA_PROMPT_ID) ?: return
        val p = StoredCheckinPrompt(
            promptId = promptId,
            kind = intent.getStringExtra(EXTRA_KIND) ?: "ENERGY_STRESS_PULSE",
            date = intent.getStringExtra(EXTRA_DATE) ?: "",
            slotIndex = intent.getIntExtra(EXTRA_SLOT_INDEX, 0),
            scheduledAtUtc = System.currentTimeMillis(),
            title = intent.getStringExtra(EXTRA_TITLE) ?: "LifeOS Check-In",
            subtitle = intent.getStringExtra(EXTRA_SUBTITLE) ?: "Tap to log in 5 seconds",
            taskId = intent.getStringExtra(EXTRA_TASK_ID) ?: "",
            occurrenceId = intent.getStringExtra(EXTRA_OCCURRENCE_ID) ?: ""
        )
        postCheckinNotification(context, p)
    }
}

