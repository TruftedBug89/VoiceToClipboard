package com.voicetoclipboard.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.voicetoclipboard.core.domain.WidgetStyle

data class VtcPalette(
    val style: WidgetStyle,
    val primary: Color,
    val primaryHover: Color,
    val background: Color,
    val surface: Color,
    val border: Color,
    val textMain: Color = Color(0xFFF3F4FA),
    val textDim: Color = Color(0xFFB1B6C6),
    val success: Color = Color(0xFF4ADE80),
    val warning: Color = Color(0xFFF59E0B),
    val error: Color = Color(0xFFFF5468)
)

object VtcPalettes {
    // Desktop settings surface tokens (styles/settings.css c852af0).
    private val desktopBg = Color(0xFF12141B)
    private val desktopSurface = Color(0xFF1B1E27)
    private val desktopLine = Color(0xFF30333E)

    val Crimson = VtcPalette(
        style = WidgetStyle.CRIMSON,
        primary = Color(0xFFE63946),
        primaryHover = Color(0xFFFF4D4D),
        background = desktopBg,
        surface = desktopSurface,
        border = desktopLine
    )

    val Ocean = VtcPalette(
        style = WidgetStyle.OCEAN,
        primary = Color(0xFF0EA5E9),
        primaryHover = Color(0xFF38BDF8),
        background = desktopBg,
        surface = desktopSurface,
        border = desktopLine
    )

    val Aurora = VtcPalette(
        style = WidgetStyle.AURORA,
        primary = Color(0xFFA855F7),
        primaryHover = Color(0xFFC084FC),
        background = desktopBg,
        surface = desktopSurface,
        border = desktopLine
    )

    val Terminal = VtcPalette(
        style = WidgetStyle.TERMINAL,
        primary = Color(0xFF00FF66),
        primaryHover = Color(0xFF55FF99),
        background = desktopBg,
        surface = desktopSurface,
        border = desktopLine
    )

    fun forStyle(style: WidgetStyle): VtcPalette = when (style) {
        WidgetStyle.CRIMSON -> Crimson
        WidgetStyle.OCEAN -> Ocean
        WidgetStyle.AURORA -> Aurora
        WidgetStyle.TERMINAL -> Terminal
    }
}

val LocalVtcPalette = staticCompositionLocalOf { VtcPalettes.Crimson }

@Composable
fun VtcTheme(
    widgetStyle: WidgetStyle,
    content: @Composable () -> Unit
) {
    val palette = VtcPalettes.forStyle(widgetStyle)
    val scheme = darkColorScheme(
        primary = palette.primary,
        onPrimary = Color.White,
        secondary = palette.primaryHover,
        background = palette.background,
        onBackground = palette.textMain,
        surface = palette.surface,
        onSurface = palette.textMain,
        surfaceVariant = palette.surface.copy(alpha = 0.8f),
        onSurfaceVariant = palette.textDim,
        outline = palette.border,
        error = palette.error
    )
    CompositionLocalProvider(LocalVtcPalette provides palette) {
        MaterialTheme(
            colorScheme = scheme,
            content = content
        )
    }
}
