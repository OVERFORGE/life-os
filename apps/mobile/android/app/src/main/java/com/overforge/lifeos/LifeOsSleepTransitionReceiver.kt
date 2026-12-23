package com.overforge.lifeos

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.android.gms.location.SleepSegmentEvent

/**
 * Receives SleepSegmentEvent updates from Google Play Services ActivityRecognition Sleep API.
 */
class LifeOsSleepTransitionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_SLEEP_SEGMENT = "com.overforge.lifeos.ACTION_SLEEP_SEGMENT"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (SleepSegmentEvent.hasEvents(intent)) {
            val events = SleepSegmentEvent.extractEvents(intent)
            for (ev in events) {
                if (ev.status == SleepSegmentEvent.STATUS_SUCCESSFUL) {
                    LifeOsSleepDetector.onSleepSegmentReceived(
                        context.applicationContext,
                        ev.startTimeMillis,
                        ev.endTimeMillis
                    )
                }
            }
        }
    }
}
