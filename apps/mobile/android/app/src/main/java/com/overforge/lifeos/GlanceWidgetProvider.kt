package com.overforge.lifeos

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.text.format.DateFormat
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import java.util.Date

/**
 * Android Home Screen Widget (Class A Glance Surface).
 * Styled with Warm Intelligence palette (#17171A surface, #D98B2B Radiant Amber accent,
 * #F5E6C8 Warm Sand, #6B8E7B Sage affirm, #88888E muted).
 */
class GlanceWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (appWidgetId in appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_WIDGET_UPDATE || intent.action == AppWidgetManager.ACTION_APPWIDGET_UPDATE) {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val thisWidget = ComponentName(context, GlanceWidgetProvider::class.java)
            val allIds = appWidgetManager.getAppWidgetIds(thisWidget)
            for (id in allIds) {
                updateWidget(context, appWidgetManager, id)
            }
        }
    }

    companion object {
        private const val TAG = "GlanceWidgetProvider"
        const val ACTION_WIDGET_UPDATE = "com.overforge.lifeos.ACTION_WIDGET_UPDATE"
        const val PREFS_NAME = "lifeos_surface_prefs"

        fun scheduleNextWakeup(context: Context, triggerAtMs: Long) {
            if (triggerAtMs <= System.currentTimeMillis()) return
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val intent = Intent(context, GlanceWidgetProvider::class.java).apply {
                action = ACTION_WIDGET_UPDATE
            }
            val pendingIntent = PendingIntent.getBroadcast(
                context,
                9991,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            try {
                val canScheduleExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    alarmManager.canScheduleExactAlarms()
                } else {
                    true
                }

                if (canScheduleExact) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    } else {
                        alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    // Safe fallback when user declines Settings -> Alarms & Reminders special access
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                } else {
                    alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                }
            } catch (e: Throwable) {
                Log.w(TAG, "Failed to schedule widget wakeup alarm: ${e.message}")
            }
        }

        fun updateAllWidgets(context: Context) {
            try {
                val mgr = AppWidgetManager.getInstance(context)
                val ids = mgr.getAppWidgetIds(android.content.ComponentName(context, GlanceWidgetProvider::class.java))
                ids.forEach { id -> updateWidget(context, mgr, id) }
            } catch (e: Exception) {
                Log.w(TAG, "updateAllWidgets failed", e)
            }
        }

        fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
            try {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

                var displayState = prefs.getString(LifeOsWidgetBridgeModule.KEY_DISPLAY_STATE, "CLEAR") ?: "CLEAR"
                var visualIntent = prefs.getString(LifeOsWidgetBridgeModule.KEY_VISUAL_INTENT, "CALM") ?: "CALM"
                var primaryTitle = prefs.getString(LifeOsWidgetBridgeModule.KEY_PRIMARY_TITLE, "You're clear.") ?: "You're clear."
                var secondaryText = prefs.getString(LifeOsWidgetBridgeModule.KEY_SECONDARY_TEXT, "") ?: ""
                var badgeText = prefs.getString(LifeOsWidgetBridgeModule.KEY_BADGE_TEXT, "CLEAR") ?: "CLEAR"

                val nextStartMs = prefs.getLong(LifeOsWidgetBridgeModule.KEY_NEXT_START_MS, 0L)
                val nextTitle = prefs.getString(LifeOsWidgetBridgeModule.KEY_NEXT_TITLE, "") ?: ""

                var activeEntityId = prefs.getString(LifeOsWidgetBridgeModule.KEY_ACTIVE_ENTITY_ID, "") ?: ""
                val activeStartedAtMs = prefs.getLong(LifeOsWidgetBridgeModule.KEY_ACTIVE_STARTED_AT_MS, 0L)
                val activePlannedMins = prefs.getInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_PLANNED_MINS, 30)
                var activeSeed = prefs.getString(LifeOsWidgetBridgeModule.KEY_ACTIVE_IDEMPOTENCY_SEED, "") ?: ""

                val upcomingEntityId = prefs.getString(LifeOsWidgetBridgeModule.KEY_UPCOMING_ENTITY_ID, "") ?: ""
                val upcomingSeed = prefs.getString(LifeOsWidgetBridgeModule.KEY_UPCOMING_IDEMPOTENCY_SEED, "") ?: ""

                var canStart = prefs.getBoolean(LifeOsWidgetBridgeModule.KEY_CAN_START, false)
                val canComplete = prefs.getBoolean(LifeOsWidgetBridgeModule.KEY_CAN_COMPLETE, false)
                val canPause = prefs.getBoolean(LifeOsWidgetBridgeModule.KEY_CAN_PAUSE, false)
                var canExtend = prefs.getBoolean(LifeOsWidgetBridgeModule.KEY_CAN_EXTEND, false)

                val nowMs = System.currentTimeMillis()

                if (nextStartMs > 0 && nowMs >= nextStartMs && (nowMs - nextStartMs) < 3600000L) {
                    if (displayState == "UPCOMING" || (displayState == "CLEAR" && nextTitle.isNotEmpty())) {
                        displayState = "PROPOSAL"
                        visualIntent = "PROPOSAL"
                        primaryTitle = if (nextTitle.isNotEmpty()) nextTitle else primaryTitle
                        secondaryText = "Ready to start?"
                        badgeText = "PROPOSAL"
                        canStart = true
                        canExtend = true
                        if (activeEntityId.isEmpty() && upcomingEntityId.isNotEmpty()) {
                            activeEntityId = upcomingEntityId
                            activeSeed = upcomingSeed
                        }
                    }
                } else if (nextStartMs > nowMs) {
                    scheduleNextWakeup(context, nextStartMs)
                    if (displayState == "UPCOMING") {
                        val minsRemaining = Math.max(1, Math.ceil((nextStartMs - nowMs) / 60000.0).toInt())
                        badgeText = "IN ${minsRemaining}M"
                    }
                }

                val views = RemoteViews(context.packageName, R.layout.widget_glance_layout)
                applyHeaderAndPalette(views, visualIntent, badgeText)

                val showActiveContainer = displayState == "ACTIVE" || displayState == "PAUSED"
                views.setViewVisibility(R.id.container_state_clear, if (displayState == "CLEAR") View.VISIBLE else View.GONE)
                views.setViewVisibility(R.id.container_state_upcoming, if (displayState == "UPCOMING") View.VISIBLE else View.GONE)
                views.setViewVisibility(R.id.container_state_active, if (showActiveContainer) View.VISIBLE else View.GONE)
                views.setViewVisibility(R.id.container_state_proposal, if (displayState == "PROPOSAL") View.VISIBLE else View.GONE)

                when (displayState) {
                    "ACTIVE" -> {
                        views.setTextViewText(R.id.widget_active_title, primaryTitle)
                        views.setTextViewText(R.id.widget_active_subtitle, "Target: ${activePlannedMins}m")
                        views.setTextViewText(R.id.txt_action_start, "Start")

                        val baseTime = if (activeStartedAtMs > 0) {
                            SystemClock.elapsedRealtime() - (nowMs - activeStartedAtMs)
                        } else {
                            SystemClock.elapsedRealtime()
                        }
                        views.setChronometer(R.id.widget_chronometer, baseTime, "%s", true)
                    }
                    "PAUSED" -> {
                        views.setTextViewText(R.id.widget_active_title, "Paused · $primaryTitle")
                        views.setTextViewText(R.id.widget_active_subtitle, "Tap Resume to continue")
                        views.setTextViewText(R.id.txt_action_start, "Resume")

                        val activeElapsedSecs = prefs.getInt(LifeOsWidgetBridgeModule.KEY_ACTIVE_ELAPSED_SECS, 0)
                        val baseTime = if (activeElapsedSecs > 0) {
                            SystemClock.elapsedRealtime() - (activeElapsedSecs * 1000L)
                        } else if (activeStartedAtMs > 0) {
                            SystemClock.elapsedRealtime() - (nowMs - activeStartedAtMs)
                        } else {
                            SystemClock.elapsedRealtime()
                        }
                        views.setChronometer(R.id.widget_chronometer, baseTime, "%s", false)
                    }
                    "UPCOMING" -> {
                        views.setTextViewText(R.id.widget_upcoming_title, primaryTitle)
                        views.setTextViewText(R.id.widget_upcoming_subtitle, secondaryText)
                        views.setTextViewText(R.id.txt_action_start, "Start")
                    }
                    "PROPOSAL" -> {
                        views.setTextViewText(R.id.widget_proposal_title, primaryTitle)
                        views.setTextViewText(R.id.widget_proposal_subtitle, if (secondaryText.isNotEmpty()) secondaryText else "Ready to start?")
                        views.setTextViewText(R.id.txt_action_start, "Start")
                    }
                    else -> {
                        views.setTextViewText(R.id.widget_clear_title, primaryTitle)
                        views.setTextViewText(R.id.txt_action_start, "Start")
                        val nextAlarm = LifeOsAlarmStore.getAlarms(context)
                            .filter {
                                it.enabled &&
                                    (it.status == "SCHEDULED" || it.status == "SNOOZED") &&
                                    it.triggerAtUtc > nowMs &&
                                    it.triggerAtUtc <= nowMs + 24L * 3_600_000L
                            }
                            .minByOrNull { it.triggerAtUtc }
                        if (nextStartMs > 0 && nextTitle.isNotEmpty()) {
                            val timeStr = DateFormat.getTimeFormat(context).format(Date(nextStartMs))
                            views.setTextViewText(R.id.widget_clear_subtitle, "Next · $nextTitle · $timeStr")
                        } else if (nextAlarm != null) {
                            views.setTextViewText(R.id.widget_clear_subtitle, "Alarm · ${nextAlarm.localTime} · ${nextAlarm.label}")
                        } else {
                            views.setTextViewText(R.id.widget_clear_subtitle, "All commitments clear")
                        }
                    }
                }

                val hasAnyAction = canStart || canComplete || canPause || canExtend
                views.setViewVisibility(R.id.container_action_controls, if (hasAnyAction) View.VISIBLE else View.GONE)

                views.setViewVisibility(R.id.btn_action_start, if (canStart) View.VISIBLE else View.GONE)
                if (canStart) {
                    val startEntity = if (activeEntityId.isNotEmpty()) activeEntityId else upcomingEntityId
                    val startSeed = if (activeSeed.isNotEmpty()) activeSeed else upcomingSeed
                    val startAction = if (displayState == "PAUSED") "resume_execution" else "start_execution"
                    bindActionBroadcast(context, views, R.id.btn_action_start, startAction, startEntity, startSeed)
                }

                views.setViewVisibility(R.id.btn_action_done, if (canComplete) View.VISIBLE else View.GONE)
                if (canComplete) {
                    bindActionBroadcast(context, views, R.id.btn_action_done, "complete_task", activeEntityId, activeSeed)
                }

                views.setViewVisibility(R.id.btn_action_pause, if (canPause) View.VISIBLE else View.GONE)
                if (canPause) {
                    bindActionBroadcast(context, views, R.id.btn_action_pause, "pause_execution", activeEntityId, activeSeed)
                }

                views.setViewVisibility(R.id.btn_action_extend, if (canExtend) View.VISIBLE else View.GONE)
                if (canExtend) {
                    val extendEntity = if (activeEntityId.isNotEmpty()) activeEntityId else upcomingEntityId
                    val extendSeed = if (activeSeed.isNotEmpty()) activeSeed else upcomingSeed
                    bindActionBroadcast(context, views, R.id.btn_action_extend, "defer_execution", extendEntity, extendSeed)
                }

                val launchIntent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
                val pendingLaunch = PendingIntent.getActivity(
                    context,
                    0,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                views.setOnClickPendingIntent(R.id.widget_root, pendingLaunch)

                val voiceIntent = Intent(context, AvenActivity::class.java).apply {
                    action = "com.overforge.lifeos.ACTION_SUMMON_AVEN"
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra("mode", "voice")
                }
                val pendingVoice = PendingIntent.getActivity(
                    context,
                    1,
                    voiceIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                views.setOnClickPendingIntent(R.id.widget_aven_voice_button, pendingVoice)

                val textIntent = Intent(context, AvenActivity::class.java).apply {
                    action = "com.overforge.lifeos.ACTION_SUMMON_AVEN"
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra("mode", "text")
                }
                val pendingText = PendingIntent.getActivity(
                    context,
                    2,
                    textIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                views.setOnClickPendingIntent(R.id.widget_aven_text_button, pendingText)

                appWidgetManager.updateAppWidget(appWidgetId, views)
            } catch (t: Throwable) {
                Log.e(TAG, "Error updating app widget $appWidgetId", t)
            }
        }

        private fun applyHeaderAndPalette(
            views: RemoteViews,
            intent: String,
            badgeText: String
        ) {
            when (intent) {
                "ACTIVE" -> {
                    views.setImageViewResource(R.id.widget_status_dot, R.drawable.widget_dot_amber)
                    views.setViewVisibility(R.id.widget_mode_badge, View.GONE)
                }
                "PAUSED" -> {
                    views.setImageViewResource(R.id.widget_status_dot, R.drawable.widget_dot_amber)
                    views.setTextColor(R.id.widget_mode_badge, Color.parseColor("#D98B2B"))
                    views.setTextViewText(R.id.widget_mode_badge, badgeText)
                    views.setViewVisibility(R.id.widget_mode_badge, View.VISIBLE)
                }
                "PROPOSAL", "ATTENTION" -> {
                    views.setImageViewResource(R.id.widget_status_dot, R.drawable.widget_dot_amber)
                    views.setTextColor(R.id.widget_mode_badge, Color.parseColor("#D98B2B"))
                    views.setTextViewText(R.id.widget_mode_badge, badgeText)
                    views.setViewVisibility(R.id.widget_mode_badge, View.VISIBLE)
                }
                "UPCOMING" -> {
                    views.setImageViewResource(R.id.widget_status_dot, R.drawable.widget_dot_amber)
                    views.setTextColor(R.id.widget_mode_badge, Color.parseColor("#F5E6C8"))
                    views.setTextViewText(R.id.widget_mode_badge, badgeText)
                    views.setViewVisibility(R.id.widget_mode_badge, View.VISIBLE)
                }
                else -> {
                    views.setImageViewResource(R.id.widget_status_dot, R.drawable.widget_dot_sage)
                    views.setTextColor(R.id.widget_mode_badge, Color.parseColor("#6B8E7B"))
                    views.setTextViewText(R.id.widget_mode_badge, badgeText)
                    views.setViewVisibility(R.id.widget_mode_badge, View.VISIBLE)
                }
            }
        }

        private fun bindActionBroadcast(
            context: Context,
            views: RemoteViews,
            viewId: Int,
            actionType: String,
            entityId: String,
            seed: String
        ) {
            val intent = Intent(context, WidgetActionReceiver::class.java).apply {
                action = "com.overforge.lifeos.ACTION_HEADLESS_DISPATCH"
                putExtra("action_type", actionType)
                putExtra("entity_id", entityId)
                putExtra("idempotency_seed", seed)
            }
            val requestCode = viewId xor actionType.hashCode()
            val pendingIntent = PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(viewId, pendingIntent)
        }
    }
}
