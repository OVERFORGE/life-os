package com.overforge.lifeos

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat

class LifeOsAlarmRingingService : Service() {
    companion object {
        const val CHANNEL_ID = "lifeos_alarms_channel"
        const val NOTIFICATION_ID = 9411
    }

    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private val fadeHandler = Handler(Looper.getMainLooper())
    private var fadeRunnable: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val alarmId = intent?.getStringExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID) ?: ""
        val label = intent?.getStringExtra(LifeOsAlarmReceiver.EXTRA_LABEL) ?: "Wake up"
        val purpose = intent?.getStringExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE) ?: "WAKE_UP"
        val localTime = intent?.getStringExtra(LifeOsAlarmReceiver.EXTRA_LOCAL_TIME) ?: ""
        val linkedEvent = intent?.getStringExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT) ?: ""

        ensureChannel()
        val notification = buildAlarmNotification(alarmId, label, purpose, localTime, linkedEvent)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } catch (_: SecurityException) {
                try {
                    startForeground(NOTIFICATION_ID, notification)
                } catch (_: Exception) {
                }
            } catch (_: Exception) {
                try {
                    startForeground(NOTIFICATION_ID, notification)
                } catch (_: Exception) {
                }
            }
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        startAlarmSoundAndVibration(alarmId)

        val fullScreenIntent = Intent(this, LifeOsAlarmRingingActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_LABEL, label)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
            putExtra(LifeOsAlarmReceiver.EXTRA_LOCAL_TIME, localTime)
            putExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT, linkedEvent)
        }
        try {
            startActivity(fullScreenIntent)
        } catch (_: Exception) {
        }

        return START_NOT_STICKY
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "LifeOS Alarms",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Smart alarms scheduled by Aven"
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setBypassDnd(true)
                    setSound(null, null)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun buildAlarmNotification(
        alarmId: String,
        label: String,
        purpose: String,
        localTime: String,
        linkedEvent: String
    ): Notification {
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        val activityIntent = Intent(this, LifeOsAlarmRingingActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_LABEL, label)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
            putExtra(LifeOsAlarmReceiver.EXTRA_LOCAL_TIME, localTime)
            putExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT, linkedEvent)
        }
        val fullScreenPi = PendingIntent.getActivity(this, alarmId.hashCode() + 10, activityIntent, piFlags)

        val dismissIntent = Intent(this, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_ALARM_DISMISS
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
        }
        val dismissPi = PendingIntent.getBroadcast(this, alarmId.hashCode() + 11, dismissIntent, piFlags)

        val snoozeIntent = Intent(this, LifeOsAlarmReceiver::class.java).apply {
            action = LifeOsAlarmReceiver.ACTION_ALARM_SNOOZE
            putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
            putExtra(LifeOsAlarmReceiver.EXTRA_LABEL, label)
            putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
            putExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT, linkedEvent)
        }
        val snoozePi = PendingIntent.getBroadcast(this, alarmId.hashCode() + 12, snoozeIntent, piFlags)

        val subtitle = if (linkedEvent.isNotEmpty()) "$label • $linkedEvent" else label
        val title = if (localTime.isNotEmpty()) "LifeOS Alarm • $localTime" else "LifeOS Alarm"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(fullScreenPi, true)
            .addAction(0, "Dismiss", dismissPi)
            .addAction(0, "Snooze 10m", snoozePi)
            .build()
    }

    private fun startAlarmSoundAndVibration(alarmId: String) {
        val stored = LifeOsAlarmStore.getAlarmById(applicationContext, alarmId)
        val shouldVibrate = stored?.vibrate ?: true
        val gradualVolume = stored?.gradualVolume ?: false
        val customUriStr = stored?.soundUri

        try {
            val uri = (if (!customUriStr.isNullOrEmpty()) Uri.parse(customUriStr) else null)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

            if (uri != null) {
                val player = MediaPlayer().apply {
                    setDataSource(applicationContext, uri)
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    isLooping = true
                    prepare()
                    if (gradualVolume) {
                        setVolume(0.15f, 0.15f)
                    }
                    start()
                }
                mediaPlayer = player

                if (gradualVolume) {
                    var step = 0
                    val totalSteps = 30
                    val ramp = object : Runnable {
                        override fun run() {
                            step++
                            val vol = (0.15f + (0.85f * step / totalSteps)).coerceIn(0.15f, 1.0f)
                            try {
                                mediaPlayer?.setVolume(vol, vol)
                            } catch (_: Exception) {}
                            if (step < totalSteps) {
                                fadeHandler.postDelayed(this, 1000L)
                            }
                        }
                    }
                    fadeRunnable = ramp
                    fadeHandler.postDelayed(ramp, 1000L)
                }
            }
        } catch (_: Exception) {
        }

        if (shouldVibrate) {
            try {
                vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                    vm.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                }
                val pattern = longArrayOf(0L, 600L, 400L)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
                } else {
                    @Suppress("DEPRECATION")
                    vibrator?.vibrate(pattern, 0)
                }
            } catch (_: Exception) {
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        fadeRunnable?.let { fadeHandler.removeCallbacks(it) }
        fadeRunnable = null
        try {
            mediaPlayer?.stop()
            mediaPlayer?.release()
        } catch (_: Exception) {
        }
        mediaPlayer = null
        try {
            vibrator?.cancel()
        } catch (_: Exception) {
        }
        vibrator = null
    }
}
