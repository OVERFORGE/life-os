package com.overforge.lifeos

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Native background worker that keeps Android AlarmManager alarms and check-in
 * schedules synced with the LifeOS server even when React Native is closed or killed.
 */
class LifeOsBackgroundSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    companion object {
        private const val TAG = "LifeOsBgSyncWorker"
        private const val PREFS_NAME = "lifeos_native_config"
        private const val KEY_API_BASE_URL = "api_base_url"
        const val DEFAULT_API_BASE_URL = "https://life-os-app.duckdns.org"
        private const val PERIODIC_WORK_NAME = "lifeos_periodic_bg_sync"
        private const val IMMEDIATE_WORK_NAME = "lifeos_immediate_bg_sync"
        const val INPUT_SYNC_TARGET = "sync_target"

        fun setApiBaseUrl(context: Context, url: String) {
            val cleaned = url.trim().trimEnd('/')
            if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_API_BASE_URL, cleaned)
                    .apply()
            }
        }

        fun getApiBaseUrl(context: Context): String {
            val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_API_BASE_URL, null)
            return if (!raw.isNullOrBlank()) raw.trimEnd('/') else DEFAULT_API_BASE_URL
        }

        fun enqueueImmediateSync(context: Context, target: String = "all") {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<LifeOsBackgroundSyncWorker>()
                .setConstraints(constraints)
                .setInputData(androidx.work.workDataOf(INPUT_SYNC_TARGET to target))
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniqueWork(IMMEDIATE_WORK_NAME, ExistingWorkPolicy.REPLACE, req)
        }

        fun ensurePeriodicSync(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val periodic = PeriodicWorkRequestBuilder<LifeOsBackgroundSyncWorker>(6, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork(PERIODIC_WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, periodic)
        }

        fun performSyncNow(context: Context, target: String = "all"): Boolean {
            val session = LifeOsSecureVault.getActiveSession(context) ?: return false
            val baseUrl = getApiBaseUrl(context)
            var ok = true

            if (target == "all" || target == "alarms") {
                try {
                    val body = httpGet("$baseUrl/api/alarms", session.token)
                    if (body != null) {
                        val root = JSONObject(body)
                        val data = root.optJSONObject("data") ?: root
                        val alarmsArr = data.optJSONArray("alarms")
                        if (alarmsArr != null) {
                            LifeOsAlarmScheduler.syncAlarms(context, alarmsArr.toString())
                        }
                    } else {
                        ok = false
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Background alarm sync failed", e)
                    ok = false
                }
            }

            if (target == "all" || target == "checkins") {
                try {
                    val body = httpGet("$baseUrl/api/checkins/schedule", session.token)
                    if (body != null) {
                        val root = JSONObject(body)
                        val data = root.optJSONObject("data") ?: root
                        LifeOsCheckinScheduler.syncFromServerPayload(context, data.toString())
                    } else {
                        ok = false
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Background checkin sync failed", e)
                    ok = false
                }
            }

            if (target == "all" || target == "surface") {
                try {
                    val body = httpGet("$baseUrl/api/surface/state", session.token)
                    if (body != null) {
                        val root = JSONObject(body)
                        val data = root.optJSONObject("data") ?: root
                        val prefs = context.getSharedPreferences(GlanceWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
                        val activeExec = data.optJSONObject("activeExecution")
                        val nextCommit = data.optJSONObject("nextCommitment")
                        val state = when {
                            activeExec != null && (activeExec.optString("status") == "ACTIVE" || activeExec.optString("status") == "IN_PROGRESS") -> "ACTIVE"
                            activeExec != null && activeExec.optString("status") == "PAUSED" -> "PAUSED"
                            activeExec != null && activeExec.optString("status") == "PROPOSAL_PENDING" -> "PROPOSAL"
                            nextCommit != null -> "UPCOMING"
                            else -> "CLEAR"
                        }
                        prefs.edit().apply {
                            putString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, state)
                            putString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, activeExec?.optString("title") ?: nextCommit?.optString("title") ?: "You're clear.")
                            putInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_PLANNED_MINS, activeExec?.optInt("plannedDurationMinutes", 0) ?: 0)
                            putLong(LifeOsWidgetBridgeModule.KEY_ACTIVE_STARTED_AT_MS, activeExec?.optLong("startedAtUtc", 0L) ?: 0L)
                            putString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, activeExec?.optString("occurrenceId") ?: activeExec?.optString("taskId") ?: "")
                            putString(LifeOsWidgetBridgeModule.KEY_NEXT_TITLE, nextCommit?.optString("title") ?: "")
                            putLong(LifeOsWidgetBridgeModule.KEY_NEXT_START_MS, nextCommit?.optLong("startUtc", 0L) ?: 0L)
                            putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, state == "PAUSED" || state == "PROPOSAL" || state == "UPCOMING")
                            putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, state == "ACTIVE" || state == "PAUSED")
                            putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, state == "ACTIVE")
                            putBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, state == "ACTIVE" || state == "PROPOSAL")
                            apply()
                        }
                        GlanceWidgetProvider.updateAllWidgets(context)
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Background surface widget sync failed", e)
                }
            }

            return ok
        }

        private fun httpGet(urlStr: String, bearerToken: String): String? {
            var conn: HttpURLConnection? = null
            return try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                    setRequestProperty("Accept", "application/json")
                }
                val code = conn.responseCode
                if (code !in 200..299) {
                    Log.w(TAG, "GET $urlStr returned HTTP $code")
                    return null
                }
                BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            } catch (e: Exception) {
                Log.w(TAG, "HTTP GET failed for $urlStr", e)
                null
            } finally {
                conn?.disconnect()
            }
        }
    }

    override fun doWork(): Result {
        val target = inputData.getString(INPUT_SYNC_TARGET) ?: "all"
        val success = performSyncNow(applicationContext, target)
        return if (success) Result.success() else Result.retry()
    }
}
