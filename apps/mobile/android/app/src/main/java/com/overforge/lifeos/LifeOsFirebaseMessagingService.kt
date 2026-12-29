package com.overforge.lifeos

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Native FirebaseMessagingService that wakes Android even when the app is killed or
 * Doze-sleeping, handling high-priority LifeOS alarm & check-in data pushes immediately.
 */
class LifeOsFirebaseMessagingService : FirebaseMessagingService() {

    companion object {
        private const val TAG = "LifeOsFcmService"
        private const val FALLBACK_CHANNEL_ID = "lifeos_sync_checkins"
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        val type = data["type"] ?: ""

        when (type) {
            "ALARM_SYNC" -> {
                Log.d(TAG, "Received ALARM_SYNC push — syncing AlarmManager natively")
                val synced = LifeOsBackgroundSyncWorker.performSyncNow(applicationContext, "alarms")
                if (!synced) {
                    LifeOsBackgroundSyncWorker.enqueueImmediateSync(applicationContext, "alarms")
                }
            }

            "CHECKIN_SCHEDULE_SYNC" -> {
                Log.d(TAG, "Received CHECKIN_SCHEDULE_SYNC push — refreshing check-in slots")
                val synced = LifeOsBackgroundSyncWorker.performSyncNow(applicationContext, "checkins")
                if (!synced) {
                    LifeOsBackgroundSyncWorker.enqueueImmediateSync(applicationContext, "checkins")
                }
            }

            "CHECKIN_DUE" -> {
                val promptId = data["promptId"] ?: "fcm_${System.currentTimeMillis()}"
                val prompt = StoredCheckinPrompt(
                    promptId = promptId,
                    kind = data["kind"] ?: "ENERGY_STRESS_PULSE",
                    date = data["date"] ?: "",
                    slotIndex = data["slotIndex"]?.toIntOrNull() ?: 0,
                    scheduledAtUtc = System.currentTimeMillis(),
                    title = data["title"] ?: remoteMessage.notification?.title ?: "LifeOS Check-In",
                    subtitle = data["subtitle"] ?: remoteMessage.notification?.body ?: "Tap to log in 5 seconds",
                    taskId = data["taskId"] ?: "",
                    occurrenceId = data["occurrenceId"] ?: ""
                )
                LifeOsCheckinReceiver.postCheckinNotification(applicationContext, prompt)
            }

            "CHECKIN_RESOLVED" -> {
                val promptId = data["promptId"] ?: return
                LifeOsCheckinScheduler.dismissPrompt(applicationContext, promptId)
            }

            "SURFACE_SYNC" -> {
                Log.d(TAG, "Received SURFACE_SYNC push — refreshing home-screen widget")
                val synced = LifeOsBackgroundSyncWorker.performSyncNow(applicationContext, "surface")
                if (!synced) {
                    LifeOsBackgroundSyncWorker.enqueueImmediateSync(applicationContext, "surface")
                }
            }

            else -> {
                // Display general notification payload if present
                val notif = remoteMessage.notification ?: return
                showGeneralNotification(
                    notif.title ?: "LifeOS",
                    notif.body ?: ""
                )
            }
        }
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.d(TAG, "FCM token refreshed natively (len=${token.length})")
        // Token will be re-registered on next JS session boot; also keep background sync fresh.
        LifeOsBackgroundSyncWorker.ensurePeriodicSync(applicationContext)
    }

    private fun showGeneralNotification(title: String, body: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(FALLBACK_CHANNEL_ID) == null) {
            val ch = NotificationChannel(
                FALLBACK_CHANNEL_ID,
                "LifeOS Check-ins & Prompts",
                NotificationManager.IMPORTANCE_HIGH
            )
            nm.createNotificationChannel(ch)
        }
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            9701,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val built = NotificationCompat.Builder(this, FALLBACK_CHANNEL_ID)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()
        nm.notify((System.currentTimeMillis() % 10000).toInt() + 9700, built)
    }
}
