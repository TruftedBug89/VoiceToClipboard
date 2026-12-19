package com.voicetoclipboard.core.clipboard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

class PasteNotificationHelper(private val context: Context) {
    private val manager: NotificationManager?
        get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = manager ?: return
        val recChannel = NotificationChannel(
            CHANNEL_RECORDING,
            "Active Recording",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Visible notification shown while the microphone is active"
            setShowBadge(false)
        }
        val resultChannel = NotificationChannel(
            CHANNEL_RESULTS,
            "Transcription Results",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Copied transcription alerts and quick paste actions"
        }
        mgr.createNotificationChannel(recChannel)
        mgr.createNotificationChannel(resultChannel)
    }

    fun buildRecordingNotification(
        title: String,
        subtitle: String,
        stopIntent: Intent,
        openAppIntent: Intent
    ): Notification {
        ensureChannels()
        val stopPending = PendingIntent.getService(
            context,
            REQ_STOP,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val openPending = PendingIntent.getActivity(
            context,
            REQ_OPEN,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CHANNEL_RECORDING)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPending)
            .build()
    }

    fun showResultToast(title: String, text: String, openAppIntent: Intent) {
        ensureChannels()
        val preview = if (text.length > 160) text.take(157) + "..." else text
        val openPending = PendingIntent.getActivity(
            context,
            REQ_RESULT,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_RESULTS)
            .setSmallIcon(android.R.drawable.ic_menu_edit)
            .setContentTitle(title)
            .setContentText(preview)
            .setStyle(NotificationCompat.BigTextStyle().bigText(preview))
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        runCatching {
            manager?.notify(NOTIF_RESULT_ID, notification)
        }
    }

    companion object {
        const val CHANNEL_RECORDING = "vtc_recording"
        const val CHANNEL_RESULTS = "vtc_results"
        const val NOTIF_RECORDING_ID = 4101
        const val NOTIF_RESULT_ID = 4102
        private const val REQ_STOP = 1001
        private const val REQ_OPEN = 1002
        private const val REQ_RESULT = 1003
    }
}
