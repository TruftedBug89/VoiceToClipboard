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
    val textMain: Color = Color(0xFFF5F5F7),
    val textDim: Color = Color(0xFFA0A0AB),
    val success: Color = Color(0xFF10B981),
    val warning: Color = Color(0xFFF59E0B),
    val error: Color = Color(0xFFEF4444)
)

object VtcPalettes {
    val Crimson = VtcPalette(
        style = WidgetStyle.CRIMSON,
        primary = Color(0xFFE63946),
        primaryHover = Color(0xFFFF5A67),
        background = Color(0xFF0E0B10),
        surface = Color(0xFF1A141D),
        border = Color(0x33FF8FA3)
    )

    val Ocean = VtcPalette(
        style = WidgetStyle.OCEAN,
        primary = Color(0xFF0EA5E9),
        primaryHover = Color(0xFF38BDF8),
        background = Color(0xFF04121E),
        surface = Color(0xFF061826),
        border = Color(0x2E7DC8FF)
    )

    val Aurora = VtcPalette(
        style = WidgetStyle.AURORA,
        primary = Color(0xFFA855F7),
        primaryHover = Color(0xFFC084FC),
        background = Color(0xFF10071C),
        surface = Color(0xFF180C28),
        border = Color(0x2EC084FC)
    )

    val Terminal = VtcPalette(
        style = WidgetStyle.TERMINAL,
        primary = Color(0xFF00FF66),
        primaryHover = Color(0xFF55FF99),
        background = Color(0xFF030D07),
        surface = Color(0xFF05140A),
        border = Color(0x5900FF66)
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
