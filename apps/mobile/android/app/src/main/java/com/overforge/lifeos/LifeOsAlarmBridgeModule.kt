package com.overforge.lifeos

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class LifeOsAlarmBridgeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var previewRingtone: Ringtone? = null
    private val previewHandler = Handler(Looper.getMainLooper())
    private var previewStopRunnable: Runnable? = null

    override fun getName(): String = "LifeOsAlarmBridge"

    @ReactMethod
    fun syncAlarms(alarmsJson: String, promise: Promise) {
        try {
            val syncedIds = LifeOsAlarmScheduler.syncAlarms(reactContext, alarmsJson)
            val arr = Arguments.createArray()
            for (id in syncedIds) arr.pushString(id)
            promise.resolve(arr)
        } catch (e: Exception) {
            promise.reject("ALARM_SYNC_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun cancelAlarm(alarmId: String, promise: Promise) {
        try {
            LifeOsAlarmScheduler.cancelAlarm(reactContext, alarmId)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("ALARM_CANCEL_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun cancelPostDismissCheckin(promise: Promise) {
        try {
            LifeOsAlarmScheduler.cancelPostDismissCheckin(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("CHECKIN_CANCEL_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun canScheduleExactAlarms(promise: Promise) {
        try {
            promise.resolve(LifeOsAlarmScheduler.canScheduleExactAlarms(reactContext))
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getAlarmPermissionStatus(promise: Promise) {
        try {
            val exact = LifeOsAlarmScheduler.canScheduleExactAlarms(reactContext)
            val fsi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val nm = reactContext.getSystemService(NotificationManager::class.java)
                nm?.canUseFullScreenIntent() ?: true
            } else {
                true
            }
            val batteryUnrestricted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val pm = reactContext.getSystemService(PowerManager::class.java)
                pm?.isIgnoringBatteryOptimizations(reactContext.packageName) ?: false
            } else {
                true
            }
            val activityRec = LifeOsSleepDetector.hasActivityRecognitionPermission(reactContext)
            val map = Arguments.createMap().apply {
                putBoolean("exactAlarm", exact)
                putBoolean("fullScreenIntent", fsi)
                putBoolean("batteryUnrestricted", batteryUnrestricted)
                putBoolean("activityRecognition", activityRec)
                putBoolean("passiveSleepActive", LifeOsSleepDetector.isSubscribed(reactContext))
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("PERMISSION_STATUS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun openFullScreenIntentSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(intent)
            } else {
                val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, reactContext.packageName)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(fallback)
                promise.resolve(true)
            } catch (e2: Exception) {
                promise.reject("OPEN_FSI_ERROR", e2.message, e2)
            }
        }
    }

    @ReactMethod
    fun openBatteryOptimizationSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(fallback)
                promise.resolve(true)
            } catch (e2: Exception) {
                promise.reject("OPEN_BATTERY_ERROR", e2.message, e2)
            }
        }
    }

    @ReactMethod
    fun setApiBaseUrl(url: String, promise: Promise) {
        try {
            LifeOsBackgroundSyncWorker.setApiBaseUrl(reactContext, url)
            LifeOsBackgroundSyncWorker.ensurePeriodicSync(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun enablePassiveSleepDetection(promise: Promise) {
        try {
            val started = LifeOsSleepDetector.subscribeSleepUpdates(reactContext)
            promise.resolve(started)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun openExactAlarmSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("OPEN_SETTINGS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun listSystemAlarmTones(promise: Promise) {
        try {
            val arr = Arguments.createArray()
            val defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            val defaultMap = Arguments.createMap().apply {
                putString("title", "Default")
                putString("uri", defaultUri?.toString() ?: "")
            }
            arr.pushMap(defaultMap)

            val rm = RingtoneManager(reactContext).apply {
                setType(RingtoneManager.TYPE_ALARM)
            }
            val cursor = rm.cursor
            var count = 0
            while (cursor != null && cursor.moveToNext() && count < 30) {
                val title = cursor.getString(RingtoneManager.TITLE_COLUMN_INDEX) ?: "Alarm Tone"
                val uri = rm.getRingtoneUri(cursor.position)?.toString() ?: ""
                if (uri.isNotEmpty() && uri != defaultUri?.toString()) {
                    val item = Arguments.createMap().apply {
                        putString("title", title)
                        putString("uri", uri)
                    }
                    arr.pushMap(item)
                    count++
                }
            }
            cursor?.close()
            promise.resolve(arr)
        } catch (e: Exception) {
            promise.reject("TONE_LIST_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun previewAlarmTone(uriStr: String?, promise: Promise) {
        try {
            stopPreviewInternal()
            val uri = if (!uriStr.isNullOrEmpty()) {
                Uri.parse(uriStr)
            } else {
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            }
            if (uri != null) {
                val rt = RingtoneManager.getRingtone(reactContext, uri)
                previewRingtone = rt
                rt?.play()
                val stopTask = Runnable { stopPreviewInternal() }
                previewStopRunnable = stopTask
                previewHandler.postDelayed(stopTask, 5500L)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopPreviewTone(promise: Promise) {
        stopPreviewInternal()
        promise.resolve(true)
    }

    private fun stopPreviewInternal() {
        previewStopRunnable?.let { previewHandler.removeCallbacks(it) }
        previewStopRunnable = null
        try {
            previewRingtone?.stop()
        } catch (_: Exception) {}
        previewRingtone = null
    }

    @ReactMethod
    fun syncCheckinSchedule(scheduleJson: String, promise: Promise) {
        try {
            LifeOsCheckinScheduler.syncFromServerPayload(reactContext, scheduleJson)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("CHECKIN_SYNC_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun dismissCheckinPrompt(promptId: String, promise: Promise) {
        try {
            LifeOsCheckinScheduler.dismissPrompt(reactContext, promptId)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getPendingCheckin(promise: Promise) {
        try {
            val state = LifeOsAlarmStore.getPendingCheckin(reactContext)
            if (state == null) {
                promise.resolve(null)
                return
            }
            val map = Arguments.createMap().apply {
                putString("alarmId", state.alarmId)
                putString("purpose", state.purpose)
                putDouble("dismissedAtUtc", state.dismissedAtUtc.toDouble())
                putInt("retryCount", state.retryCount)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.resolve(null)
        }
    }
}
