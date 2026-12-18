package com.overforge.lifeos

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class LifeOsAlarmRingingActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        @Suppress("DEPRECATION")
        window.addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        )

        val alarmId = intent.getStringExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID) ?: ""
        val label = intent.getStringExtra(LifeOsAlarmReceiver.EXTRA_LABEL) ?: "Wake up"
        val purpose = intent.getStringExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE) ?: "WAKE_UP"
        val linkedEvent = intent.getStringExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT) ?: ""
        val nowTime = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#111113"))
            setPadding(64, 96, 64, 96)
        }

        val badge = TextView(this).apply {
            text = if (purpose == "NAP_WAKE") "NAP WAKE" else "LIFEOS ALARM"
            setTextColor(Color.parseColor("#D98B2B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
            letterSpacing = 0.2f
            gravity = Gravity.CENTER
        }

        val timeView = TextView(this).apply {
            text = nowTime
            setTextColor(Color.parseColor("#F5E6C8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 68f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 12)
        }

        val labelView = TextView(this).apply {
            text = label
            setTextColor(Color.parseColor("#F7F5F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            gravity = Gravity.CENTER
        }

        root.addView(badge)
        root.addView(timeView)
        root.addView(labelView)

        if (linkedEvent.isNotEmpty()) {
            val eventView = TextView(this).apply {
                text = linkedEvent
                setTextColor(Color.parseColor("#85827A"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                gravity = Gravity.CENTER
                setPadding(0, 8, 0, 0)
            }
            root.addView(eventView)
        }

        val spacer = LinearLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                120
            )
        }
        root.addView(spacer)

        val dismissBtn = Button(this).apply {
            text = "Dismiss"
            setTextColor(Color.parseColor("#111113"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Typeface.DEFAULT_BOLD
            isAllCaps = false
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D98B2B"))
                cornerRadius = 48f
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                150
            ).apply {
                bottomMargin = 28
            }
            setOnClickListener {
                val i = Intent(this@LifeOsAlarmRingingActivity, LifeOsAlarmReceiver::class.java).apply {
                    action = LifeOsAlarmReceiver.ACTION_ALARM_DISMISS
                    putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
                    putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
                }
                sendBroadcast(i)
                finish()
            }
        }

        val snoozeBtn = Button(this).apply {
            text = "Snooze 10 min"
            setTextColor(Color.parseColor("#F5E6C8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            isAllCaps = false
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#17171A"))
                setStroke(2, Color.parseColor("#2A2B32"))
                cornerRadius = 48f
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                136
            )
            setOnClickListener {
                val i = Intent(this@LifeOsAlarmRingingActivity, LifeOsAlarmReceiver::class.java).apply {
                    action = LifeOsAlarmReceiver.ACTION_ALARM_SNOOZE
                    putExtra(LifeOsAlarmReceiver.EXTRA_ALARM_ID, alarmId)
                    putExtra(LifeOsAlarmReceiver.EXTRA_LABEL, label)
                    putExtra(LifeOsAlarmReceiver.EXTRA_PURPOSE, purpose)
                    putExtra(LifeOsAlarmReceiver.EXTRA_LINKED_EVENT, linkedEvent)
                }
                sendBroadcast(i)
                finish()
            }
        }

        root.addView(dismissBtn)
        root.addView(snoozeBtn)
        setContentView(root)
    }
}
