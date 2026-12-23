package com.overforge.lifeos

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Restores LifeOS widget wakeup alarms, widget state, and WorkManager queue replay
 * after device reboot or system clock/timezone changes.
 */
class BootRecoveryReceiver : BroadcastReceiver() {
    companion object {
        private const val TAG = "BootRecoveryReceiver"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (
            action != Intent.ACTION_BOOT_COMPLETED &&
            action != Intent.ACTION_TIME_CHANGED &&
            action != Intent.ACTION_TIMEZONE_CHANGED &&
            action != "android.intent.action.MY_PACKAGE_REPLACED"
        ) {
            return
        }

        if (BuildConfig.DEBUG) {
            Log.d(TAG, "Handling system recovery broadcast: $action")
        }

        val prefs = context.getSharedPreferences(GlanceWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        val nextStartMs = prefs.getLong(LifeOsWidgetBridgeModule.KEY_NEXT_START_MS, 0L)
        if (nextStartMs > System.currentTimeMillis()) {
            GlanceWidgetProvider.scheduleNextWakeup(context, nextStartMs)
        }

        LifeOsAlarmScheduler.rescheduleAllStoredAlarms(context)
        LifeOsCheckinScheduler.rescheduleAllStored(context)
        try {
            LifeOsBackgroundSyncWorker.ensurePeriodicSync(context)
            LifeOsSleepDetector.initialize(context)
        } catch (_: Throwable) {
        }

        val updateIntent = Intent(context, GlanceWidgetProvider::class.java).apply {
            this.action = GlanceWidgetProvider.ACTION_WIDGET_UPDATE
        }
        context.sendBroadcast(updateIntent)

        if (CanonicalQueueStore.count(context) > 0) {
            LifeOsQueueReplayWorker.scheduleReplay(context)
        }
    }
}
