package com.overforge.lifeos

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Experimental foreground service that captures 16kHz mono PCM audio via AudioRecord
 * and evaluates a local wake-word gate strictly when explicitly enabled by the user.
 */
class AvenWakeWordService : Service() {

    companion object {
        private const val TAG = "AvenWakeWordService"
        private const val CHANNEL_ID = "aven_wake_word_channel"
        private const val NOTIFICATION_ID = 9001
        private const val SAMPLE_RATE = 16000
        private const val FRAME_SIZE = 512
        private const val RMS_THRESHOLD = 0.012f
        private const val COOLDOWN_MS = 2000L
        private const val BUFFER_CAP = 24000
        private const val WIN_LEN = 16000

        fun start(context: Context) {
            val intent = Intent(context, AvenWakeWordService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, AvenWakeWordService::class.java))
        }
    }

    private var audioThread: Thread? = null
    @Volatile private var isRecording = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastTriggerTimeMs: Long = 0

    // Preallocated buffers to eliminate GC churn inside audio loop (MOB-AND-002)
    private val audioBuffer = FloatArray(BUFFER_CAP)
    private val analysisWindow = FloatArray(WIN_LEN)
    private var writePtr = 0
    private var totalSamples = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences("aven_wake_word_prefs", Context.MODE_PRIVATE)
        val experimentalEnabled = prefs.getBoolean("experimental_wake_word_enabled", false)
        val hasMicPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!experimentalEnabled || !hasMicPerm) {
            Log.w(TAG, "Wake word prerequisites unmet (optIn=$experimentalEnabled, micPerm=$hasMicPerm); stopping.")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                } else {
                    0
                }
                try {
                    ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), serviceType)
                } catch (_: Throwable) {
                    // Best-effort foreground call before stopSelf to avoid ForegroundServiceDidNotStartInTimeException
                }
            }
            stopSelf()
            return START_NOT_STICKY
        }

        val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), serviceType)
        acquireWakeLock()
        startAudioCapture()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopAudioCapture()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Aven Wake Word",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Experimental on-device wake word listener"
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Aven is listening")
            .setContentText("Say \"Hey Aven\" to start")
            .setSmallIcon(R.drawable.notification_icon)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun acquireWakeLock() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (wakeLock?.isHeld != true) {
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "LifeOS:AvenWakeWordLock"
            ).apply { acquire(10 * 60 * 1000L) }
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let {
            if (it.isHeld) it.release()
        }
        wakeLock = null
    }

    @SuppressLint("MissingPermission")
    private fun startAudioCapture() {
        if (isRecording) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            stopSelf()
            return
        }
        isRecording = true

        val bufferSize = maxOf(
            AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            ),
            FRAME_SIZE * 2
        )

        audioThread = Thread({
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)

            val recorder = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
                )
            } catch (e: Exception) {
                Log.e(TAG, "Failed to create AudioRecord", e)
                isRecording = false
                return@Thread
            }

            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                Log.e(TAG, "AudioRecord failed to initialize")
                recorder.release()
                isRecording = false
                return@Thread
            }

            try {
                recorder.startRecording()
                val pcmBuffer = ShortArray(FRAME_SIZE)

                while (isRecording && !Thread.currentThread().isInterrupted) {
                    val read = recorder.read(pcmBuffer, 0, FRAME_SIZE)
                    if (read > 0) {
                        processFrame(pcmBuffer, read)
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Audio capture error", e)
            } finally {
                try {
                    recorder.stop()
                    recorder.release()
                } catch (e: Exception) {
                    Log.e(TAG, "Error releasing AudioRecord", e)
                }
            }
        }, "AvenWakeWordAudioThread").apply {
            isDaemon = true
            start()
        }
    }

    private fun stopAudioCapture() {
        isRecording = false
        audioThread?.interrupt()
        audioThread = null
        writePtr = 0
        totalSamples = 0
    }

    private fun processFrame(pcmFrame: ShortArray, length: Int) {
        for (i in 0 until length) {
            audioBuffer[writePtr] = pcmFrame[i].toFloat() / 32768.0f
            writePtr = (writePtr + 1) % BUFFER_CAP
        }
        totalSamples += length

        if (totalSamples < 9600) return

        val now = System.currentTimeMillis()
        if (now - lastTriggerTimeMs < COOLDOWN_MS) return

        var rp = (writePtr - WIN_LEN + BUFFER_CAP) % BUFFER_CAP
        for (i in 0 until WIN_LEN) {
            analysisWindow[i] = audioBuffer[rp]
            rp = (rp + 1) % BUFFER_CAP
        }

        var eSum = 0.0f
        for (i in 0 until WIN_LEN) eSum += analysisWindow[i] * analysisWindow[i]
        val rms = Math.sqrt((eSum / WIN_LEN).toDouble()).toFloat()
        if (rms < RMS_THRESHOLD) return

        val profile = arrayOf(
            floatArrayOf(0.1f, 0.40f, 0.50f),
            floatArrayOf(0.6f, 0.35f, 0.05f),
            floatArrayOf(0.6f, 0.35f, 0.05f),
            floatArrayOf(0.3f, 0.45f, 0.25f),
            floatArrayOf(0.5f, 0.40f, 0.10f),
            floatArrayOf(0.7f, 0.25f, 0.05f),
        )

        val numSlices = profile.size
        val sliceLen = WIN_LEN / (numSlices + 1)
        val stepLen = (WIN_LEN - sliceLen) / (numSlices - 1)

        var score = 0.0f
        for (s in 0 until numSlices) {
            val start = s * stepLen
            var lo = 0.0f; var mi = 0.0f; var hi = 0.0f
            for (j in (start + 1) until minOf(start + sliceLen, WIN_LEN)) {
                val v = Math.abs(analysisWindow[j])
                val d = Math.abs(analysisWindow[j] - analysisWindow[j - 1])
                when {
                    d > 0.08f -> hi += d
                    v > 0.02f -> mi += v
                    else -> lo += v
                }
            }
            val total = lo + mi + hi + 1e-6f
            val nLo = lo / total; val nMi = mi / total; val nHi = hi / total
            val t = profile[s]
            score += maxOf(0.0f, 1.0f - (Math.abs(nLo - t[0]) * 0.5f + Math.abs(nMi - t[1]) * 0.35f + Math.abs(nHi - t[2]) * 0.35f))
        }

        val confidence = score / numSlices
        val threshold = 1.0f - 0.65f * 0.55f

        if (confidence >= threshold) {
            lastTriggerTimeMs = now
            onWakeWordDetected(confidence)
        }
    }

    private fun onWakeWordDetected(confidence: Float) {
        val intent = Intent(this, AvenActivity::class.java).apply {
            action = "com.overforge.lifeos.ACTION_SUMMON_AVEN"
            putExtra("mode", "voice")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val nm = getSystemService(NotificationManager::class.java)
                val channelId = "${CHANNEL_ID}_summon"
                val ch = NotificationChannel(
                    channelId,
                    "Aven Wake Summon",
                    NotificationManager.IMPORTANCE_HIGH
                )
                nm.createNotificationChannel(ch)
                val pi = android.app.PendingIntent.getActivity(
                    this,
                    4041,
                    intent,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE
                )
                val notif = NotificationCompat.Builder(this, channelId)
                    .setContentTitle("Aven is ready")
                    .setContentText("Tap to speak with Aven")
                    .setSmallIcon(R.drawable.notification_icon)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_CALL)
                    .setFullScreenIntent(pi, true)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build()
                nm.notify(NOTIFICATION_ID + 1, notif)
            } else {
                startActivity(intent)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to launch Aven surface", e)
        }

        val broadcastIntent = Intent("com.overforge.lifeos.WAKE_WORD_DETECTED").apply {
            setPackage(packageName)
            putExtra("keyword", "Hey Aven")
            putExtra("confidence", confidence)
            putExtra("timestamp", System.currentTimeMillis())
        }
        sendBroadcast(broadcastIntent)
    }
}
