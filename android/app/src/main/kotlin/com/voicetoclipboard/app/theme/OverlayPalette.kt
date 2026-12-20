package com.voicetoclipboard.app.theme

import com.voicetoclipboard.core.domain.WidgetStyle

data class OverlayColors(
    val primary: Int,
    val primaryHover: Int,
    val bgGlass: Int,
    val borderGlass: Int,
    val textMain: Int,
    val textDim: Int,
    val success: Int,
    val danger: Int,
    val warning: Int,
    val panelBg: Int,
    val panelSurface: Int,
    val panelLine: Int
) {
    companion object {
        val DEFAULT = OverlayPalettes.forStyle(WidgetStyle.CRIMSON)
    }
}

/**
 * Widget tokens copied from the desktop stylesheet (base.css + themes.css, commit c852af0)
 * so the Android floating widget matches the latest desktop widget look.
 */
object OverlayPalettes {
    private const val TEXT_MAIN = 0xFFFFFFFF.toInt()
    private const val TEXT_DIM = 0xFFA0A0AB.toInt()
    private const val SUCCESS = 0xFF4ADE80.toInt()
    private const val DANGER = 0xFFFF5468.toInt()
    private const val WARNING = 0xFFF59E0B.toInt()
    private const val PANEL_BG = 0xFF171A22.toInt()
    private const val PANEL_SURFACE = 0xFF1B1E27.toInt()
    private const val PANEL_LINE = 0xFF30333E.toInt()

    private val Crimson = OverlayColors(
        primary = 0xFFE63946.toInt(),
        primaryHover = 0xFFFF4D4D.toInt(),
        bgGlass = 0xF2121218.toInt(),
        borderGlass = 0x24FFFFFF,
        textMain = TEXT_MAIN,
        textDim = TEXT_DIM,
        success = SUCCESS,
        danger = DANGER,
        warning = WARNING,
        panelBg = PANEL_BG,
        panelSurface = PANEL_SURFACE,
        panelLine = PANEL_LINE
    )

    private val Ocean = OverlayColors(
        primary = 0xFF0EA5E9.toInt(),
        primaryHover = 0xFF38BDF8.toInt(),
        bgGlass = 0xF0061826.toInt(),
        borderGlass = 0x2E7DC8FF,
        textMain = TEXT_MAIN,
        textDim = TEXT_DIM,
        success = SUCCESS,
        danger = DANGER,
        warning = WARNING,
        panelBg = PANEL_BG,
        panelSurface = PANEL_SURFACE,
        panelLine = PANEL_LINE
    )

    private val Aurora = OverlayColors(
        primary = 0xFFA855F7.toInt(),
        primaryHover = 0xFFC084FC.toInt(),
        bgGlass = 0xF0180C28.toInt(),
        borderGlass = 0x2EC084FC,
        textMain = TEXT_MAIN,
        textDim = TEXT_DIM,
        success = SUCCESS,
        danger = DANGER,
        warning = WARNING,
        panelBg = PANEL_BG,
        panelSurface = PANEL_SURFACE,
        panelLine = PANEL_LINE
    )

    private val Terminal = OverlayColors(
        primary = 0xFF00FF66.toInt(),
        primaryHover = 0xFF55FF99.toInt(),
        bgGlass = 0xEB05140A.toInt(),
        borderGlass = 0x5900FF66,
        textMain = TEXT_MAIN,
        textDim = TEXT_DIM,
        success = SUCCESS,
        danger = DANGER,
        warning = WARNING,
        panelBg = PANEL_BG,
        panelSurface = PANEL_SURFACE,
        panelLine = PANEL_LINE
    )

    fun forStyle(style: WidgetStyle): OverlayColors = when (style) {
        WidgetStyle.CRIMSON -> Crimson
        WidgetStyle.OCEAN -> Ocean
        WidgetStyle.AURORA -> Aurora
        WidgetStyle.TERMINAL -> Terminal
    }
}
