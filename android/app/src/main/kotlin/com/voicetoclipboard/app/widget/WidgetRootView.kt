package com.voicetoclipboard.app.widget

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.widget.ImageView
import android.widget.LinearLayout
import com.voicetoclipboard.app.theme.OverlayColors
import com.voicetoclipboard.app.theme.OverlayPalettes
import com.voicetoclipboard.core.domain.AppSettings
import kotlin.math.abs

/**
 * Root view of the persistent floating widget. Owns the themed orb, live caption HUD,
 * tiny quick-settings card, drag/snap gestures, and the visual state machine.
 */
@SuppressLint("ClickableViewAccessibility")
class WidgetRootView(
    context: Context,
    private val callbacks: Callbacks
) : LinearLayout(context) {

    interface Callbacks {
        fun onToggleRecording()
        fun onCancelRecording()
        fun onOpenCompactSettings()
        fun onCloseCompactSettings()
        fun onOpenFullApp()
        fun onOpenModelPicker()
        fun onHideWidget()
        fun onDragStart()
        fun onDragProgress(dx: Int, dy: Int)
        fun onDragEnd()
        fun onUpdateSettings(transform: (AppSettings) -> AppSettings)
    }

    val orb = WidgetOrbView(context)
    val caption = WidgetCaptionView(context)
    private val settingsButton = ImageView(context)
    private val captureRow = LinearLayout(context)
    val settingsPanel = WidgetSettingsPanel(context, callbacks)

    private var mode: WidgetMode = WidgetMode.IDLE
    private var lastCommittedCaption = ""
    private var settings: AppSettings = AppSettings()
    private var colors: OverlayColors = OverlayColors.DEFAULT
    private var idleOpacity: Float = 0.65f
    private var idleFadeEnabled: Boolean = true
    private var isRecordingOrBusy: Boolean = false
    private var settingsOpen: Boolean = false
    private var micLevel: Double = 0.0

    // Drag state.
    private var dragStartRawX = 0f
    private var dragStartRawY = 0f
    private var dragging = false
    private var downInsideOrb = false
    private var lastTouchDownAt = 0L
    private val touchSlop = context.dp(6)

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        clipChildren = false
        clipToPadding = false

        caption.layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = context.dp(6)
        }
        addView(caption)

        captureRow.orientation = HORIZONTAL
        captureRow.gravity = Gravity.CENTER_VERTICAL
        captureRow.layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        }
        orb.layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
        captureRow.addView(orb)

        val sideColumn = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginStart = context.dp(2)
            }
        }
        settingsButton.apply {
            setImageResource(android.R.drawable.ic_menu_preferences)
            setColorFilter(0xFFF3F4FA.toInt())
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = "Widget quick settings"
            layoutParams = LayoutParams(context.dp(26), context.dp(26))
            background = roundedBg(0xE6171A22.toInt(), context.dpF(13f), context.dp(1), 0x24FFFFFF)
            setPadding(context.dp(4), context.dp(4), context.dp(4), context.dp(4))
        }
        settingsButton.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastTouchDownAt = SystemClock.uptimeMillis()
                    true
                }
                MotionEvent.ACTION_MOVE -> true
                MotionEvent.ACTION_UP -> {
                    if (SystemClock.uptimeMillis() - lastTouchDownAt < 350) toggleSettingsPanel()
                    true
                }
                MotionEvent.ACTION_CANCEL -> true
                else -> false
            }
        }
        sideColumn.addView(settingsButton)
        captureRow.addView(sideColumn)
        addView(captureRow)

        settingsPanel.layoutParams = LayoutParams(context.dp(248), LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            topMargin = context.dp(8)
        }
        settingsPanel.visibility = GONE
        addView(settingsPanel)

        orb.setOnTouchListener { _, event -> handleOrbTouch(event) }
        caption.setOnTouchListener { _, event -> handleOrbTouch(event) }
        captureRow.setOnTouchListener { _, event -> handleOrbTouch(event) }

        // Long tap cancel is handled by the caption/row context; a small close chip appears while busy.
        applyIdleAlpha()
    }

    fun toggleSettingsPanel() {
        settingsOpen = !settingsOpen
        settingsPanel.visibility = if (settingsOpen) VISIBLE else GONE
        if (settingsOpen) {
            settingsPanel.bind(settings, colors)
            callbacks.onOpenCompactSettings()
        } else {
            callbacks.onCloseCompactSettings()
        }
        callbacks.onDragEnd() // request window resize to wrap content
        fadeTo(1f)
    }

    fun closeSettingsPanel() {
        if (!settingsOpen) return
        settingsOpen = false
        settingsPanel.visibility = GONE
        callbacks.onDragEnd()
        applyIdleAlpha()
    }

    fun updateSettingsInPlace(next: AppSettings) {
        bindSettings(next)
    }

    fun isSettingsOpen(): Boolean = settingsOpen

    fun bindSettings(next: AppSettings) {
        settings = next
        val style = next.widgetStyle
        colors = OverlayPalettes.forStyle(style)
        idleOpacity = if (next.idleFadeEnabled) next.idleOpacity else 1f
        idleFadeEnabled = next.idleFadeEnabled
        orb.applyTheme(style, colors)
        caption.applyColors(colors)
        settingsPanel.bind(next, colors)
        applyIdleAlpha()
        // Re-render current state with new theme colors.
        setMode(mode, lastRenderedText, lastRenderedDraft, lastRenderedError)
    }

    private var lastRenderedText: String = ""
    private var lastRenderedDraft: String = ""
    private var lastRenderedError: String? = null

    fun setMode(
        next: WidgetMode,
        text: String = lastRenderedText,
        draft: String = lastRenderedDraft,
        error: String? = lastRenderedError
    ) {
        mode = next
        lastRenderedText = text
        lastRenderedDraft = draft
        lastRenderedError = error
        orb.mode = next
        isRecordingOrBusy = next == WidgetMode.RECORDING || next == WidgetMode.TRANSCRIBING
        val (captionState, nextCommitted) = WidgetViewState.captionFor(next, text, draft, lastCommittedCaption, error)
        lastCommittedCaption = nextCommitted
        caption.applyColors(colors)
        caption.update(captionState, micLevel)
        if (next == WidgetMode.IDLE) {
            caption.visibility = GONE
        } else {
            caption.visibility = VISIBLE
        }
        applyIdleAlpha()
        fadeTo(1f)
    }

    fun updateMicLevel(level: Double) {
        micLevel = level
        orb.setMicLevel(level)
        caption.setMicLevel(level)
    }

    private fun applyIdleAlpha() {
        val target = when {
            isRecordingOrBusy || settingsOpen -> 1f
            idleFadeEnabled && mode == WidgetMode.IDLE -> idleOpacity
            else -> 1f
        }
        fadeTo(target)
    }

    private fun fadeTo(target: Float) {
        alpha = target
    }

    private fun handleOrbTouch(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                dragStartRawX = event.rawX
                dragStartRawY = event.rawY
                dragging = false
                downInsideOrb = event.y >= 0
                callbacks.onDragStart()
                fadeTo(1f)
                true
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = event.rawX - dragStartRawX
                val dy = event.rawY - dragStartRawY
                if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                    dragging = true
                }
                if (dragging) {
                    callbacks.onDragProgress(dx.toInt(), dy.toInt())
                }
                true
            }
            MotionEvent.ACTION_UP -> {
                if (dragging) {
                    callbacks.onDragEnd()
                } else if (downInsideOrb) {
                    if (mode == WidgetMode.RECORDING || mode == WidgetMode.IDLE || mode == WidgetMode.DONE || mode == WidgetMode.ERROR) {
                        callbacks.onToggleRecording()
                    }
                }
                dragging = false
                applyIdleAlpha()
                true
            }
            MotionEvent.ACTION_CANCEL -> {
                if (dragging) callbacks.onDragEnd()
                dragging = false
                applyIdleAlpha()
                true
            }
            else -> false
        }
    }
}
