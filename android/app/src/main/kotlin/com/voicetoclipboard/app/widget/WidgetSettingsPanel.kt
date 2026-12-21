package com.voicetoclipboard.app.widget

import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import com.voicetoclipboard.app.theme.OverlayColors
import com.voicetoclipboard.app.theme.OverlayPalettes
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.AutotypeMethod
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.OutputMode
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.domain.WidgetStyle
import kotlin.math.roundToInt

/**
 * Tiny settings card embedded in the persistent floating widget. It mirrors the most-used
 * desktop settings (engine, model, live typing, eco mode, output action, auto-stop, sound,
 * widget style, idle fade) without leaving the overlay.
 */
class WidgetSettingsPanel(
    context: Context,
    private val callbacks: WidgetRootView.Callbacks
) : LinearLayout(context) {
    private val content = LinearLayout(context)
    private var colors: OverlayColors = OverlayColors.DEFAULT
    private var settings: AppSettings = AppSettings()
    private var suppressCallbacks = false

    private var modelValue: TextView? = null
    private var opacityValue: TextView? = null

    init {
        orientation = VERTICAL
        gravity = Gravity.TOP
        setPadding(context.dp(12), context.dp(10), context.dp(12), context.dp(12))
        content.orientation = VERTICAL
        addView(content, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    fun bind(s: AppSettings, c: OverlayColors) {
        val sameVisual = content.childCount > 0 &&
            s.sttEngine == settings.sttEngine &&
            s.localTier == settings.localTier &&
            s.geminiModel == settings.geminiModel &&
            s.outputMode == settings.outputMode &&
            s.autotypeMethod == settings.autotypeMethod &&
            s.liveDictation == settings.liveDictation &&
            s.ecoMode == settings.ecoMode &&
            s.autoStopEnabled == settings.autoStopEnabled &&
            s.playFinishSound == settings.playFinishSound &&
            s.alwaysCopyToClipboard == settings.alwaysCopyToClipboard &&
            s.widgetStyle == settings.widgetStyle &&
            s.idleFadeEnabled == settings.idleFadeEnabled &&
            kotlin.math.abs(s.idleOpacity - settings.idleOpacity) < 0.001f &&
            c == colors
        if (sameVisual) return
        settings = s
        colors = c
        suppressCallbacks = true
        background = roundedBg(
            color = colors.panelBg,
            radiusPx = context.dpF(16f),
            strokeWidth = context.dp(1),
            strokeColor = withAlpha(colors.primary, 0x66)
        )
        rebuild()
        suppressCallbacks = false
    }

    private fun rebuild() {
        content.removeAllViews()

        // Header row.
        val header = context.horizontalLayout()
        header.addView(
            context.widgetTextView("Quick settings", 13f, colors.textMain, bold = true),
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
        )
        val expand = context.widgetTextView("Full app", 10f, colors.primaryHover, bold = true).apply {
            setPadding(context.dp(8), context.dp(4), context.dp(8), context.dp(4))
            background = roundedBg(withAlpha(colors.primary, 0x33), context.dpF(99f))
            onClick { callbacks.onOpenFullApp() }
        }
        header.addView(expand)
        val close = context.widgetTextView("\u2715", 12f, colors.textDim, bold = true).apply {
            setPadding(context.dp(8), context.dp(4), context.dp(8), context.dp(4))
            onClick { callbacks.onCloseCompactSettings() }
        }
        header.addView(close, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            marginStart = context.dp(6)
        })
        content.addView(header)

        // Engine selector.
        val engineRow = context.horizontalLayout()
        val engineOffline = chip("Offline", settings.sttEngine == SttEngine.LOCAL) {
            callbacks.onUpdateSettings { it.copy(sttEngine = SttEngine.LOCAL) }
        }
        val engineGemini = chip("Gemini", settings.sttEngine == SttEngine.GEMINI) {
            callbacks.onUpdateSettings { it.copy(sttEngine = SttEngine.GEMINI) }
        }
        engineRow.addView(engineOffline, chipParams(0))
        engineRow.addView(engineGemini, chipParams(context.dp(6)))
        content.addView(engineRow, rowParams())

        // Model row.
        val modelRow = context.horizontalLayout().apply {
            background = roundedBg(colors.panelSurface, context.dpF(9f), context.dp(1), colors.panelLine)
            setPadding(context.dp(10), context.dp(7), context.dp(10), context.dp(7))
            onClick { callbacks.onOpenModelPicker() }
        }
        modelValue = context.widgetTextView(currentModelLabel(), 11f, colors.textMain).apply {
            gravity = Gravity.START
        }
        modelRow.addView(modelValue, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        modelRow.addView(context.widgetTextView("Change", 10f, colors.primaryHover, bold = true))
        content.addView(modelRow, rowParams(context.dp(8)))

        // Output mode chips.
        context.widgetTextView("After transcription", 10f, colors.textDim, bold = true).let {
            content.addView(it, rowParams(context.dp(9)))
        }
        val outputRow = context.horizontalLayout()
        OutputMode.entries.forEachIndexed { index, mode ->
            val label = when (mode) {
                OutputMode.CLIPBOARD -> "Copy"
                OutputMode.AUTOTYPE -> "Type"
                OutputMode.BUBBLE -> "Bubble"
                OutputMode.TOAST -> "Toast"
            }
            val chip = chip(label, settings.outputMode == mode) {
                callbacks.onUpdateSettings { it.copy(outputMode = mode) }
            }
            outputRow.addView(chip, chipParams(if (index == 0) 0 else context.dp(4), weight = 1f))
        }
        content.addView(outputRow, rowParams(context.dp(4)))

        // Switches.
        addSwitchRow("Type as you speak", settings.liveDictation) { enabled ->
            callbacks.onUpdateSettings { it.copy(liveDictation = enabled) }
        }
        addSwitchRow("Release memory after dictation", settings.ecoMode) { enabled ->
            callbacks.onUpdateSettings { it.copy(ecoMode = enabled) }
        }
        addSwitchRow("Auto-stop on silence", settings.autoStopEnabled) { enabled ->
            callbacks.onUpdateSettings { it.copy(autoStopEnabled = enabled) }
        }
        addSwitchRow("Sound cues", settings.playFinishSound) { enabled ->
            callbacks.onUpdateSettings { it.copy(playFinishSound = enabled) }
        }
        addSwitchRow("Always copy result", settings.alwaysCopyToClipboard) { enabled ->
            callbacks.onUpdateSettings { it.copy(alwaysCopyToClipboard = enabled) }
        }

        // Autotype method chips only when autotype is selected.
        if (settings.outputMode == OutputMode.AUTOTYPE) {
            val methodRow = context.horizontalLayout()
            AutotypeMethod.entries.forEachIndexed { index, method ->
                methodRow.addView(
                    chip(
                        if (method == AutotypeMethod.UNICODE) "Unicode" else "Paste",
                        settings.autotypeMethod == method
                    ) { callbacks.onUpdateSettings { it.copy(autotypeMethod = method) } },
                    chipParams(if (index == 0) 0 else context.dp(4), weight = 1f)
                )
            }
            content.addView(methodRow, rowParams(context.dp(4)))
        }

        // Widget style swatches.
        val styleRow = context.horizontalLayout()
        WidgetStyle.entries.forEach { style ->
            val dot = View(context).apply {
                background = roundedBg(
                    OverlayPalettes.forStyle(style).primary,
                    context.dpF(99f),
                    if (settings.widgetStyle == style) context.dp(2) else context.dp(1),
                    if (settings.widgetStyle == style) 0xFFFFFFFF.toInt() else colors.panelLine
                )
                onClick {
                    callbacks.onUpdateSettings { it.copy(widgetStyle = style) }
                }
            }
            styleRow.addView(dot, LayoutParams(context.dp(24), context.dp(24)).apply {
                marginEnd = context.dp(8)
            })
        }
        styleRow.addView(
            context.widgetTextView("Style", 10f, colors.textDim, bold = true),
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
        )
        content.addView(styleRow, rowParams(context.dp(10)))

        // Idle fade toggle + opacity row.
        addSwitchRow("Fade when idle", settings.idleFadeEnabled) { enabled ->
            callbacks.onUpdateSettings { it.copy(idleFadeEnabled = enabled) }
        }
        val opacityRow = context.horizontalLayout()
        opacityRow.addView(
            context.widgetTextView("Idle opacity", 10f, colors.textDim),
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
        )
        opacityValue = context.widgetTextView("${(settings.idleOpacity * 100).roundToInt()}%", 10f, colors.textMain, bold = true)
        opacityRow.addView(opacityValue)
        content.addView(opacityRow, rowParams(context.dp(6)))
        val slider = android.widget.SeekBar(context).apply {
            max = 80
            progress = (((settings.idleOpacity - 0.1f) / 0.8f) * 80f).roundToInt().coerceIn(0, 80)
            var pendingOpacity = settings.idleOpacity
            setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: android.widget.SeekBar?, value: Int, fromUser: Boolean) {
                    if (!fromUser || suppressCallbacks) return
                    pendingOpacity = 0.1f + (value / 80f) * 0.8f
                    opacityValue?.text = "${(pendingOpacity * 100f).roundToInt()}%"
                }
                override fun onStartTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
                override fun onStopTrackingTouch(seekBar: android.widget.SeekBar?) {
                    if (suppressCallbacks) return
                    val commit = pendingOpacity
                    callbacks.onUpdateSettings { it.copy(idleOpacity = commit) }
                }
            })
        }
        content.addView(slider, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        // Footer actions.
        val footer = context.horizontalLayout()
        footer.addView(
            context.widgetTextView("Hide widget", 10f, colors.danger, bold = true).apply {
                setPadding(context.dp(6), context.dp(5), context.dp(6), context.dp(5))
                onClick { callbacks.onHideWidget() }
            },
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
        )
        footer.addView(
            context.widgetTextView("Reset opacity", 10f, colors.textDim, bold = true).apply {
                setPadding(context.dp(6), context.dp(5), context.dp(6), context.dp(5))
                onClick { callbacks.onUpdateSettings { it.copy(idleOpacity = 0.65f) } }
            }
        )
        content.addView(footer, rowParams(context.dp(8)))
    }

    private fun currentModelLabel(): String {
        if (settings.sttEngine == SttEngine.GEMINI) return settings.geminiModel
        val spec = ModelRegistry.getModel(settings.localModelKey)
        return spec?.name ?: settings.localModelKey
    }

    private fun chip(label: String, selected: Boolean, onClick: () -> Unit): TextView =
        context.widgetTextView(label, 10.5f, if (selected) 0xFFFFFFFF.toInt() else colors.textDim, bold = selected).apply {
            gravity = Gravity.CENTER
            background = roundedBg(
                if (selected) withAlpha(colors.primary, 0x59) else colors.panelSurface,
                context.dpF(7f),
                context.dp(1),
                if (selected) colors.primaryHover else colors.panelLine
            )
            setPadding(context.dp(6), context.dp(6), context.dp(6), context.dp(6))
            setOnClickListener { onClick() }
        }

    private fun addSwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit): CheckBox {
        val box = CheckBox(context).apply {
            text = label
            setTextColor(colors.textMain)
            textSize = 11f
            isChecked = checked
            buttonTintList = android.content.res.ColorStateList.valueOf(colors.primary)
            setPadding(0, 0, 0, 0)
            setOnCheckedChangeListener { _, value ->
                if (!suppressCallbacks) onChange(value)
            }
        }
        content.addView(box, rowParams(context.dp(4)))
        return box
    }

    private fun rowParams(top: Int = 0): LayoutParams =
        LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
            topMargin = top
        }

    private fun chipParams(startMargin: Int, weight: Float? = null): LayoutParams =
        if (weight != null) {
            LayoutParams(0, LayoutParams.WRAP_CONTENT, weight).apply { marginStart = startMargin }
        } else {
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = startMargin }
        }
}
