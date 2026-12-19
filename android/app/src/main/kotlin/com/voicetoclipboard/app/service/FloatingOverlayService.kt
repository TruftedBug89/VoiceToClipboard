package com.voicetoclipboard.app.service

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.ImageButton
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.voicetoclipboard.app.MainActivity
import com.voicetoclipboard.app.VoiceApp
import com.voicetoclipboard.core.clipboard.PasteNotificationHelper
import com.voicetoclipboard.core.domain.HistoryEntry
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.domain.WidgetStyle
import com.voicetoclipboard.core.speech.WavEncoder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlin.math.abs

class FloatingOverlayService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var windowManager: WindowManager? = null
    private var bubbleView: ImageButton? = null
    private var params: WindowManager.LayoutParams? = null
    private var isRecording = false
    private var isTranscribing = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as? WindowManager
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as VoiceApp
        when (intent?.action) {
            ACTION_STOP_SERVICE -> {
                stopCaptureIfActive()
                app.container.overlayRunning.value = false
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_RECORD -> {
                if (!startForegroundSafe(if (isRecording) "Transcribing..." else "Floating bubble active")) {
                    app.container.overlayRunning.value = false
                    stopSelf()
                    return START_NOT_STICKY
                }
                app.container.overlayRunning.value = true
                attachBubbleIfPermitted()
                toggleCapture()
            }
            else -> {
                if (!startForegroundSafe("Floating bubble active")) {
                    app.container.overlayRunning.value = false
                    stopSelf()
                    return START_NOT_STICKY
                }
                app.container.overlayRunning.value = true
                attachBubbleIfPermitted()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        val app = application as VoiceApp
        app.container.overlayRunning.value = false
        if (isRecording) {
            isRecording = false
            app.container.audioCapture.requestStop()
        }
        detachBubble()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun startForegroundSafe(subtitle: String): Boolean {
        val hasMic = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) return false

        val app = application as VoiceApp
        val stopIntent = Intent(this, FloatingOverlayService::class.java).apply { action = ACTION_STOP_SERVICE }
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val notif = app.container.notifications.buildRecordingNotification(
            title = "VoiceToClipboard",
            subtitle = subtitle,
            stopIntent = stopIntent,
            openAppIntent = openIntent
        )
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    PasteNotificationHelper.NOTIF_RECORDING_ID,
                    notif,
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
                )
            } else {
                startForeground(PasteNotificationHelper.NOTIF_RECORDING_ID, notif)
            }
            true
        }.getOrElse { err ->
            app.container.logger.error("overlay", "Failed to start foreground microphone service", err)
            false
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachBubbleIfPermitted() {
        if (bubbleView != null) return
        if (!Settings.canDrawOverlays(this)) return
        val wm = windowManager ?: return
        val app = application as VoiceApp

        serviceScope.launch {
            val s = app.container.settingsStore.load()
            val accent = accentColorFor(s.widgetStyle)
            val button = ImageButton(this@FloatingOverlayService).apply {
                setImageResource(android.R.drawable.ic_btn_speak_now)
                setColorFilter(Color.WHITE)
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(accent)
                    setStroke(4, Color.argb(180, 255, 255, 255))
                }
                alpha = if (s.idleFadeEnabled) s.idleOpacity else 1f
                contentDescription = "VoiceToClipboard floating mic"
            }

            val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }

            val lp = WindowManager.LayoutParams(
                dp(58),
                dp(58),
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = 24
                y = 260
            }

            var initialX = 0
            var initialY = 0
            var touchX = 0f
            var touchY = 0f
            var moved = false

            button.setOnTouchListener { _, event ->
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        initialX = lp.x
                        initialY = lp.y
                        touchX = event.rawX
                        touchY = event.rawY
                        moved = false
                        button.alpha = 1f
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = (event.rawX - touchX).toInt()
                        val dy = (event.rawY - touchY).toInt()
                        if (abs(dx) > 8 || abs(dy) > 8) moved = true
                        lp.x = initialX + dx
                        lp.y = initialY + dy
                        runCatching { wm.updateViewLayout(button, lp) }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        if (!moved) toggleCapture()
                        else if (!isRecording && s.idleFadeEnabled) button.alpha = s.idleOpacity
                        true
                    }
                    else -> false
                }
            }

            runCatching {
                wm.addView(button, lp)
                bubbleView = button
                params = lp
            }
        }
    }

    private fun toggleCapture() {
        if (isTranscribing) return
        val app = application as VoiceApp
        if (!isRecording) {
            val ok = app.container.audioCapture.start(
                onBlock = { _, _ -> },
                onError = { err ->
                    isRecording = false
                    app.container.logger.error("overlay", err)
                }
            )
            if (ok) {
                isRecording = true
                startForegroundSafe("Listening...")
                bubbleView?.alpha = 1f
                serviceScope.launch {
                    if (app.container.settingsStore.load().playFinishSound) app.container.soundCues.playStart()
                }
            }
        } else {
            isRecording = false
            isTranscribing = true
            startForegroundSafe("Transcribing...")
            serviceScope.launch {
                try {
                    val settings = app.container.settingsStore.load()
                    if (settings.playFinishSound) app.container.soundCues.playStop()
                    val pcm = app.container.audioCapture.stopAndGetPcm()
                    if (pcm.isNotEmpty()) {
                        val startedAt = System.currentTimeMillis()
                        val result = if (settings.sttEngine == SttEngine.GEMINI) {
                            val wav = runCatching { WavEncoder.pcmToWav(pcm) }.getOrNull()
                            if (wav == null) {
                                if (settings.playFinishSound) app.container.soundCues.playError()
                                startForegroundSafe("Recording too long to encode")
                                if (settings.idleFadeEnabled) bubbleView?.alpha = settings.idleOpacity
                                return@launch
                            }
                            app.container.geminiTranscriber.transcribe(wav, "audio/wav", settings.uiLanguage)
                        } else {
                            val spec = ModelRegistry.getModel(settings.localModelKey)
                            val hint = spec?.let { ModelRegistry.languageHint(it, settings.localLanguage) } ?: "auto"
                            app.container.localSpeechEngine.transcribe(settings.localModelKey, pcm, WavEncoder.SAMPLE_RATE_16K, hint, settings.ecoMode)
                        }
                        if (result.success) {
                            app.container.deliveryRouter.deliver(result.text, settings)
                            if (settings.historyEnabled) {
                                app.container.historyRepository.add(
                                    HistoryEntry(
                                        id = "hist_${System.currentTimeMillis()}_${(1000..9999).random()}",
                                        text = result.text,
                                        timestampMs = System.currentTimeMillis(),
                                        engine = settings.sttEngine.wire,
                                        model = result.model ?: settings.localModelKey,
                                        lang = settings.uiLanguage.code,
                                        chars = result.text.length,
                                        durationMs = (System.currentTimeMillis() - startedAt).coerceAtLeast(0L)
                                    ),
                                    limit = settings.historyLimit
                                )
                            }
                            if (settings.playFinishSound) app.container.soundCues.playFinish()
                        } else if (settings.playFinishSound) {
                            app.container.soundCues.playError()
                        }
                    }
                    startForegroundSafe("Floating bubble active")
                    if (settings.idleFadeEnabled) bubbleView?.alpha = settings.idleOpacity
                } finally {
                    isTranscribing = false
                }
            }
        }
    }

    private fun stopCaptureIfActive() {
        if (!isRecording) return
        isRecording = false
        val app = application as VoiceApp
        serviceScope.launch { app.container.audioCapture.cancel() }
    }

    private fun detachBubble() {
        val view = bubbleView ?: return
        runCatching { windowManager?.removeView(view) }
        bubbleView = null
        params = null
    }

    private fun accentColorFor(style: WidgetStyle): Int = when (style) {
        WidgetStyle.CRIMSON -> Color.parseColor("#E63946")
        WidgetStyle.OCEAN -> Color.parseColor("#0EA5E9")
        WidgetStyle.AURORA -> Color.parseColor("#A855F7")
        WidgetStyle.TERMINAL -> Color.parseColor("#00FF66")
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        const val ACTION_START_OVERLAY = "com.voicetoclipboard.action.START_OVERLAY"
        const val ACTION_TOGGLE_RECORD = "com.voicetoclipboard.action.TOGGLE_RECORD"
        const val ACTION_STOP_SERVICE = "com.voicetoclipboard.action.STOP_SERVICE"
    }
}
