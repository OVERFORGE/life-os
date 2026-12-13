package com.overforge.lifeos

import android.content.Context
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * React Native <-> Native bridge for controlling AvenWakeWordService.
 */
class AvenWakeWordBridgeModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AvenWakeWordBridge"

    @ReactMethod
    fun startWakeWordService(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("aven_wake_word_prefs", Context.MODE_PRIVATE)
            prefs.edit()
                .putBoolean("experimental_wake_word_enabled", true)
                .putBoolean("wake_word_enabled", true)
                .apply()
            AvenWakeWordService.start(reactApplicationContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("WAKE_START_ERROR", "Failed to start wake word service", e)
        }
    }

    @ReactMethod
    fun stopWakeWordService(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("aven_wake_word_prefs", Context.MODE_PRIVATE)
            prefs.edit()
                .putBoolean("experimental_wake_word_enabled", false)
                .putBoolean("wake_word_enabled", false)
                .apply()
            AvenWakeWordService.stop(reactApplicationContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("WAKE_STOP_ERROR", "Failed to stop wake word service", e)
        }
    }

    @ReactMethod
    fun isWakeWordServiceRunning(promise: Promise) {
        val prefs = reactApplicationContext.getSharedPreferences("aven_wake_word_prefs", Context.MODE_PRIVATE)
        promise.resolve(prefs.getBoolean("wake_word_enabled", false))
    }
}
