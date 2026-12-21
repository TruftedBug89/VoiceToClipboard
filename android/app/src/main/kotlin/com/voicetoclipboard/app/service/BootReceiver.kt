package com.voicetoclipboard.app.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.voicetoclipboard.core.data.PreferencesSettingsStore

/**
 * Restores the persistent floating widget after boot or an app update, honoring the
 * user's overlayEnabled preference. Android 15+ blocks starting microphone foreground
 * services from BOOT_COMPLETED, so the widget starts with the non-microphone specialUse type.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Settings.canDrawOverlays(context)) return
        if (!PreferencesSettingsStore.isOverlayEnabledSync(context)) return
        val serviceIntent = Intent(context, FloatingOverlayService::class.java).apply {
            this.action = FloatingOverlayService.ACTION_SHOW_WIDGET
        }
        runCatching {
            ContextCompat.startForegroundService(context, serviceIntent)
        }
    }
}
