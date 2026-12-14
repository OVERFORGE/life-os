package com.overforge.lifeos

import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject

/**
 * Production-hardened native bridge for LifeOS Android Ambient Widget.
 */
class LifeOsWidgetBridgeModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "LifeOsWidgetBridge"
        const val PREFS_NAME = GlanceWidgetProvider.PREFS_NAME

        const val KEY_DTO_JSON = "widget_presentation_dto"
        const val KEY_DISPLAY_STATE = "display_state"
        const val KEY_VISUAL_INTENT = "visual_intent"
        const val KEY_PRIMARY_TITLE = "primary_title"
        const val KEY_SECONDARY_TEXT = "secondary_text"
        const val KEY_BADGE_TEXT = "badge_text"

        const val KEY_NEXT_START_MS = "next_commitment_start_ms"
        const val KEY_NEXT_TITLE = "next_commitment_title"

        const val KEY_ACTIVE_ENTITY_ID = "active_entity_id"
        const val KEY_ACTIVE_STARTED_AT_MS = "active_started_at_ms"
        const val KEY_ACTIVE_PLANNED_MINS = "active_planned_duration_mins"
        const val KEY_ACTIVE_ELAPSED_SECS = "active_elapsed_seconds"
        const val KEY_ACTIVE_IDEMPOTENCY_SEED = "active_idempotency_seed"

        const val KEY_UPCOMING_ENTITY_ID = "upcoming_entity_id"
        const val KEY_UPCOMING_STARTS_AT_MS = "upcoming_starts_at_ms"
        const val KEY_UPCOMING_IDEMPOTENCY_SEED = "upcoming_idempotency_seed"

        const val KEY_CAN_START = "can_start"
        const val KEY_CAN_COMPLETE = "can_complete"
        const val KEY_CAN_PAUSE = "can_pause"
        const val KEY_CAN_EXTEND = "can_extend"

        const val KEY_UPDATED_AT_MS = "updated_at_ms"
    }

    override fun getName(): String = "LifeOsWidgetBridge"

    @ReactMethod
    fun updateWidgetPresentation(dtoJson: String, promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val editor = prefs.edit()

            var isValid = false
            var displayState = "CLEAR"
            var visualIntent = "CALM"
            var primaryTitle = "You're clear."
            var secondaryText = ""
            var badgeText = "CLEAR"

            var nextStartMs: Long = 0
            var nextTitle = ""

            var activeEntityId = ""
            var activeStartedAtMs: Long = 0
            var activePlannedMins = 0
            var activeElapsedSecs = 0
            var activeSeed = ""
            var projectionVersion = 1

            var upcomingEntityId = ""
            var upcomingStartsAtMs: Long = 0
            var upcomingSeed = ""

            var canStart = false
            var canComplete = false
            var canPause = false
            var canExtend = false

            try {
                val json = JSONObject(dtoJson)
                val schemaVersion = json.optInt("schemaVersion", 0)

                if (schemaVersion == 1) {
                    displayState = json.getString("displayState")
                    visualIntent = json.getString("visualIntent")
                    primaryTitle = json.getString("primaryTitle")
                    secondaryText = json.optString("secondaryText", "")
                    badgeText = json.optString("badgeText", "")

                    val temporal = json.optJSONObject("temporalContext")
                    if (temporal != null) {
                        nextStartMs = temporal.optLong("nextCommitmentStartMs", 0)
                        nextTitle = temporal.optString("nextCommitmentTitle", "")
                    }

                    val active = json.optJSONObject("activeContext")
                    if (active != null) {
                        activeEntityId = active.optString("entityId", "")
                        activeStartedAtMs = active.optLong("startedAtMs", 0)
                        activePlannedMins = active.optInt("plannedDurationMinutes", 0)
                        activeElapsedSecs = active.optInt("elapsedSeconds", 0)
                        activeSeed = active.optString("idempotencySeed", "")
                    }
                    projectionVersion = json.optInt("projectionVersion", 1)

                    val upcoming = json.optJSONObject("upcomingContext")
                    if (upcoming != null) {
                        upcomingEntityId = upcoming.optString("entityId", "")
                        upcomingStartsAtMs = upcoming.optLong("startsAtMs", 0)
                        upcomingSeed = upcoming.optString("idempotencySeed", "")
                    }

                    val actions = json.optJSONObject("allowedActions")
                    if (actions != null) {
                        canStart = actions.optBoolean("canStart", false)
                        canComplete = actions.optBoolean("canComplete", false)
                        canPause = actions.optBoolean("canPause", false)
                        canExtend = actions.optBoolean("canExtend", false)
                    }

                    editor.putString(KEY_DTO_JSON, dtoJson)
                    isValid = true
                }
            } catch (jsonErr: Throwable) {
                Log.e(TAG, "Malformed DTO payload received; applying CLEAR fallback.", jsonErr)
            }

            if (!isValid) {
                displayState = "CLEAR"
                visualIntent = "CALM"
                primaryTitle = "You're clear."
                secondaryText = "Syncing..."
                badgeText = "CLEAR"
                editor.putString(KEY_DTO_JSON, "")
            }

            editor
                .putString(KEY_DISPLAY_STATE, displayState)
                .putString(KEY_VISUAL_INTENT, visualIntent)
                .putString(KEY_PRIMARY_TITLE, primaryTitle)
                .putString(KEY_SECONDARY_TEXT, secondaryText)
                .putString(KEY_BADGE_TEXT, badgeText)
                .putLong(KEY_NEXT_START_MS, nextStartMs)
                .putString(KEY_NEXT_TITLE, nextTitle)
                .putString(KEY_ACTIVE_ENTITY_ID, activeEntityId)
                .putLong(KEY_ACTIVE_STARTED_AT_MS, activeStartedAtMs)
                .putInt(KEY_ACTIVE_PLANNED_MINS, activePlannedMins)
                .putInt(KEY_ACTIVE_ELAPSED_SECS, activeElapsedSecs)
                .putString(KEY_ACTIVE_IDEMPOTENCY_SEED, activeSeed)
                .putInt("projection_version", projectionVersion)
                .putString(KEY_UPCOMING_ENTITY_ID, upcomingEntityId)
                .putLong(KEY_UPCOMING_STARTS_AT_MS, upcomingStartsAtMs)
                .putString(KEY_UPCOMING_IDEMPOTENCY_SEED, upcomingSeed)
                .putBoolean(KEY_CAN_START, canStart)
                .putBoolean(KEY_CAN_COMPLETE, canComplete)
                .putBoolean(KEY_CAN_PAUSE, canPause)
                .putBoolean(KEY_CAN_EXTEND, canExtend)
                .apply {
                    if (!prefs.contains("api_base_url")) {
                        putString("api_base_url", WidgetActionReceiver.DEFAULT_API_URL)
                    }
                }
                .putLong(KEY_UPDATED_AT_MS, System.currentTimeMillis())
                .commit()

            if (nextStartMs > System.currentTimeMillis()) {
                GlanceWidgetProvider.scheduleNextWakeup(context, nextStartMs)
            }

            val updateIntent = Intent(context, GlanceWidgetProvider::class.java).apply {
                action = GlanceWidgetProvider.ACTION_WIDGET_UPDATE
            }
            context.sendBroadcast(updateIntent)

            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Unexpected error updating widget presentation", e)
            promise.reject("WIDGET_UPDATE_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun storeSecureSession(token: String, userId: String, expiresAtMs: Double, apiBaseUrl: String?, promise: Promise) {
        try {
            val context = reactApplicationContext
            val deviceBindingId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            val success = LifeOsSecureVault.storeSession(
                context,
                token,
                userId,
                expiresAtMs.toLong(),
                deviceBindingId
            )
            if (!success) {
                promise.reject("KEYSTORE_ERROR", "Failed to store session in Android Keystore vault")
                return
            }

            val resolvedApiUrl = apiBaseUrl?.trim()?.takeIf { it.isNotEmpty() } ?: WidgetActionReceiver.DEFAULT_API_URL
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .remove("auth_token")
                .remove("auth_user_id")
                .remove("auth_expires_at_ms")
                .putString("api_base_url", resolvedApiUrl)
                .commit()

            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Error storing session in bridge", e)
            promise.reject("KEYSTORE_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun clearSecureSession(promise: Promise) {
        try {
            val context = reactApplicationContext
            val success = LifeOsSecureVault.clearSession(context)
            CanonicalQueueStore.clearAll(context)

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .remove("auth_token")
                .remove("auth_user_id")
                .remove("auth_expires_at_ms")
                .remove(KEY_DTO_JSON)
                .putString(KEY_DISPLAY_STATE, "CLEAR")
                .putString(KEY_VISUAL_INTENT, "CALM")
                .putString(KEY_PRIMARY_TITLE, "Sign in to LifeOS")
                .putString(KEY_SECONDARY_TEXT, "")
                .putString(KEY_BADGE_TEXT, "SIGNED OUT")
                .remove(KEY_NEXT_START_MS)
                .remove(KEY_NEXT_TITLE)
                .remove(KEY_ACTIVE_ENTITY_ID)
                .remove(KEY_ACTIVE_STARTED_AT_MS)
                .remove(KEY_ACTIVE_PLANNED_MINS)
                .remove(KEY_ACTIVE_ELAPSED_SECS)
                .remove(KEY_ACTIVE_IDEMPOTENCY_SEED)
                .remove(KEY_UPCOMING_ENTITY_ID)
                .remove(KEY_UPCOMING_STARTS_AT_MS)
                .remove(KEY_UPCOMING_IDEMPOTENCY_SEED)
                .putBoolean(KEY_CAN_START, false)
                .putBoolean(KEY_CAN_COMPLETE, false)
                .putBoolean(KEY_CAN_PAUSE, false)
                .putBoolean(KEY_CAN_EXTEND, false)
                .commit()

            val updateIntent = Intent(context, GlanceWidgetProvider::class.java).apply {
                action = GlanceWidgetProvider.ACTION_WIDGET_UPDATE
            }
            context.sendBroadcast(updateIntent)

            promise.resolve(success)
        } catch (e: Exception) {
            promise.reject("KEYSTORE_CLEAR_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun getSecureSessionStatus(promise: Promise) {
        try {
            val context = reactApplicationContext
            val session = LifeOsSecureVault.getActiveSession(context)
            val map = Arguments.createMap().apply {
                putBoolean("hasSession", session != null)
                putString("userId", session?.userId ?: "")
                putBoolean("isExpired", session?.isExpired ?: true)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("KEYSTORE_STATUS_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun enqueueCanonicalOfflineAction(envelopeJson: String, promise: Promise) {
        try {
            val context = reactApplicationContext
            val envelope = JSONObject(envelopeJson)
            val idempotencyKey = envelope.getString("idempotencyKey")

            val added = CanonicalQueueStore.enqueueIfAbsent(context, idempotencyKey, envelope)
            if (added) {
                LifeOsQueueReplayWorker.scheduleReplay(context)
            }
            promise.resolve(added)
        } catch (e: Exception) {
            promise.reject("OFFLINE_QUEUE_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun scheduleQueueReplay(promise: Promise) {
        try {
            LifeOsQueueReplayWorker.scheduleReplay(reactApplicationContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("REPLAY_SCHEDULE_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun getCanonicalOfflineQueueCount(promise: Promise) {
        try {
            promise.resolve(CanonicalQueueStore.count(reactApplicationContext))
        } catch (e: Exception) {
            promise.reject("QUEUE_COUNT_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun updateWidgetState(title: String, subtitle: String, mode: String, @Suppress("UNUSED_PARAMETER") count: Int, promise: Promise) {
        try {
            val fallbackJson = JSONObject().apply {
                put("schemaVersion", 1)
                put("projectionVersion", 1)
                put("generatedAtMs", System.currentTimeMillis())
                put("displayState", if (mode == "ACTIVE") "ACTIVE" else "CLEAR")
                put("visualIntent", if (mode == "ACTIVE") "ACTIVE" else "CALM")
                put("primaryTitle", title)
                put("secondaryText", subtitle)
                put("badgeText", mode)
                put("allowedActions", JSONObject().apply {
                    put("canStart", false)
                    put("canComplete", mode == "ACTIVE")
                    put("canPause", false)
                    put("canExtend", false)
                })
            }.toString()
            updateWidgetPresentation(fallbackJson, promise)
        } catch (e: Exception) {
            promise.reject("WIDGET_LEGACY_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun dismissAvenSurface(promise: Promise) {
        try {
            val activity = reactApplicationContext.currentActivity
            activity?.runOnUiThread {
                activity.finish()
                activity.overridePendingTransition(0, android.R.anim.fade_out)
            }
            promise.resolve(activity != null)
        } catch (e: Exception) {
            promise.reject("DISMISS_ERROR", e.localizedMessage, e)
        }
    }

    @ReactMethod
    fun getAvenSessionMode(promise: Promise) {
        try {
            val activity = reactApplicationContext.currentActivity
            val mode = activity?.intent?.getStringExtra("mode") ?: "voice"
            promise.resolve(mode)
        } catch (e: Exception) {
            promise.resolve("voice")
        }
    }
}
