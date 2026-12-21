package com.voicetoclipboard.app.service

import android.Manifest
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.WindowManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.voicetoclipboard.app.MainActivity
import com.voicetoclipboard.app.VoiceApp
import com.voicetoclipboard.app.widget.WidgetMode
import com.voicetoclipboard.app.widget.WidgetRootView
import com.voicetoclipboard.app.widget.WidgetSessionListener
import com.voicetoclipboard.app.widget.WidgetSessionRunner
import com.voicetoclipboard.core.clipboard.PasteNotificationHelper
import com.voicetoclipboard.core.domain.AppSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * Persistent floating widget service. Shows the draggable themed mic widget over all apps,
 * captures tap-to-dictate, live caption HUD, compact quick settings, and remembers its
 * anchored position. It runs as a low-importance foreground service without microphone type
 * while idle, so it stays alive when the app is in the background on Android 14+.
 */
class FloatingOverlayService : Service(), WidgetSessionListener {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var windowManager: WindowManager? = null
    private var root: WidgetRootView? = null
    private var params: WindowManager.LayoutParams? = null
    private var runner: WidgetSessionRunner? = null
    private var currentMode: WidgetMode = WidgetMode.IDLE
    private var currentSettings = AppSettings()
    private var recordingActive = false
    private var visible = false
    private var attaching = false
    private var dragging = false
    private var settingsCollectJob: Job? = null
    private var screenChangeReceiver: BroadcastReceiver? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as? WindowManager
        runner = WidgetSessionRunner(application as VoiceApp, this)
        registerScreenReceiver()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as VoiceApp
        when (intent?.action) {
            ACTION_STOP_SERVICE -> {
                stopCapture()
                hideWidget()
                app.container.overlayRunning.value = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_RECORD -> {
                if (!ensureForeground()) {
                    app.container.overlayRunning.value = false
                    stopSelf()
                    return START_NOT_STICKY
                }
                app.container.overlayRunning.value = true
                showWidget()
                toggleCapture()
                return START_STICKY
            }
            ACTION_SHOW_WIDGET -> {
                if (!ensureForeground()) {
                    app.container.overlayRunning.value = false
                    stopSelf()
                    return START_NOT_STICKY
                }
                app.container.overlayRunning.value = true
                showWidget()
                return START_STICKY
            }
            else -> {
                // START_STICKY restart after process death: bring the widget back.
                if (!ensureForeground()) {
                    app.container.overlayRunning.value = false
                    stopSelf()
                    return START_NOT_STICKY
                }
                app.container.overlayRunning.value = true
                showWidget()
                return START_STICKY
            }
        }
    }

    override fun onDestroy() {
        val app = application as VoiceApp
        app.container.overlayRunning.value = false
        stopCapture()
        hideWidget()
        runner?.dispose()
        runner = null
        unregisterScreenReceiver()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun ensureForeground(): Boolean {
        val app = application as VoiceApp
        if (!Settings.canDrawOverlays(this)) {
            app.container.logger.warn("overlay", "Overlay permission missing; widget cannot start")
            return false
        }
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val hideIntent = Intent(this, FloatingOverlayService::class.java).apply { action = ACTION_STOP_SERVICE }
        val notif = app.container.notifications.buildWidgetNotification(
            title = "VoiceToClipboard",
            subtitle = if (recordingActive) "Recording from floating widget" else "Floating widget active",
            stopIntent = hideIntent,
            openAppIntent = openIntent
        )
        return runCatching {
            val baseType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            } else {
                0
            }
            val hasMic = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            val fullType = if (recordingActive && hasMic && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                baseType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                baseType
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val upgraded = runCatching {
                    ServiceCompat.startForeground(this, PasteNotificationHelper.NOTIF_WIDGET_ID, notif, fullType)
                }
                if (upgraded.isFailure && fullType != baseType) {
                    ServiceCompat.startForeground(this, PasteNotificationHelper.NOTIF_WIDGET_ID, notif, baseType)
                } else {
                    upgraded.getOrThrow()
                }
            } else {
                startForeground(PasteNotificationHelper.NOTIF_WIDGET_ID, notif)
            }
            true
        }.getOrElse { err ->
            app.container.logger.error("overlay", "Failed to start widget foreground service", err)
            false
        }
    }

    private fun showWidget() {
        if (visible || attaching) return
        val wm = windowManager ?: return
        if (!Settings.canDrawOverlays(this)) return
        attaching = true
        val app = application as VoiceApp

        serviceScope.launch {
            try {
                val settings = runCatching { app.container.settingsStore.load() }.getOrNull() ?: AppSettings()
                currentSettings = settings
                if (!settings.overlayEnabled && !recordingActive) {
                    stopSelf()
                    return@launch
                }
                val view = WidgetRootView(this@FloatingOverlayService, callbacks)
                root = view
                view.bindSettings(settings)
                if (currentMode != WidgetMode.IDLE) {
                    view.setMode(currentMode, lastText, lastDraft, lastError)
                }
                val lp = OverlayWindowPositioner.createParams(resources, settings)
                val added = runCatching { wm.addView(view, lp); true }.getOrElse { err ->
                    app.container.logger.error("overlay", "Failed to attach floating widget", err)
                    false
                }
                if (!added) {
                    root = null
                    return@launch
                }
                params = lp
                visible = true
                lastPersistedNormX = settings.widgetX
                lastPersistedNormY = settings.widgetY
                collectSettings()
            } finally {
                attaching = false
            }
        }
    }

    private fun collectSettings() {
        if (settingsCollectJob?.isActive == true) return
        val app = application as VoiceApp
        settingsCollectJob = serviceScope.launch {
            app.container.settingsStore.settingsFlow.collectLatest { next ->
                currentSettings = next
                val lp = params
                val view = root
                if (next.overlayEnabled) {
                    if (!visible && !attaching) showWidget()
                    if (lp != null && view != null) {
                        view.bindSettings(next)
                        val selfPosEcho = abs(next.widgetX - lastPersistedNormX) < 0.002f &&
                            abs(next.widgetY - lastPersistedNormY) < 0.002f
                        if (!dragging && !selfPosEcho) {
                            OverlayWindowPositioner.applyNormalized(resources, next, lp, view, windowManager)
                        }
                    }
                } else if (!recordingActive) {
                    stopSelf()
                }
            }
        }
    }

    private val callbacks = object : WidgetRootView.Callbacks {
        override fun onToggleRecording() = toggleCapture()

        override fun onCancelRecording() {
            runner?.cancel()
            recordingActive = false
            currentMode = WidgetMode.IDLE
            root?.setMode(WidgetMode.IDLE, "", "")
            ensureForeground()
        }

        override fun onOpenCompactSettings() {
            root?.setMode(currentMode, lastText, lastDraft, lastError)
        }

        override fun onCloseCompactSettings() {
            root?.closeSettingsPanel()
        }

        override fun onOpenFullApp() {
            root?.closeSettingsPanel()
            val intent = Intent(this@FloatingOverlayService, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            runCatching { startActivity(intent) }
        }

        override fun onOpenModelPicker() {
            root?.closeSettingsPanel()
            val intent = Intent(this@FloatingOverlayService, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MainActivity.EXTRA_OPEN_MODEL_PICKER, true)
            }
            runCatching { startActivity(intent) }
        }

        override fun onHideWidget() {
            root?.closeSettingsPanel()
            stopCapture()
            hideWidget()
            (application as VoiceApp).container.overlayRunning.value = false
            serviceScope.launch {
                runCatching { (application as VoiceApp).container.settingsStore.update { it.copy(overlayEnabled = false) } }
            }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }

        override fun onDragProgress(dx: Int, dy: Int) {
            val lp = params ?: return
            val view = root ?: return
            lp.x = dragOriginX + dx
            lp.y = dragOriginY + dy
            runCatching { windowManager?.updateViewLayout(view, lp) }
        }

        override fun onDragStart() {
            val lp = params ?: return
            dragging = true
            dragOriginX = lp.x
            dragOriginY = lp.y
        }

        override fun onDragEnd() {
            dragging = false
            submitPosition()
            root?.post { resizeToFit() }
        }

        override fun onLayoutChanged() {
            root?.post { resizeToFit() }
        }

        override fun onUpdateSettings(transform: (AppSettings) -> AppSettings) {
            val app = application as VoiceApp
            serviceScope.launch {
                val updated = runCatching { app.container.settingsStore.update(transform) }.getOrNull() ?: return@launch
                currentSettings = updated
                root?.updateSettingsInPlace(updated)
            }
        }
    }

    private var dragOriginX = 0
    private var dragOriginY = 0
    private var lastSavedX = -1
    private var lastSavedY = -1
    private var lastPersistedNormX = -1f
    private var lastPersistedNormY = 0.32f
    private var lastText = ""
    private var lastDraft = ""
    private var lastError: String? = null

    private fun submitPosition() {
        val lp = params ?: return
        val view = root ?: return
        val (normX, normY) = OverlayWindowPositioner.clampAndNormalize(resources, lp, view, windowManager)
        if (lp.x == lastSavedX && lp.y == lastSavedY) return
        lastSavedX = lp.x
        lastSavedY = lp.y
        lastPersistedNormX = normX
        lastPersistedNormY = normY
        val app = application as VoiceApp
        serviceScope.launch {
            runCatching {
                app.container.settingsStore.update { it.copy(widgetX = normX, widgetY = normY) }
            }
        }
    }

    private fun resizeToFit() {
        val view = root ?: return
        val lp = params ?: return
        OverlayWindowPositioner.wrapAndClamp(resources, lp, view, windowManager)
    }

    private fun toggleCapture() {
        if (currentMode == WidgetMode.TRANSCRIBING) return
        if (!recordingActive) {
            val hasMic = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasMic) {
                currentMode = WidgetMode.ERROR
                lastError = "Microphone permission denied"
                root?.setMode(WidgetMode.ERROR, "", "", lastError)
                return
            }
            recordingActive = true
            ensureForeground()
            runner?.start()
        } else {
            recordingActive = false
            runner?.stop()
        }
    }

    private fun stopCapture() {
        if (recordingActive) {
            recordingActive = false
            runner?.cancel()
        }
        currentMode = WidgetMode.IDLE
        root?.setMode(WidgetMode.IDLE, "", "")
    }

    override fun onWidgetPhase(phase: WidgetMode, text: String, draft: String, error: String?) {
        currentMode = phase
        lastText = text
        lastDraft = draft
        lastError = error
        if (phase == WidgetMode.DONE || phase == WidgetMode.ERROR) {
            recordingActive = false
        }
        root?.setMode(phase, text, draft, error)
        if (phase == WidgetMode.RECORDING) root?.post { resizeToFit() }
        ensureForeground()
        if (phase == WidgetMode.DONE) {
            root?.postDelayed({
                if (currentMode == WidgetMode.DONE) {
                    currentMode = WidgetMode.IDLE
                    lastText = ""
                    lastDraft = ""
                    lastError = null
                    root?.setMode(WidgetMode.IDLE, "", "")
                }
            }, 2400)
        }
    }

    override fun onWidgetLevel(level: Double) {
        root?.updateMicLevel(level)
    }

    private fun hideWidget() {
        settingsCollectJob?.cancel()
        settingsCollectJob = null
        attaching = false
        val view = root ?: return
        runCatching { windowManager?.removeView(view) }
        root = null
        params = null
        visible = false
    }

    private fun registerScreenReceiver() {
        if (screenChangeReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (!visible) return
                root?.post { resizeToFit(); submitPosition() }
            }
        }
        screenChangeReceiver = receiver
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_CONFIGURATION_CHANGED)
        }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                registerReceiver(receiver, filter)
            }
        }
    }

    private fun unregisterScreenReceiver() {
        screenChangeReceiver?.let { runCatching { unregisterReceiver(it) } }
        screenChangeReceiver = null
    }

    companion object {
        const val ACTION_SHOW_WIDGET = "com.voicetoclipboard.action.SHOW_WIDGET"
        const val ACTION_TOGGLE_RECORD = "com.voicetoclipboard.action.TOGGLE_RECORD"
        const val ACTION_STOP_SERVICE = "com.voicetoclipboard.action.STOP_SERVICE"
    }
}
