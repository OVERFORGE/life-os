package com.overforge.lifeos

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * Lightweight pure-Kotlin floating popup Activity for answering LifeOS check-ins
 * directly over any app without cold-booting or opening the main React Native app.
 */
class LifeOsCheckinPopupActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private var promptId: String = ""
    private var kind: String = "ENERGY_STRESS_PULSE"
    private var dateStr: String = ""
    private var slotIndex: Int = 0
    private var promptTitle: String = "Check-in"
    private var taskId: String = ""
    private var occurrenceId: String = ""

    private var energyVal = 3
    private var stressVal = 2
    private var moodVal = 3
    private var sleepQualityVal = 3

    companion object {
        private val SLEEP_QUALITY_OPTIONS = listOf(1 to "Rough", 2 to "Light", 3 to "Okay", 4 to "Good", 5 to "Deep")
        private val ENERGY_OPTIONS = listOf(1 to "Drained", 2 to "Low", 3 to "Steady", 4 to "Sharp", 5 to "Peak")
        private val STRESS_OPTIONS = listOf(1 to "Calm", 2 to "Easy", 3 to "Tense", 4 to "Heavy", 5 to "Maxed")
        private val MOOD_OPTIONS = listOf(1 to "Low", 2 to "Flat", 3 to "Okay", 4 to "Good", 5 to "Great")
    }

    private val closeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val targetId = intent?.getStringExtra("promptId") ?: ""
            if (targetId.isEmpty() || targetId == promptId) {
                finish()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        readExtras(intent)

        val filter = IntentFilter(LifeOsCheckinScheduler.ACTION_CLOSE_CHECKIN_POPUP)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(closeReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(closeReceiver, filter)
        }

        renderPopup()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        if (intent != null) {
            readExtras(intent)
            renderPopup()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        try {
            unregisterReceiver(closeReceiver)
        } catch (_: Exception) {}
    }

    private fun readExtras(i: Intent?) {
        promptId = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_PROMPT_ID) ?: ""
        kind = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_KIND) ?: "ENERGY_STRESS_PULSE"
        dateStr = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_DATE) ?: ""
        slotIndex = i?.getIntExtra(LifeOsCheckinReceiver.EXTRA_SLOT_INDEX, 0) ?: 0
        promptTitle = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_TITLE) ?: "LifeOS Check-In"
        taskId = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_TASK_ID) ?: ""
        occurrenceId = i?.getStringExtra(LifeOsCheckinReceiver.EXTRA_OCCURRENCE_ID) ?: ""
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun renderPopup() {
        val backdrop = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#99000000"))
            setOnClickListener { finish() }
        }

        val cardBg = GradientDrawable().apply {
            setColor(Color.parseColor("#141417"))
            cornerRadius = dp(22).toFloat()
            setStroke(dp(1), Color.parseColor("#26262E"))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            setPadding(dp(20), dp(20), dp(20), dp(20))
            setOnClickListener { /* consume tap */ }
        }

        val badge = TextView(this).apply {
            text = when (kind) {
                "MORNING_WAKE_CHECKIN" -> "MORNING WAKE"
                "EOD_REFLECTION" -> "WIND DOWN"
                "TASK_START_PROMPT" -> "UP NEXT"
                else -> "ENERGY PULSE"
            }
            setTextColor(Color.parseColor("#D98B2B"))
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
        }
        card.addView(badge)

        val titleTv = TextView(this).apply {
            text = promptTitle
            setTextColor(Color.parseColor("#F5E6C8"))
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(4), 0, dp(12))
        }
        card.addView(titleTv)

        when (kind) {
            "MORNING_WAKE_CHECKIN" -> {
                val sleepSummary = LifeOsSleepDetector.getLastSleepSummary(this)
                val autoNote = if (sleepSummary != null) {
                    val hrs = ((sleepSummary.second - sleepSummary.first) / 3_600_000.0).coerceIn(1.0, 14.0)
                    val h = hrs.toInt()
                    val m = ((hrs - h) * 60).toInt()
                    "Slept ~${h}h ${m}m · calculated automatically"
                } else {
                    "Sleep duration is calculated automatically from your rest window"
                }
                val noteTv = TextView(this).apply {
                    text = autoNote
                    setTextColor(Color.parseColor("#8A8A93"))
                    textSize = 12f
                    setPadding(0, 0, 0, dp(12))
                }
                card.addView(noteTv)
                card.addView(buildScaleRow("Sleep Quality", SLEEP_QUALITY_OPTIONS, sleepQualityVal) { sleepQualityVal = it })
                card.addView(buildScaleRow("Morning Energy", ENERGY_OPTIONS, energyVal) { energyVal = it })
                card.addView(buildActionRow("Log Morning", "Dismiss") { submitMorning() })
            }
            "EOD_REFLECTION" -> {
                card.addView(buildScaleRow("Day Mood", MOOD_OPTIONS, moodVal) { moodVal = it })
                card.addView(buildScaleRow("Stress / Strain", STRESS_OPTIONS, stressVal) { stressVal = it })
                card.addView(buildScaleRow("Evening Energy", ENERGY_OPTIONS, energyVal) { energyVal = it })
                card.addView(buildActionRow("Wind Down", "Later") { submitEod() })
            }
            "TASK_START_PROMPT" -> {
                val hint = TextView(this).apply {
                    text = "Ready to start this block?"
                    setTextColor(Color.parseColor("#9A9AA2"))
                    textSize = 13f
                    setPadding(0, 0, 0, dp(14))
                }
                card.addView(hint)
                card.addView(buildActionRow("Start Now", "Defer 15m", onPrimary = { submitTask("start_execution") }, onSecondary = { submitTask("defer_execution", 15) }))
            }
            "TASK_END_CHECKIN" -> {
                val hint = TextView(this).apply {
                    text = "Time's up on this block — done or need more time?"
                    setTextColor(Color.parseColor("#9A9AA2"))
                    textSize = 13f
                    setPadding(0, 0, 0, dp(12))
                }
                card.addView(hint)
                card.addView(buildActionRow("Done", "+15m", onPrimary = { submitTask("complete_task") }, onSecondary = { submitTask("defer_execution", 15) }))
            }
            else -> {
                card.addView(buildScaleRow("Energy", ENERGY_OPTIONS, energyVal) { energyVal = it })
                card.addView(buildScaleRow("Stress", STRESS_OPTIONS, stressVal) { stressVal = it })
                card.addView(buildActionRow("Log Pulse", "Snooze 15m", onPrimary = { submitPulse("complete") }, onSecondary = { submitPulse("snooze") }))
            }
        }

        val lp = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.BOTTOM
            setMargins(dp(16), dp(16), dp(16), dp(32))
        }
        backdrop.addView(card, lp)
        setContentView(backdrop)
    }

    private fun buildScaleRow(labelText: String, options: List<Pair<Int, String>>, initial: Int, onChange: (Int) -> Unit): View {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, 0, dp(12))
        }
        val lbl = TextView(this).apply {
            text = labelText
            setTextColor(Color.parseColor("#A8A69F"))
            textSize = 11f
            setPadding(0, 0, 0, dp(6))
        }
        wrap.addView(lbl)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val buttons = mutableListOf<Pair<Int, TextView>>()
        var current = initial
        fun refresh() {
            buttons.forEach { (value, tv) ->
                val active = value == current
                val bg = GradientDrawable().apply {
                    setColor(Color.parseColor(if (active) "#2C2115" else "#1D1D22"))
                    cornerRadius = dp(10).toFloat()
                    setStroke(dp(1), Color.parseColor(if (active) "#D98B2B" else "#2A2A32"))
                }
                tv.background = bg
                tv.setTextColor(Color.parseColor(if (active) "#F5E6C8" else "#B7B5AE"))
                tv.typeface = if (active) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            }
        }
        options.forEachIndexed { idx, (value, label) ->
            val tv = TextView(this).apply {
                text = label
                textSize = 11.5f
                maxLines = 1
                gravity = Gravity.CENTER
                setPadding(dp(4), dp(10), dp(4), dp(10))
                val p = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                if (idx < options.size - 1) p.marginEnd = dp(5)
                layoutParams = p
                setOnClickListener {
                    current = value
                    onChange(value)
                    refresh()
                }
            }
            buttons.add(value to tv)
            btnRow.addView(tv)
        }
        refresh()
        wrap.addView(btnRow)
        return wrap
    }

    private fun buildActionRow(
        primaryText: String,
        secondaryText: String,
        onSecondary: (() -> Unit)? = null,
        onPrimary: () -> Unit
    ): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(6), 0, 0)
        }
        val secBg = GradientDrawable().apply {
            setColor(Color.parseColor("#232329"))
            cornerRadius = dp(12).toFloat()
        }
        val secBtn = TextView(this).apply {
            text = secondaryText
            setTextColor(Color.parseColor("#C7C5BE"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = secBg
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                if (onSecondary != null) onSecondary() else finish()
            }
        }
        val priBg = GradientDrawable().apply {
            setColor(Color.parseColor("#D98B2B"))
            cornerRadius = dp(12).toFloat()
        }
        val priBtn = TextView(this).apply {
            text = primaryText
            setTextColor(Color.parseColor("#111113"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = priBg
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.4f)
            setOnClickListener { onPrimary() }
        }
        row.addView(secBtn)
        row.addView(priBtn)
        return row
    }

    private fun submitPulse(action: String) {
        val body = JSONObject().apply {
            put("date", dateStr)
            put("slotIndex", slotIndex)
            put("action", action)
            if (action == "complete") {
                put("energy", energyVal)
                put("strain", stressVal)
            } else if (action == "snooze") {
                put("snoozeMinutes", 15)
            }
        }
        postToApi("/checkins/respond", body, dismissOnSuccess = action != "snooze")
    }

    private fun submitMorning() {
        val sleepSummary = LifeOsSleepDetector.getLastSleepSummaryWithSource(this)
        val body = JSONObject().apply {
            put("date", dateStr)
            put("slotIndex", 0)
            put("morningEnergy", energyVal)
            put("sleepQuality", sleepQualityVal)
            put("timezone", TimeZone.getDefault().id)
            if (sleepSummary != null) {
                val hrs = ((sleepSummary.second - sleepSummary.first) / 3_600_000.0).coerceIn(1.0, 14.0)
                put("sleepHours", Math.round(hrs * 100.0) / 100.0)
                put("sleepStartUtc", sleepSummary.first)
                // Always tag passive phone heuristics honestly so server-side SleepArbitrator
                // lets explicit "going to sleep" / alarm windows override them!
                put("sleepSource", sleepSummary.third)
            }
        }
        postToApi("/daily-session/wake", body, dismissOnSuccess = true)
    }

    private fun submitEod() {
        val body = JSONObject().apply {
            put("date", dateStr)
            put("fromPrompt", true)
            put("eodMood", moodVal)
            put("eodStrain", stressVal)
            put("eodEnergy", energyVal)
        }
        postToApi("/daily-session/sleep", body, dismissOnSuccess = true)
    }

    private fun submitTask(actionType: String, extendMinutes: Int = 15) {
        val entityId = if (occurrenceId.isNotEmpty()) occurrenceId else taskId
        val nowMs = System.currentTimeMillis()
        val bucket = nowMs / 10_000L
        val payloadObj = JSONObject().apply {
            if (actionType == "defer_execution") {
                put("deferMinutes", extendMinutes)
                put("mode", if (kind == "TASK_END_CHECKIN") "extend" else "defer")
            } else if (actionType == "complete_task") {
                put("endedAtMs", nowMs)
            } else {
                put("startedAtMs", nowMs)
            }
        }
        val body = JSONObject().apply {
            put("sourceSurface", "ANDROID_CHECKIN_POPUP")
            put("actionType", actionType)
            put("entityId", entityId)
            put("timestampMs", nowMs)
            put("idempotencyKey", "idemp_mob_${actionType}_${entityId}_${bucket}")
            put("observedProjectionVersion", 1)
            put("clientSessionToken", "android_popup")
            put("payload", payloadObj)
        }
        postToApi("/kernel/dispatch", body, dismissOnSuccess = true)
    }

    private fun postToApi(path: String, payload: JSONObject, dismissOnSuccess: Boolean) {
        executor.execute {
            try {
                val session = LifeOsSecureVault.getActiveSession(applicationContext)
                if (session == null || session.isExpired) {
                    runOnUiThread {
                        Toast.makeText(this, "Sign in to LifeOS first", Toast.LENGTH_SHORT).show()
                        finish()
                    }
                    return@execute
                }
                val prefs = getSharedPreferences(GlanceWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
                val baseUrl = (prefs.getString("api_base_url", WidgetActionReceiver.DEFAULT_API_URL)
                    ?: WidgetActionReceiver.DEFAULT_API_URL).trimEnd('/')

                val conn = (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer ${session.token}")
                    setRequestProperty("x-timezone", TimeZone.getDefault().id)
                    setRequestProperty("x-client-surface", "android_popup")
                }
                OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use {
                    it.write(payload.toString())
                }
                val code = conn.responseCode
                val respText = try {
                    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                    stream?.let { BufferedReader(InputStreamReader(it)).readText() } ?: "{}"
                } catch (_: Exception) {
                    "{}"
                }
                conn.disconnect()

                val alreadyResolved = try {
                    JSONObject(respText).optBoolean("alreadyResolved", false)
                } catch (_: Exception) {
                    false
                }

                runOnUiThread {
                    if (alreadyResolved) {
                        Toast.makeText(this, "Already logged from your other device", Toast.LENGTH_SHORT).show()
                    }
                    if (dismissOnSuccess || alreadyResolved) {
                        LifeOsCheckinScheduler.dismissPrompt(applicationContext, promptId)
                    }
                    finish()
                }
            } catch (_: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "Could not sync check-in right now", Toast.LENGTH_SHORT).show()
                    finish()
                }
            }
        }
    }
}

