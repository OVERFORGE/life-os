package com.overforge.lifeos

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thread-safe synchronized store for canonical offline widget/notification actions.
 * Prevents read-modify-write races across BroadcastReceivers, WorkManager, and RN bridge.
 */
object CanonicalQueueStore {
    private const val TAG = "CanonicalQueueStore"
    private const val PREFS_NAME = GlanceWidgetProvider.PREFS_NAME
    const val KEY_CANONICAL_QUEUE = "canonical_pending_actions"
    const val KEY_CANONICAL_QUEUE_SHADOW = "canonical_pending_actions_shadow"
    private const val KEY_CANONICAL_QUEUE_QUARANTINE = "canonical_pending_actions_quarantine"

    @Synchronized
    fun enqueueIfAbsent(context: Context, idempotencyKey: String, envelope: JSONObject): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_CANONICAL_QUEUE, "[]") ?: "[]"
            val queue = parseOrRecover(context, raw)

            for (i in 0 until queue.length()) {
                val item = queue.optJSONObject(i) ?: continue
                if (item.optString("idempotencyKey") == idempotencyKey) {
                    if (BuildConfig.DEBUG) {
                        Log.d(TAG, "Skipping duplicate offline action $idempotencyKey")
                    }
                    return false
                }
            }

            val queueItem = JSONObject().apply {
                put("idempotencyKey", idempotencyKey)
                put("createdAtMs", System.currentTimeMillis())
                put("status", "PENDING")
                put("leaseExpiresAtMs", 0L)
                put("envelope", envelope)
            }

            prefs.edit().putString(KEY_CANONICAL_QUEUE_SHADOW, raw).commit()
            queue.put(queueItem)
            prefs.edit().putString(KEY_CANONICAL_QUEUE, queue.toString()).commit()
            true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to enqueue canonical offline action", t)
            false
        }
    }

    @Synchronized
    fun readQueueRawAndArray(context: Context): Pair<String, JSONArray> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CANONICAL_QUEUE, "[]") ?: "[]"
        val arr = parseOrRecover(context, raw)
        return raw to arr
    }

    @Synchronized
    fun writeQueue(context: Context, remainingItems: JSONArray, previousRaw: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(KEY_CANONICAL_QUEUE_SHADOW, previousRaw)
            .putString(KEY_CANONICAL_QUEUE, remainingItems.toString())
            .commit()
    }

    @Synchronized
    fun writeLeaseSnapshot(context: Context, queue: JSONArray) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_CANONICAL_QUEUE, queue.toString()).commit()
    }

    @Synchronized
    fun commitReplayResult(
        context: Context,
        removeIdempotencyKeys: Set<String>,
        releaseIdempotencyKeys: Set<String>
    ) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CANONICAL_QUEUE, "[]") ?: "[]"
        val current = parseOrRecover(context, raw)
        val next = JSONArray()

        for (i in 0 until current.length()) {
            val item = current.optJSONObject(i) ?: continue
            val key = item.optString("idempotencyKey", "")
            if (key in removeIdempotencyKeys) {
                continue
            }
            if (key in releaseIdempotencyKeys) {
                item.put("status", "PENDING")
                item.put("leaseExpiresAtMs", 0L)
            }
            next.put(item)
        }

        prefs.edit()
            .putString(KEY_CANONICAL_QUEUE_SHADOW, raw)
            .putString(KEY_CANONICAL_QUEUE, next.toString())
            .commit()
    }

    @Synchronized
    fun count(context: Context): Int {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CANONICAL_QUEUE, "[]") ?: "[]"
        return parseOrRecover(context, raw).length()
    }

    @Synchronized
    fun clearAll(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .remove(KEY_CANONICAL_QUEUE)
            .remove(KEY_CANONICAL_QUEUE_SHADOW)
            .commit()
    }

    private fun parseOrRecover(context: Context, raw: String): JSONArray {
        return try {
            JSONArray(raw)
        } catch (t: Throwable) {
            Log.e(TAG, "Primary offline queue corrupt; recovering from shadow backup", t)
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val shadowRaw = prefs.getString(KEY_CANONICAL_QUEUE_SHADOW, "[]") ?: "[]"
            try {
                val shadowArr = JSONArray(shadowRaw)
                prefs.edit().putString(KEY_CANONICAL_QUEUE, shadowArr.toString()).commit()
                shadowArr
            } catch (shadowErr: Throwable) {
                Log.e(TAG, "Shadow queue corrupt; quarantining payload", shadowErr)
                prefs.edit()
                    .putString(KEY_CANONICAL_QUEUE_QUARANTINE, raw)
                    .putString(KEY_CANONICAL_QUEUE, "[]")
                    .putString(KEY_CANONICAL_QUEUE_SHADOW, "[]")
                    .commit()
                JSONArray()
            }
        }
    }
}
