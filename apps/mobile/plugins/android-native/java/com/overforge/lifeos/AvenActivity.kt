package com.overforge.lifeos

import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.bridge.Arguments
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * Dedicated transparent Android surface for Aven (Voice & Text modes).
 * Propagates updated summon mode across warm singleTask launches.
 */
class AvenActivity : ReactActivity() {

    override fun getMainComponentName(): String = "AvenTransient"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
    }

    override fun createReactActivityDelegate(): ReactActivityDelegate {
        return object : DefaultReactActivityDelegate(
            this,
            mainComponentName,
            fabricEnabled
        ) {
            override fun getLaunchOptions(): Bundle {
                val bundle = Bundle()
                val mode = intent?.getStringExtra("mode") ?: "voice"
                bundle.putString("initialMode", mode)
                return bundle
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)

        val nextMode = intent.getStringExtra("mode") ?: "voice"
        try {
            val reactContext = reactHost?.currentReactContext
            if (reactContext != null) {
                val params = Arguments.createMap().apply {
                    putString("mode", nextMode)
                }
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("AvenSurfaceModeChanged", params)
            }
        } catch (t: Throwable) {
            Log.w("AvenActivity", "Failed propagating new intent mode: ${t.message}")
        }
    }

    override fun onPause() {
        try {
            super.onPause()
        } catch (e: Throwable) {
            Log.w("AvenActivity", "Handled lifecycle onPause: ${e.message}")
        }
    }

    override fun onDestroy() {
        try {
            super.onDestroy()
        } catch (e: Throwable) {
            Log.w("AvenActivity", "Handled lifecycle onDestroy: ${e.message}")
        }
    }

    override fun finish() {
        super.finish()
        overridePendingTransition(0, android.R.anim.fade_out)
    }
}
