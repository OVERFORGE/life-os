package com.overforge.lifeos

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

data class StoredCheckinPrompt(
    val promptId: String,
    val kind: String,
    val date: String,
    val slotIndex: Int,
    val scheduledAtUtc: Long,
    val title: String,
    val subtitle: String,
    val taskId: String = "",
    val occurrenceId: String = ""
)

object LifeOsCheckinScheduler {
    private const val PREFS_NAME = "lifeos_checkins_v1"
    private const val KEY_PROMPTS_JSON = "prompts_json"
    private const val KEY_RESOLVED_IDS = "resolved_ids_json"
    const val ACTION_CLOSE_CHECKIN_POPUP = "com.overforge.lifeos.ACTION_CLOSE_CHECKIN_POPUP"

    fun syncFromServerPayload(context: Context, payloadJson: String) {
        val prompts = mutableListOf<StoredCheckinPrompt>()
        val now = System.currentTimeMillis()
        try {
            val root = JSONObject(payloadJson)
            val date = root.optString("date", "")
            val slots = root.optJSONArray("scheduleSlots")
            if (slots != null && date.isNotEmpty()) {
                for (i in 0 until slots.length()) {
                    val s = slots.optJSONObject(i) ?: continue
                    val status = s.optString("status", "")
                    if (status != "PENDING" && status != "SNOOZED") continue
                    val slotIdx = s.optInt("slotIndex", -1)
                    val schedAt = s.optLong("scheduledAtUtc", 0L)
                    if (slotIdx < 0 || schedAt <= 0L) continue
                    val isWake = slotIdx == 0
                    prompts.add(
                        StoredCheckinPrompt(
                            promptId = if (isWake) "wake_$date" else "slot_${date}_$slotIdx",
                            kind = if (isWake) "MORNING_WAKE_CHECKIN" else "ENERGY_STRESS_PULSE",
                            date = date,
                            slotIndex = slotIdx,
                            scheduledAtUtc = schedAt,
                            title = if (isWake) "Morning Check-In" else "Energy & Stress Pulse",
                            subtitle = if (isWake) "Log your sleep & morning energy" else "Quick 5-second pulse check"
                        )
                    )
                }
            }
            val eodAt = root.optLong("eodPromptAtUtc", 0L)
            if (eodAt > 0L && date.isNotEmpty()) {
                prompts.add(
                    StoredCheckinPrompt(
                        promptId = "eod_$date",
                        kind = "EOD_REFLECTION",
                        date = date,
                        slotIndex = -1,
                        scheduledAtUtc = eodAt,
                        title = "Wind-Down Reflection",
                        subtitle = "Close out your day with mood & energy"
                    )
                )
            }
            val taskPrompts = root.optJSONArray("taskPrompts")
            if (taskPrompts != null) {
                for (i in 0 until taskPrompts.length()) {
                    val tp = taskPrompts.optJSONObject(i) ?: continue
                    val id = tp.optString("id", "")
                    val kind = tp.optString("kind", "")
                    val schedAt = tp.optLong("scheduledAtUtc", 0L)
                    if (id.isEmpty() || kind.isEmpty() || schedAt <= 0L) continue
                    if (prompts.none { it.promptId == id }) {
                        prompts.add(
                            StoredCheckinPrompt(
                                promptId = id,
                                kind = kind,
                                date = tp.optString("date", date),
                                slotIndex = 0,
                                scheduledAtUtc = schedAt,
                                title = tp.optString("title", if (kind == "TASK_END_CHECKIN") "Wrapping up?" else "Focus block ready"),
                                subtitle = tp.optString("subtitle", if (kind == "TASK_END_CHECKIN") "Done or need more time?" else "Ready to start?"),
                                taskId = tp.optString("taskId", ""),
                                occurrenceId = tp.optString("occurrenceId", "")
                            )
                        )
                    }
                }
            }
            val activePrompt = root.optJSONObject("activePrompt")
            if (activePrompt != null) {
                val id = activePrompt.optString("id", "")
                val kind = activePrompt.optString("kind", "")
                if (id.isNotEmpty() && kind.isNotEmpty() && prompts.none { it.promptId == id }) {
                    val title = if (kind == "TASK_START_PROMPT") {
                        activePrompt.optString("title", "Focus block ready")
                    } else if (kind == "MORNING_WAKE_CHECKIN") {
                        "Morning Check-In"
                    } else if (kind == "EOD_REFLECTION") {
                        "Wind-Down Reflection"
                    } else {
                        "Energy & Stress Pulse"
                    }
                    prompts.add(
                        StoredCheckinPrompt(
                            promptId = id,
                            kind = kind,
                            date = activePrompt.optString("date", date),
                            slotIndex = activePrompt.optInt("slotIndex", 0),
                            scheduledAtUtc = now,
                            title = title,
                            subtitle = if (kind == "TASK_START_PROMPT") "Ready to start?" else "Tap to log in 5 seconds",
                            taskId = activePrompt.optString("taskId", ""),
                            occurrenceId = activePrompt.optString("occurrenceId", "")
                        )
                    )
                }
            }
        } catch (_: Exception) {
            return
        }

        val resolved = getResolvedIds(context)
        val filtered = prompts.filter { !resolved.contains(it.promptId) }
        savePrompts(context, filtered)

        for (p in filtered) {
            if (p.scheduledAtUtc <= now + 5_000L) {
                LifeOsCheckinReceiver.postCheckinNotification(context, p)
            } else {
                scheduleCheckinBroadcast(context, p)
            }
        }
    }

    fun scheduleCheckinBroadcast(context: Context, p: StoredCheckinPrompt) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(context, LifeOsCheckinReceiver::class.java).apply {
            action = LifeOsCheckinReceiver.ACTION_CHECKIN_DUE
            putExtra(LifeOsCheckinReceiver.EXTRA_PROMPT_ID, p.promptId)
            putExtra(LifeOsCheckinReceiver.EXTRA_KIND, p.kind)
            putExtra(LifeOsCheckinReceiver.EXTRA_DATE, p.date)
            putExtra(LifeOsCheckinReceiver.EXTRA_SLOT_INDEX, p.slotIndex)
            putExtra(LifeOsCheckinReceiver.EXTRA_TITLE, p.title)
            putExtra(LifeOsCheckinReceiver.EXTRA_SUBTITLE, p.subtitle)
            putExtra(LifeOsCheckinReceiver.EXTRA_TASK_ID, p.taskId)
            putExtra(LifeOsCheckinReceiver.EXTRA_OCCURRENCE_ID, p.occurrenceId)
        }
        val pi = PendingIntent.getBroadcast(
            context,
            p.promptId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        try {
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true
            if (canExact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, p.scheduledAtUtc, pi)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, p.scheduledAtUtc, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, p.scheduledAtUtc, pi)
            }
        } catch (_: Exception) {
        }
    }

    fun rescheduleAllStored(context: Context) {
        val now = System.currentTimeMillis()
        val resolved = getResolvedIds(context)
        for (p in getPrompts(context)) {
            if (resolved.contains(p.promptId)) continue
            if (p.scheduledAtUtc > now) {
                scheduleCheckinBroadcast(context, p)
            }
        }
    }

    fun dismissPrompt(context: Context, promptId: String) {
        if (promptId.isEmpty()) return
        markResolved(context, promptId)

        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val intent = Intent(context, LifeOsCheckinReceiver::class.java).apply {
            action = LifeOsCheckinReceiver.ACTION_CHECKIN_DUE
        }
        val pi = PendingIntent.getBroadcast(
            context,
            promptId.hashCode(),
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pi != null) {
            am?.cancel(pi)
            pi.cancel()
        }

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(LifeOsCheckinReceiver.notificationIdFor(promptId))

        // Close popup if currently open on screen
        val closeIntent = Intent(ACTION_CLOSE_CHECKIN_POPUP).apply {
            setPackage(context.packageName)
            putExtra("promptId", promptId)
        }
        context.sendBroadcast(closeIntent)
    }

    private fun savePrompts(context: Context, prompts: List<StoredCheckinPrompt>) {
        val arr = JSONArray()
        for (p in prompts) {
            arr.put(JSONObject().apply {
                put("promptId", p.promptId)
                put("kind", p.kind)
                put("date", p.date)
                put("slotIndex", p.slotIndex)
                put("scheduledAtUtc", p.scheduledAtUtc)
                put("title", p.title)
                put("subtitle", p.subtitle)
                put("taskId", p.taskId)
                put("occurrenceId", p.occurrenceId)
            })
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PROMPTS_JSON, arr.toString())
            .apply()
    }

    private fun getPrompts(context: Context): List<StoredCheckinPrompt> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_PROMPTS_JSON, "[]") ?: "[]"
        val out = mutableListOf<StoredCheckinPrompt>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    StoredCheckinPrompt(
                        promptId = o.optString("promptId", ""),
                        kind = o.optString("kind", ""),
                        date = o.optString("date", ""),
                        slotIndex = o.optInt("slotIndex", -1),
                        scheduledAtUtc = o.optLong("scheduledAtUtc", 0L),
                        title = o.optString("title", "LifeOS Check-In"),
                        subtitle = o.optString("subtitle", ""),
                        taskId = o.optString("taskId", ""),
                        occurrenceId = o.optString("occurrenceId", "")
                    )
                )
            }
        } catch (_: Exception) {}
        return out
    }

    private fun markResolved(context: Context, promptId: String) {
        val list = getResolvedIds(context).toMutableList()
        if (!list.contains(promptId)) list.add(promptId)
        val trimmed = if (list.size > 40) list.takeLast(40) else list
        val arr = JSONArray()
        for (id in trimmed) arr.put(id)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_RESOLVED_IDS, arr.toString())
            .apply()
    }

    fun isResolved(context: Context, promptId: String): Boolean {
        return getResolvedIds(context).contains(promptId)
    }

    private fun getResolvedIds(context: Context): Set<String> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_RESOLVED_IDS, "[]") ?: "[]"
        val set = mutableSetOf<String>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val s = arr.optString(i, "")
                if (s.isNotEmpty()) set.add(s)
            }
        } catch (_: Exception) {}
        return set
    }
}

