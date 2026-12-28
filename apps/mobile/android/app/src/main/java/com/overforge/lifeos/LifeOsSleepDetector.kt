package com.overforge.lifeos

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.SleepSegmentRequest
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * Option D1: Hybrid passive sleep & wake-up detector.
 * Combines Google Play Services Sleep API (SleepSegmentEvent) with instant
 * overnight ACTION_USER_PRESENT unlock detection to trigger morning check-in
 * without requiring an alarm or manual sleep-duration entry.
 */
object LifeOsSleepDetector {
    private const val TAG = "LifeOsSleepDetector"
    private const val PREFS_NAME = "lifeos_passive_sleep_v1"
    private const val KEY_LAST_SCREEN_OFF = "last_screen_off_utc"
    private const val KEY_LAST_SCREEN_ON = "last_screen_on_utc"
    private const val KEY_CANDIDATE_BEDTIME = "candidate_bedtime_utc"
    private const val KEY_LAST_SLEEP_START = "last_sleep_start_utc"
    private const val KEY_LAST_SLEEP_END = "last_sleep_end_utc"
    private const val KEY_LAST_SLEEP_SOURCE = "last_sleep_source"
    private const val KEY_LAST_MORNING_DATE = "last_morning_trigger_date"
    private const val KEY_SUBSCRIBED = "sleep_api_subscribed"
    private const val REQ_CODE_SLEEP_SEG = 9530
    private const val MIN_OVERNIGHT_GAP_MS = 3.5 * 3_600_000L
    private const val BRIEF_CHECK_MERGE_MS = 15 * 60_000L
    private const val POST_UNLOCK_DELAY_MS = 4 * 60_000L

    private val ioExecutor = Executors.newSingleThreadExecutor()
    private var screenReceiverRegistered = false

    fun hasActivityRecognitionPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACTIVITY_RECOGNITION
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun isSubscribed(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_SUBSCRIBED, false)
    }

    fun initialize(context: Context) {
        registerScreenReceiver(context.applicationContext)
        if (hasActivityRecognitionPermission(context)) {
            subscribeSleepUpdates(context.applicationContext)
        }
    }

    fun subscribeSleepUpdates(context: Context): Boolean {
        if (!hasActivityRecognitionPermission(context)) {
            return false
        }
        return try {
            val intent = Intent(context, LifeOsSleepTransitionReceiver::class.java).apply {
                action = LifeOsSleepTransitionReceiver.ACTION_SLEEP_SEGMENT
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pi = PendingIntent.getBroadcast(context, REQ_CODE_SLEEP_SEG, intent, flags)
            ActivityRecognition.getClient(context)
                .requestSleepSegmentUpdates(pi, SleepSegmentRequest.getDefaultSleepSegmentRequest())
                .addOnSuccessListener {
                    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_SUBSCRIBED, true)
                        .apply()
                    Log.d(TAG, "Subscribed to Google Play Services Sleep API")
                }
                .addOnFailureListener { e ->
                    Log.w(TAG, "Failed to subscribe to Sleep API", e)
                }
            true
        } catch (t: Throwable) {
            Log.w(TAG, "Sleep API unavailable on this device", t)
            false
        }
    }

    private fun registerScreenReceiver(appContext: Context) {
        if (screenReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                when (intent.action) {
                    Intent.ACTION_SCREEN_OFF -> onScreenOff(context)
                    Intent.ACTION_USER_PRESENT -> onUserPresent(context)
                }
            }
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                appContext.registerReceiver(receiver, filter)
            }
            screenReceiverRegistered = true
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to register screen unlock receiver", t)
        }
    }

    fun onScreenOff(context: Context) {
        val now = System.currentTimeMillis()
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val lastScreenOn = prefs.getLong(KEY_LAST_SCREEN_ON, 0L)
        val existingCandidate = prefs.getLong(KEY_CANDIDATE_BEDTIME, 0L)
        val editor = prefs.edit().putLong(KEY_LAST_SCREEN_OFF, now)
        // Brief mid-sleep phone check (< 15 min awake) preserves the original bedtime!
        val isBriefCheck =
            lastScreenOn > 0L &&
            (now - lastScreenOn) < BRIEF_CHECK_MERGE_MS &&
            existingCandidate > 0L &&
            (now - existingCandidate) < 12 * 3_600_000L
        if (!isBriefCheck) {
            editor.putLong(KEY_CANDIDATE_BEDTIME, now)
        }
        editor.apply()
    }

    fun onSleepSegmentReceived(context: Context, startMs: Long, endMs: Long) {
        if (startMs <= 0L || endMs <= startMs) return
        val durationMs = endMs - startMs
        if (durationMs < 2 * 3_600_000L || durationMs > 16 * 3_600_000L) return

        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_LAST_SLEEP_START, startMs)
            .putLong(KEY_LAST_SLEEP_END, endMs)
            .putString(KEY_LAST_SLEEP_SOURCE, "passive_sleep_api")
            .apply()

        postPassiveSignalAsync(
            context,
            kind = "SLEEP_SEGMENT",
            sleepStartUtc = startMs,
            wakeUtc = endMs,
            confidence = 0.88,
            source = "passive_sleep_api"
        )
    }

    fun onUserPresent(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        prefs.edit().putLong(KEY_LAST_SCREEN_ON, now).apply()
        val candidateBedtime = prefs.getLong(KEY_CANDIDATE_BEDTIME, 0L)
        val lastScreenOff = if (candidateBedtime > 0L) candidateBedtime else prefs.getLong(KEY_LAST_SCREEN_OFF, 0L)
        if (lastScreenOff <= 0L) return

        val gapMs = now - lastScreenOff
        if (gapMs < MIN_OVERNIGHT_GAP_MS) return

        val cal = Calendar.getInstance()
        val localHour = cal.get(Calendar.HOUR_OF_DAY)
        // Guard against midday naps or late-night brief checks
        if (localHour < 4 || localHour > 15) return

        val todayStr = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(now))
        if (prefs.getString(KEY_LAST_MORNING_DATE, "") == todayStr) return

        val storedSleepStart = prefs.getLong(KEY_LAST_SLEEP_START, 0L)
        val bestSleepStart =
            if (storedSleepStart > 0L && now - storedSleepStart in (3 * 3_600_000L)..(16 * 3_600_000L)) {
                storedSleepStart
            } else {
                lastScreenOff
            }

        prefs.edit()
            .putString(KEY_LAST_MORNING_DATE, todayStr)
            .putLong(KEY_LAST_SLEEP_START, bestSleepStart)
            .putLong(KEY_LAST_SLEEP_END, now)
            .putString(KEY_LAST_SLEEP_SOURCE, if (storedSleepStart == bestSleepStart) "passive_sleep_api" else "passive_screen_heuristic")
            .apply()

        postPassiveSignalAsync(
            context,
            kind = "MORNING_UNLOCK",
            sleepStartUtc = bestSleepStart,
            wakeUtc = now,
            confidence = 0.78,
            source = if (storedSleepStart == bestSleepStart) "passive_sleep_api" else "passive_screen_heuristic"
        )

        // Schedule refined morning check-in 4 minutes after unlock (no alarm required)
        val promptId = "wake_$todayStr"
        if (!LifeOsCheckinScheduler.isResolved(context, promptId)) {
            val estHours = ((now - bestSleepStart) / 3_600_000.0).coerceIn(1.0, 14.0)
            val h = estHours.toInt()
            val m = ((estHours - h) * 60).toInt()
            val prompt = StoredCheckinPrompt(
                promptId = promptId,
                kind = "MORNING_WAKE_CHECKIN",
                date = todayStr,
                slotIndex = 0,
                scheduledAtUtc = now + POST_UNLOCK_DELAY_MS,
                title = "Good morning",
                subtitle = "Slept ~${h}h ${m}m · tap to log how you feel"
            )
            LifeOsCheckinScheduler.scheduleCheckinBroadcast(context, prompt)
        }
    }

    fun getLastSleepSummary(context: Context): Pair<Long, Long>? {
        val s = getLastSleepSummaryWithSource(context) ?: return null
        return Pair(s.first, s.second)
    }

    fun getLastSleepSummaryWithSource(context: Context): Triple<Long, Long, String>? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val start = prefs.getLong(KEY_LAST_SLEEP_START, 0L)
        val end = prefs.getLong(KEY_LAST_SLEEP_END, 0L)
        if (start <= 0L || end <= start) return null
        if (System.currentTimeMillis() - end > 18 * 3_600_000L) return null
        val rawSrc = prefs.getString(KEY_LAST_SLEEP_SOURCE, "passive_screen_heuristic") ?: "passive_screen_heuristic"
        val normalizedSrc = if (rawSrc.contains("sleep_api")) "ANDROID_SLEEP_API" else "PASSIVE_SCREEN_HEURISTIC"
        return Triple(start, end, normalizedSrc)
    }

    private fun postPassiveSignalAsync(
        context: Context,
        kind: String,
        sleepStartUtc: Long,
        wakeUtc: Long,
        confidence: Double,
        source: String
    ) {
        val appCtx = context.applicationContext
        ioExecutor.execute {
            val session = LifeOsSecureVault.getActiveSession(appCtx) ?: return@execute
            val baseUrl = LifeOsBackgroundSyncWorker.getApiBaseUrl(appCtx)
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$baseUrl/api/vitals/sleep/passive-signal").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    setRequestProperty("Authorization", "Bearer ${session.token}")
                    setRequestProperty("Content-Type", "application/json")
                }
                val payload = JSONObject().apply {
                    put("kind", kind)
                    put("sleepStartUtc", sleepStartUtc)
                    put("wakeUtc", wakeUtc)
                    put("confidence", confidence)
                    put("source", source)
                    put("timezone", TimeZone.getDefault().id)
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                    it.write(payload.toString())
                    it.flush()
                }
                val code = conn.responseCode
                Log.d(TAG, "POST passive-signal ($kind) -> HTTP $code")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to post passive sleep signal", e)
            } finally {
                conn?.disconnect()
            }
        }
    }
}
