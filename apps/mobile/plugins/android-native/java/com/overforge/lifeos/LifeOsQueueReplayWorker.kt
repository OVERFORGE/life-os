package com.overforge.lifeos

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.TimeZone

/**
 * WorkManager worker implementing Crash-Safe Two-Phase Leased Replay
 * backed by thread-safe CanonicalQueueStore.
 */
class LifeOsQueueReplayWorker(
    context: Context,
    params: WorkerParameters
) : CoroutineWorker(context, params) {

    companion object {
        private const val TAG = "LifeOsQueueReplayWorker"
        const val WORK_NAME = "LifeOsQueueReplayWorker"
        const val PREFS_NAME = GlanceWidgetProvider.PREFS_NAME
        const val LEASE_DURATION_MS = 30000L

        fun scheduleReplay(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val workRequest = OneTimeWorkRequestBuilder<LifeOsQueueReplayWorker>()
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context).enqueueUniqueWork(
                WORK_NAME,
                ExistingWorkPolicy.KEEP,
                workRequest
            )
            if (BuildConfig.DEBUG) {
                Log.d(TAG, "Replay worker scheduled with ExistingWorkPolicy.KEEP")
            }
        }
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        if (!isNetworkConnected(context)) {
            return Result.retry()
        }

        val session = LifeOsSecureVault.getActiveSession(context)
        if (session == null || session.isExpired) {
            Log.w(TAG, "Active session unavailable/expired; halting queue replay.")
            return Result.failure()
        }

        val (_, queue) = CanonicalQueueStore.readQueueRawAndArray(context)
        if (queue.length() == 0) {
            return Result.success()
        }

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        var baseUrl = prefs.getString("api_base_url", WidgetActionReceiver.DEFAULT_API_URL)
            ?: WidgetActionReceiver.DEFAULT_API_URL
        if (baseUrl.contains("10.0.2.2") || baseUrl.contains("localhost")) {
            baseUrl = WidgetActionReceiver.DEFAULT_API_URL
        }
        val dispatchUrl = if (baseUrl.endsWith("/api")) "$baseUrl/kernel/dispatch" else "$baseUrl/api/kernel/dispatch"

        val now = System.currentTimeMillis()
        val removeKeys = mutableSetOf<String>()
        val releaseKeys = mutableSetOf<String>()
        var hasNetworkFailure = false
        var authExpired = false
        var latestReprojectionJson: String? = null

        var i = 0
        while (i < queue.length()) {
            val item = queue.getJSONObject(i)
            val idempotencyKey = item.optString("idempotencyKey")
            val envelope = item.getJSONObject("envelope")
            val envelopeUserId = envelope.optString("userId", "")
            val leaseExpiresAtMs = item.optLong("leaseExpiresAtMs", 0L)
            val status = item.optString("status", "PENDING")

            // Enforce active user isolation on queued envelopes
            if (envelopeUserId.isNotEmpty() && envelopeUserId != session.userId) {
                removeKeys.add(idempotencyKey)
                i++
                continue
            }

            if (status == "DISPATCHING" && leaseExpiresAtMs > now) {
                i++
                continue
            }

            // Phase 1: Claim Lease
            item.put("status", "DISPATCHING")
            item.put("leaseExpiresAtMs", now + LEASE_DURATION_MS)
            CanonicalQueueStore.writeLeaseSnapshot(context, queue)

            // Phase 2: Dispatch to Kernel
            var haltAndPreserveTail = false
            try {
                val response = executeHttpRequest(dispatchUrl, session.token, envelope)

                if (response.httpCode in 200..299) {
                    if (!response.reprojectionJson.isNullOrEmpty()) {
                        latestReprojectionJson = response.reprojectionJson
                    }
                    removeKeys.add(idempotencyKey)
                    if (BuildConfig.DEBUG) {
                        Log.d(TAG, "Replayed $idempotencyKey -> ${response.outcome}")
                    }
                } else if (response.httpCode == 401 || response.httpCode == 403) {
                    Log.w(TAG, "Auth expired during replay (HTTP ${response.httpCode}); clearing session.")
                    authExpired = true
                    haltAndPreserveTail = true
                } else if (response.httpCode in 400..499 && response.httpCode != 408 && response.httpCode != 429) {
                    Log.w(TAG, "Dropping terminal client-rejected queued item HTTP ${response.httpCode}")
                    removeKeys.add(idempotencyKey)
                } else {
                    Log.w(TAG, "Transient HTTP ${response.httpCode}; preserving queue for retry.")
                    hasNetworkFailure = true
                    haltAndPreserveTail = true
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Network exception during queue replay: ${t.message}")
                hasNetworkFailure = true
                haltAndPreserveTail = true
            }

            if (haltAndPreserveTail) {
                for (j in i until queue.length()) {
                    val tailItem = queue.getJSONObject(j)
                    releaseKeys.add(tailItem.optString("idempotencyKey"))
                }
                break
            }

            i++
        }

        if (authExpired) {
            LifeOsSecureVault.clearSession(context)
            CanonicalQueueStore.clearAll(context)
            prefs.edit()
                .remove("auth_token")
                .remove("auth_user_id")
                .remove("auth_expires_at_ms")
                .commit()
            return Result.failure()
        }

        CanonicalQueueStore.commitReplayResult(context, removeKeys, releaseKeys)

        if (!latestReprojectionJson.isNullOrEmpty()) {
            WidgetActionReceiver.applyReprojectionOrClear(context, latestReprojectionJson)
        } else {
            val updateIntent = Intent(context, GlanceWidgetProvider::class.java).apply {
                action = GlanceWidgetProvider.ACTION_WIDGET_UPDATE
            }
            context.sendBroadcast(updateIntent)
        }

        return if (hasNetworkFailure) Result.retry() else Result.success()
    }

    private fun isNetworkConnected(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private data class ReplayResponse(
        val httpCode: Int,
        val outcome: String,
        val reprojectionJson: String?
    )

    private fun executeHttpRequest(urlStr: String, token: String, payload: JSONObject): ReplayResponse {
        var conn: HttpURLConnection? = null
        try {
            val url = URL(urlStr)
            conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 4500
            conn.readTimeout = 4500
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

            var outcome = "EXECUTE_COMMITTED"
            var reprojection: String? = null

            if (isSuccess && responseBody.isNotEmpty()) {
                val rootJson = JSONObject(responseBody)
                val json = if (rootJson.has("data")) rootJson.getJSONObject("data") else rootJson
                outcome = json.optString("outcome", "EXECUTE_COMMITTED")
                reprojection = json.optJSONObject("reprojection")?.toString()
            }

            return ReplayResponse(httpCode, outcome, reprojection)
        } finally {
            conn?.disconnect()
        }
    }
}
