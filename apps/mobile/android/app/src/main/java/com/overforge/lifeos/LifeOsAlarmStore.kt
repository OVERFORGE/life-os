package com.overforge.lifeos

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class StoredAlarm(
    val alarmId: String,
    val groupId: String?,
    val label: String,
    val purpose: String,
    val triggerAtUtc: Long,
    val localDate: String,
    val localTime: String,
    val linkedEventTitle: String?,
    val status: String,
    val enabled: Boolean = true,
    val recurrenceDays: List<Int> = emptyList(),
    val soundUri: String? = null,
    val soundTitle: String? = null,
    val vibrate: Boolean = true,
    val gradualVolume: Boolean = false,
    val morningBrief: Boolean = false,
    val spotifyAutoPlay: Boolean = false
)

data class PendingCheckinState(
    val alarmId: String,
    val purpose: String,
    val dismissedAtUtc: Long,
    val retryCount: Int
)

object LifeOsAlarmStore {
    private const val PREFS_NAME = "lifeos_alarms_v1"
    private const val KEY_ALARMS_JSON = "alarms_json"
    private const val KEY_PENDING_ALARM_ID = "pending_checkin_alarm_id"
    private const val KEY_PENDING_PURPOSE = "pending_checkin_purpose"
    private const val KEY_PENDING_DISMISSED_AT = "pending_checkin_dismissed_at"
    private const val KEY_PENDING_RETRY_COUNT = "pending_checkin_retry_count"

    fun saveAlarms(context: Context, alarms: List<StoredAlarm>) {
        val arr = JSONArray()
        for (a in alarms) {
            val recArr = JSONArray()
            for (d in a.recurrenceDays) recArr.put(d)
            val obj = JSONObject().apply {
                put("alarmId", a.alarmId)
                put("groupId", a.groupId ?: JSONObject.NULL)
                put("label", a.label)
                put("purpose", a.purpose)
                put("triggerAtUtc", a.triggerAtUtc)
                put("localDate", a.localDate)
                put("localTime", a.localTime)
                put("linkedEventTitle", a.linkedEventTitle ?: JSONObject.NULL)
                put("status", a.status)
                put("enabled", a.enabled)
                put("recurrenceDays", recArr)
                put("soundUri", a.soundUri ?: JSONObject.NULL)
                put("soundTitle", a.soundTitle ?: JSONObject.NULL)
                put("vibrate", a.vibrate)
                put("gradualVolume", a.gradualVolume)
                put("routines", JSONObject().apply {
                    put("morningBrief", a.morningBrief)
                    put("spotifyAutoPlay", a.spotifyAutoPlay)
                })
            }
            arr.put(obj)
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ALARMS_JSON, arr.toString())
            .apply()
    }

    fun getAlarms(context: Context): List<StoredAlarm> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_ALARMS_JSON, "[]") ?: "[]"
        return parseAlarmsJson(raw)
    }

    fun getAlarmById(context: Context, alarmId: String): StoredAlarm? {
        return getAlarms(context).firstOrNull { it.alarmId == alarmId }
    }

    fun parseAlarmsJson(rawJson: String): List<StoredAlarm> {
        val out = mutableListOf<StoredAlarm>()
        try {
            val arr = JSONArray(rawJson)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("alarmId", "").trim()
                if (id.isEmpty()) continue
                val recList = mutableListOf<Int>()
                val recArr = obj.optJSONArray("recurrenceDays")
                if (recArr != null) {
                    for (j in 0 until recArr.length()) {
                        recList.add(recArr.optInt(j, -1))
                    }
                }
                val routinesObj = obj.optJSONObject("routines")
                val groupIdVal = if (obj.isNull("groupId")) null else obj.optString("groupId", "").ifEmpty { null }
                val linkedVal = if (obj.isNull("linkedEventTitle")) null else obj.optString("linkedEventTitle", "").ifEmpty { null }
                val soundUriVal = if (obj.isNull("soundUri")) null else obj.optString("soundUri", "").ifEmpty { null }
                val soundTitleVal = if (obj.isNull("soundTitle")) null else obj.optString("soundTitle", "").ifEmpty { null }

                out.add(
                    StoredAlarm(
                        alarmId = id,
                        groupId = groupIdVal,
                        label = obj.optString("label", "Wake up"),
                        purpose = obj.optString("purpose", "WAKE_UP"),
                        triggerAtUtc = obj.optLong("triggerAtUtc", 0L),
                        localDate = obj.optString("localDate", ""),
                        localTime = obj.optString("localTime", ""),
                        linkedEventTitle = linkedVal,
                        status = obj.optString("status", "SCHEDULED"),
                        enabled = obj.optBoolean("enabled", true),
                        recurrenceDays = recList.filter { it in 0..6 },
                        soundUri = soundUriVal,
                        soundTitle = soundTitleVal,
                        vibrate = obj.optBoolean("vibrate", true),
                        gradualVolume = obj.optBoolean("gradualVolume", false),
                        morningBrief = routinesObj?.optBoolean("morningBrief", false) ?: false,
                        spotifyAutoPlay = routinesObj?.optBoolean("spotifyAutoPlay", false) ?: false
                    )
                )
            }
        } catch (_: Exception) {
        }
        return out
    }

    fun updateAlarmStatus(context: Context, alarmId: String, newStatus: String, newTriggerAtUtc: Long? = null) {
        val current = getAlarms(context).map { alarm ->
            if (alarm.alarmId == alarmId) {
                alarm.copy(
                    status = newStatus,
                    triggerAtUtc = newTriggerAtUtc ?: alarm.triggerAtUtc
                )
            } else {
                alarm
            }
        }
        saveAlarms(context, current)
    }

    fun setPendingCheckin(context: Context, state: PendingCheckinState) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PENDING_ALARM_ID, state.alarmId)
            .putString(KEY_PENDING_PURPOSE, state.purpose)
            .putLong(KEY_PENDING_DISMISSED_AT, state.dismissedAtUtc)
            .putInt(KEY_PENDING_RETRY_COUNT, state.retryCount)
            .apply()
    }

    fun getPendingCheckin(context: Context): PendingCheckinState? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val alarmId = prefs.getString(KEY_PENDING_ALARM_ID, null) ?: return null
        val purpose = prefs.getString(KEY_PENDING_PURPOSE, "WAKE_UP") ?: "WAKE_UP"
        val dismissedAt = prefs.getLong(KEY_PENDING_DISMISSED_AT, 0L)
        val retryCount = prefs.getInt(KEY_PENDING_RETRY_COUNT, 0)
        if (dismissedAt <= 0L) return null
        return PendingCheckinState(alarmId, purpose, dismissedAt, retryCount)
    }

    fun clearPendingCheckin(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_PENDING_ALARM_ID)
            .remove(KEY_PENDING_PURPOSE)
            .remove(KEY_PENDING_DISMISSED_AT)
            .remove(KEY_PENDING_RETRY_COUNT)
            .apply()
    }
}
