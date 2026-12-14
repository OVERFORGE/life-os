package com.overforge.lifeos

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.widget.RemoteViews
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Canonical Headless Action Ingress for LifeOS Android Ambient Widget.
 */
class WidgetActionReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "WidgetActionReceiver"
        const val ACTION_HEADLESS_DISPATCH = "com.overforge.lifeos.ACTION_HEADLESS_DISPATCH"
        const val PREFS_NAME = GlanceWidgetProvider.PREFS_NAME
        const val DEFAULT_API_URL = "https://life-os-gamma-ten.vercel.app/api"

        private val executor = Executors.newSingleThreadExecutor()

        private fun optNonNullString(obj: JSONObject, key: String, fallback: String = ""): String {
            if (obj.isNull(key)) return fallback
            val v = obj.optString(key, fallback)
            return if (v.isEmpty() || v == "null") fallback else v
        }

        fun computeCanonicalIdempotencyKey(
            userId: String,
            actionType: String,
            entityId: String,
            seed: String
        ): String {
            val raw = "${userId.trim()}:${actionType.trim()}:${entityId.trim()}:${seed.trim()}"
            val digest = MessageDigest.getInstance("SHA-256")
            val hashBytes = digest.digest(raw.toByteArray(StandardCharsets.UTF_8))
            return hashBytes.joinToString("") { "%02x".format(it) }
        }

        fun applyReprojectionOrClear(context: Context, reprojectionJson: String?) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val editor = prefs.edit()

            if (!reprojectionJson.isNullOrEmpty()) {
                try {
                    val rep = JSONObject(reprojectionJson)
                    val active = rep.optJSONObject("activeExecution")
                    val upcoming = rep.optJSONObject("upcomingCommitment")
                    val intervention = rep.optJSONObject("pendingIntervention")
                    val activeStatus = active?.let { optNonNullString(it, "status") } ?: ""
                    val version = rep.optInt("projectionVersion", prefs.getInt("projection_version", 1))
                    editor.putInt("projection_version", version)

                    when {
                        active != null && activeStatus == "ACTIVE" -> {
                            val durationMins = active.optInt("plannedDurationMinutes", 30)
                            val activeEntity = optNonNullString(active, "occurrenceId", optNonNullString(active, "taskId"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "ACTIVE")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "ACTIVE")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, optNonNullString(active, "title", "Active Task"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "Target: ${durationMins}m • Tap when done")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "ACTIVE")
                            editor.putLong(LifeOsWidgetBridgeModule.KEY_ACTIVE_STARTED_AT_MS, active.optLong("startedAtMs", System.currentTimeMillis()))
                            editor.putInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_PLANNED_MINS, durationMins)
                            editor.putInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_ELAPSED_SECS, active.optInt("elapsedSeconds", 0))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, activeEntity)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED, optNonNullString(active, "idempotencySeed"))
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, false)
                        }
                        active != null && activeStatus == "PAUSED" -> {
                            val durationMins = active.optInt("plannedDurationMinutes", 30)
                            val activeEntity = optNonNullString(active, "occurrenceId", optNonNullString(active, "taskId"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "PAUSED")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "PAUSED")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, optNonNullString(active, "title", "Paused Task"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "Paused • Tap Resume")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "PAUSED")
                            editor.putLong(LifeOsWidgetBridgeModule.KEY_ACTIVE_STARTED_AT_MS, active.optLong("startedAtMs", System.currentTimeMillis()))
                            editor.putInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_PLANNED_MINS, durationMins)
                            editor.putInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_ELAPSED_SECS, active.optInt("elapsedSeconds", 0))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, activeEntity)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED, optNonNullString(active, "idempotencySeed"))
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, true)
                        }
                        active != null && activeStatus == "PROPOSAL_PENDING" -> {
                            val activeEntity = optNonNullString(active, "occurrenceId", optNonNullString(active, "taskId"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "PROPOSAL")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "PROPOSAL")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, optNonNullString(active, "title", "Ready to start?"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "Ready to start?")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "PROPOSAL")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, activeEntity)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED, optNonNullString(active, "idempotencySeed"))
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
                        }
                        intervention != null -> {
                            val intEntity = optNonNullString(intervention, "entityId", optNonNullString(intervention, "interventionId"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "PROPOSAL")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "ATTENTION")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, optNonNullString(intervention, "headline", "Needs your attention"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, optNonNullString(intervention, "primaryActionLabel", "Tap to respond"))
                            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "ATTENTION")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, intEntity)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED, optNonNullString(intervention, "interventionId", intEntity))
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
                        }
                        upcoming != null -> {
                            val upcomingId = optNonNullString(upcoming, "commitmentId")
                            val upcomingStarts = upcoming.optLong("startsAtMs", 0L)
                            val mins = upcoming.optInt("minutesUntilStart", 0)
                            val upTitle = optNonNullString(upcoming, "title", "Upcoming Task")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "UPCOMING")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "UPCOMING")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, upTitle)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "${optNonNullString(upcoming, "category", "Focus")} • Scheduled focus block")
                            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, if (mins <= 0) "STARTING NOW" else "IN ${mins}M")
                            editor.putLong(LifeOsWidgetBridgeModule.KEY_NEXT_START_MS, upcomingStarts)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_NEXT_TITLE, upTitle)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_UPCOMING_ENTITY_ID, upcomingId)
                            editor.putLong(LifeOsWidgetBridgeModule.KEY_UPCOMING_STARTS_AT_MS, upcomingStarts)
                            editor.putString(LifeOsWidgetBridgeModule.KEY_UPCOMING_IDEMPOTENCY_SEED, upcomingId)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, true)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
                            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, true)
                        }
                        else -> applySafeClear(editor)
                    }
                } catch (t: Throwable) {
                    Log.e(TAG, "Failed to parse reprojection payload; applying CLEAR", t)
                    applySafeClear(editor)
                }
            } else {
                applySafeClear(editor)
            }

            editor.putLong(LifeOsWidgetBridgeModule.KEY_UPDATED_AT_MS, System.currentTimeMillis())
            editor.commit()

            val updateIntent = Intent(context, GlanceWidgetProvider::class.java).apply {
                action = GlanceWidgetProvider.ACTION_WIDGET_UPDATE
            }
            context.sendBroadcast(updateIntent)
        }

        private fun applySafeClear(editor: android.content.SharedPreferences.Editor) {
            editor.putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "CLEAR")
            editor.putString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "CALM")
            editor.putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, "You're clear.")
            editor.putString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "")
            editor.putString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "CLEAR")
            editor.remove(LifeOsWidgetBridgeModule.KEY_NEXT_START_MS)
            editor.remove(LifeOsWidgetBridgeModule.KEY_NEXT_TITLE)
            editor.remove(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID)
            editor.remove(LifeOsWidgetBridgeModule.KEY_ACTIVE_STARTED_AT_MS)
            editor.remove(LifeOsWidgetBridgeModule.KEY_ACTIVE_PLANNED_MINS)
            editor.remove(LifeOsWidgetBridgeModule.KEY_ACTIVE_ELAPSED_SECS)
            editor.remove(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED)
            editor.remove(LifeOsWidgetBridgeModule.KEY_UPCOMING_ENTITY_ID)
            editor.remove(LifeOsWidgetBridgeModule.KEY_UPCOMING_STARTS_AT_MS)
            editor.remove(LifeOsWidgetBridgeModule.KEY_UPCOMING_IDEMPOTENCY_SEED)
            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, false)
            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, false)
            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
            editor.putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, false)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_HEADLESS_DISPATCH) return

        val rawActionType = intent.getStringExtra("action_type") ?: return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val currentDisplayState = prefs.getString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "CLEAR") ?: "CLEAR"
        val actionType = if (rawActionType == "start_execution" && currentDisplayState == "PAUSED") {
            "resume_execution"
        } else {
            rawActionType
        }
        val entityId = intent.getStringExtra("entity_id") ?: ""
        val seed = intent.getStringExtra("idempotency_seed") ?: entityId

        if (BuildConfig.DEBUG) {
            Log.d(TAG, "Headless action triggered: $actionType for entity: $entityId")
        }

        renderProvisionalState(context, actionType)

        val pendingResult = goAsync()
        val isFinished = java.util.concurrent.atomic.AtomicBoolean(false)
        fun finishSafely() {
            if (isFinished.compareAndSet(false, true)) {
                try {
                    pendingResult.finish()
                } catch (t: Throwable) {
                    Log.e(TAG, "Error finishing pendingResult", t)
                }
            }
        }

        val mainHandler = Handler(Looper.getMainLooper())
        val isCompleted = java.util.concurrent.atomic.AtomicBoolean(false)

        val watchdogRunnable = Runnable {
            if (!isCompleted.get()) {
                Log.w(TAG, "Watchdog timer expired (6000ms) for action: $actionType")
                renderTruthfulState(context, "Offline • Queued", "#88888E")
            }
        }
        mainHandler.postDelayed(watchdogRunnable, 6000)

        executor.execute {
            var pendingIdempotencyKey: String? = null
            var pendingEnvelope: JSONObject? = null
            try {
                val session = LifeOsSecureVault.getActiveSession(context)
                val userId = session?.takeIf { !it.isExpired }?.userId
                val token = session?.takeIf { !it.isExpired }?.token

                if (userId.isNullOrEmpty() || token.isNullOrEmpty()) {
                    prefs.edit()
                        .remove("auth_token")
                        .remove("auth_user_id")
                        .remove("auth_expires_at_ms")
                        .commit()
                    mainHandler.removeCallbacks(watchdogRunnable)
                    isCompleted.set(true)
                    renderTruthfulState(context, "Session Expired • Tap to sign in", "#D98B2B")
                    return@execute
                }

                val effectiveSeed = if (actionType == "defer_execution") {
                    val seq = prefs.getInt("defer_action_seq", 0) + 1
                    prefs.edit().putInt("defer_action_seq", seq).apply()
                    "${seed}_defer_$seq"
                } else {
                    seed
                }
                val idempotencyKey = computeCanonicalIdempotencyKey(userId, actionType, entityId, effectiveSeed)
                pendingIdempotencyKey = idempotencyKey
                val actionId = UUID.randomUUID().toString()
                val observedVersion = prefs.getInt("projection_version", 1)

                val actionPayload = JSONObject().apply {
                    when (actionType) {
                        "defer_execution" -> {
                            put("deferMinutes", 15)
                            put("reason", "Extended 15m from Android widget")
                        }
                        "pause_execution" -> put("pausedAtMs", System.currentTimeMillis())
                        "resume_execution" -> put("resumedAtMs", System.currentTimeMillis())
                        "start_execution" -> put("startedAtMs", System.currentTimeMillis())
                        "complete_task" -> put("completedAtMs", System.currentTimeMillis())
                    }
                }

                val envelope = JSONObject().apply {
                    put("envelopeVersion", 1)
                    put("actionId", actionId)
                    put("idempotencyKey", idempotencyKey)
                    put("sourceSurface", "ANDROID_WIDGET")
                    put("actionType", actionType)
                    put("entityId", entityId)
                    put("userId", userId)
                    put("timestampMs", System.currentTimeMillis())
                    put("observedProjectionVersion", observedVersion)
                    put("payload", actionPayload)
                }
                pendingEnvelope = envelope

                if (!isNetworkAvailable(context)) {
                    if (CanonicalQueueStore.enqueueIfAbsent(context, idempotencyKey, envelope)) {
                        LifeOsQueueReplayWorker.scheduleReplay(context)
                    }
                    mainHandler.removeCallbacks(watchdogRunnable)
                    isCompleted.set(true)
                    renderTruthfulState(context, "Offline • Queued", "#88888E")
                    return@execute
                }

                var baseUrl = prefs.getString("api_base_url", DEFAULT_API_URL) ?: DEFAULT_API_URL
                if (baseUrl.contains("10.0.2.2") || baseUrl.contains("localhost")) {
                    baseUrl = DEFAULT_API_URL
                }
                val dispatchUrl = if (baseUrl.endsWith("/api")) "$baseUrl/kernel/dispatch" else "$baseUrl/api/kernel/dispatch"

                val result = executeDispatch(dispatchUrl, token, envelope)
                mainHandler.removeCallbacks(watchdogRunnable)
                isCompleted.set(true)

                when {
                    result.httpCode == 200 -> {
                        when (result.outcome) {
                            "EXECUTE_COMMITTED", "EXECUTE_WITH_UNDO", "REJECTED_IDEMPOTENT_DUPLICATE" -> {
                                applyReprojectionOrClear(context, result.reprojectionJson)
                            }
                            "RECONCILIATION_REQUIRED" -> {
                                if (!result.reprojectionJson.isNullOrEmpty()) {
                                    applyReprojectionOrClear(context, result.reprojectionJson)
                                } else {
                                    renderTruthfulState(context, "Syncing latest state", "#88888E")
                                }
                            }
                            "REJECTED_STALE" -> renderTruthfulState(context, "Task already modified", "#88888E")
                            "CONFIRMATION_REQUIRED" -> renderTruthfulState(context, "Confirmation needed in Aven", "#D98B2B")
                            else -> renderTruthfulState(context, "Action processed", "#88888E")
                        }
                    }
                    result.httpCode == 401 || result.httpCode == 403 -> {
                        LifeOsSecureVault.clearSession(context)
                        CanonicalQueueStore.clearAll(context)
                        prefs.edit()
                            .remove("auth_token")
                            .remove("auth_user_id")
                            .remove("auth_expires_at_ms")
                            .commit()
                        renderTruthfulState(context, "Session Expired • Tap to sign in", "#D98B2B")
                    }
                    result.httpCode in 400..499 && result.httpCode != 408 && result.httpCode != 429 -> {
                        renderTruthfulState(context, "Action unavailable", "#88888E")
                    }
                    else -> {
                        if (CanonicalQueueStore.enqueueIfAbsent(context, idempotencyKey, envelope)) {
                            LifeOsQueueReplayWorker.scheduleReplay(context)
                        }
                        renderTruthfulState(context, "Offline • Queued", "#88888E")
                    }
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Unhandled exception during headless action dispatch", t)
                mainHandler.removeCallbacks(watchdogRunnable)
                isCompleted.set(true)
                if (pendingIdempotencyKey != null && pendingEnvelope != null) {
                    if (CanonicalQueueStore.enqueueIfAbsent(context, pendingIdempotencyKey, pendingEnvelope)) {
                        LifeOsQueueReplayWorker.scheduleReplay(context)
                    }
                }
                renderTruthfulState(context, "Offline • Queued", "#88888E")
            } finally {
                finishSafely()
            }
        }
    }

    private fun renderProvisionalState(context: Context, actionType: String) {
        try {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val thisWidget = ComponentName(context, GlanceWidgetProvider::class.java)
            val allIds = appWidgetManager.getAppWidgetIds(thisWidget)
            val views = RemoteViews(context.packageName, R.layout.widget_glance_layout)

            val pendingText = when (actionType) {
                "start_execution" -> "Starting…"
                "resume_execution" -> "Resuming…"
                "complete_task" -> "Completing…"
                "pause_execution" -> "Pausing…"
                "defer_execution" -> "Extending…"
                else -> "Updating…"
            }

            views.setTextViewText(R.id.widget_active_title, pendingText)
            views.setTextViewText(R.id.widget_upcoming_title, pendingText)
            views.setTextViewText(R.id.widget_proposal_title, pendingText)
            views.setTextViewText(R.id.txt_action_done, pendingText)
            views.setTextViewText(R.id.txt_action_start, pendingText)

            for (id in allIds) {
                appWidgetManager.partiallyUpdateAppWidget(id, views)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Error rendering provisional state", t)
        }
    }

    private fun renderTruthfulState(context: Context, statusMessage: String, @Suppress("UNUSED_PARAMETER") badgeColorHex: String) {
        try {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val thisWidget = ComponentName(context, GlanceWidgetProvider::class.java)
            val allIds = appWidgetManager.getAppWidgetIds(thisWidget)
            val views = RemoteViews(context.packageName, R.layout.widget_glance_layout)

            views.setTextViewText(R.id.widget_clear_title, statusMessage)
            views.setTextViewText(R.id.widget_active_title, statusMessage)
            views.setTextViewText(R.id.widget_upcoming_title, statusMessage)
            views.setTextViewText(R.id.widget_proposal_title, statusMessage)

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val isPaused = prefs.getString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "CLEAR") == "PAUSED"
            views.setTextViewText(R.id.txt_action_start, if (isPaused) "Resume" else "Start")
            views.setTextViewText(R.id.txt_action_done, "Done")

            for (id in allIds) {
                appWidgetManager.partiallyUpdateAppWidget(id, views)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Error rendering truthful status state", t)
        }
    }

    private fun isNetworkAvailable(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private data class DispatchResult(
        val httpCode: Int,
        val outcome: String,
        val reprojectionJson: String?,
        val errorMessage: String?
    )

    private fun executeDispatch(urlStr: String, token: String, payload: JSONObject): DispatchResult {
        var conn: HttpURLConnection? = null
        try {
            val url = URL(urlStr)
            conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 2500
            conn.readTimeout = 2500
            conn.doOutput = true
            conn.doInput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("x-timezone", TimeZone.getDefault().id ?: "UTC")

            val os = OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8)
            os.write(payload.toString())
            os.flush()
            os.close()

            val httpCode = conn.responseCode
            val isSuccess = httpCode in 200..299
            val stream = if (isSuccess) conn.inputStream else conn.errorStream

            val responseBody = if (stream != null) {
                BufferedReader(InputStreamReader(stream, StandardCharsets.UTF_8)).use { reader ->
                    reader.readText()
                }
            } else ""

            if (BuildConfig.DEBUG) {
                Log.d(TAG, "Dispatch HTTP $httpCode")
            }

            if (isSuccess && responseBody.isNotEmpty()) {
                val rootJson = JSONObject(responseBody)
                val json = if (rootJson.has("data")) rootJson.getJSONObject("data") else rootJson
                val outcome = json.optString("outcome", "EXECUTE_COMMITTED")
                val reprojection = json.optJSONObject("reprojection")?.toString()
                val errorMsg = json.optString("errorMessage", "")
                return DispatchResult(httpCode, outcome, reprojection, errorMsg)
            }

            return DispatchResult(httpCode, "FAILED", null, "HTTP $httpCode")
        } catch (t: Throwable) {
            Log.e(TAG, "Network call failed during executeDispatch", t)
            return DispatchResult(-1, "NETWORK_ERROR", null, t.localizedMessage)
        } finally {
            conn?.disconnect()
        }
    }
}
