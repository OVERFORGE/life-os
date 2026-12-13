package com.overforge.lifeos

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Android Quick Settings Tile for 1-tap Aven activation.
 * Uses API 34+ PendingIntent startActivityAndCollapse contract cleanly.
 */
class AvenQuickTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        val tile = qsTile ?: return
        tile.state = Tile.STATE_ACTIVE
        tile.label = "Aven"
        tile.updateTile()
    }

    override fun onClick() {
        super.onClick()

        val avenIntent = Intent(this, AvenActivity::class.java).apply {
            action = "com.overforge.lifeos.ACTION_SUMMON_AVEN"
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("mode", "voice")
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            1001,
            avenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        unlockAndRun {
            if (Build.VERSION.SDK_INT >= 34) {
                startActivityAndCollapse(pendingIntent)
            } else {
                @Suppress("DEPRECATION")
                @SuppressLint("StartActivityAndCollapseDeprecated")
                startActivityAndCollapse(avenIntent)
            }
        }
    }
}
