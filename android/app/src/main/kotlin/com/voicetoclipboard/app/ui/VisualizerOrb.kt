package com.voicetoclipboard.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.voicetoclipboard.app.theme.LocalVtcPalette
import com.voicetoclipboard.core.domain.RecordingPhase
import com.voicetoclipboard.core.domain.WidgetStyle
import kotlin.math.PI
import kotlin.math.sin

@Composable
fun VisualizerOrb(
    phase: RecordingPhase,
    level: Double,
    smoothMotion: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalVtcPalette.current
    val isActive = phase == RecordingPhase.RECORDING || phase == RecordingPhase.TRANSCRIBING
    val spinPhase = if (isActive) {
        val transition = rememberInfiniteTransition(label = "vtc_orb")
        val value by transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = if (phase == RecordingPhase.TRANSCRIBING) 850 else 2200, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "spin"
        )
        value
    } else {
        0f
    }

    val normLevel = (level / 120.0).coerceIn(0.0, 1.0).toFloat()
    val pulseScale = if (smoothMotion && phase == RecordingPhase.RECORDING) {
        1f + normLevel * 0.25f + sin(spinPhase * 2f * PI.toFloat()) * 0.04f
    } else if (phase == RecordingPhase.RECORDING) {
        1f + normLevel * 0.14f
    } else {
        1f
    }

    val coreWidth = when (palette.style) {
        WidgetStyle.OCEAN -> 148.dp
        WidgetStyle.AURORA -> 124.dp
        WidgetStyle.TERMINAL -> 118.dp
        WidgetStyle.CRIMSON -> 118.dp
    }
    val coreHeight = when (palette.style) {
        WidgetStyle.OCEAN -> 92.dp
        WidgetStyle.AURORA -> 124.dp
        WidgetStyle.TERMINAL -> 118.dp
        WidgetStyle.CRIMSON -> 118.dp
    }

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(210.dp)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick
            )
    ) {
        Canvas(modifier = Modifier.size(210.dp)) {
            val center = Offset(size.width / 2f, size.height / 2f)
            val w = coreWidth.toPx() * pulseScale
            val h = coreHeight.toPx() * pulseScale

            // Outer sonar rings when recording
            if (phase == RecordingPhase.RECORDING && smoothMotion) {
                for (i in 0..2) {
                    val p = (spinPhase + i / 3f) % 1f
                    val ringScale = 1f + p * 0.72f
                    val alpha = (1f - p) * 0.55f
                    drawThemedShape(
                        style = palette.style,
                        center = center,
                        w = w * ringScale,
                        h = h * ringScale,
                        color = palette.primaryHover.copy(alpha = alpha),
                        strokeWidth = 2.dp.toPx()
                    )
                }
            }

            // Ambient aura glow
            val auraRadius = maxOf(w, h) * 0.85f
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        palette.primary.copy(alpha = if (phase == RecordingPhase.RECORDING) 0.45f else 0.18f),
                        Color.Transparent
                    ),
                    center = center,
                    radius = auraRadius
                ),
                radius = auraRadius,
                center = center
            )

            // Main button body
            drawThemedShapeFill(
                style = palette.style,
                center = center,
                w = w,
                h = h,
                color = when (phase) {
                    RecordingPhase.RECORDING -> palette.primary
                    RecordingPhase.TRANSCRIBING -> palette.surface
                    else -> palette.surface
                }
            )

            // Contour ring
            drawThemedShape(
                style = palette.style,
                center = center,
                w = w + 6.dp.toPx(),
                h = h + 6.dp.toPx(),
                color = if (phase == RecordingPhase.TRANSCRIBING) palette.primaryHover else palette.primary.copy(alpha = 0.75f),
                strokeWidth = if (phase == RecordingPhase.TRANSCRIBING) 3.dp.toPx() else 2.dp.toPx()
            )
        }

        Icon(
            imageVector = when (phase) {
                RecordingPhase.RECORDING -> Icons.Filled.Stop
                RecordingPhase.TRANSCRIBING -> Icons.Filled.GraphicEq
                else -> Icons.Filled.Mic
            },
            contentDescription = when (phase) {
                RecordingPhase.RECORDING -> "Stop recording"
                RecordingPhase.TRANSCRIBING -> "Transcribing"
                else -> "Start dictation"
            },
            tint = if (phase == RecordingPhase.RECORDING) Color.White else palette.primaryHover,
            modifier = Modifier.size(40.dp)
        )
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawThemedShape(
    style: WidgetStyle,
    center: Offset,
    w: Float,
    h: Float,
    color: Color,
    strokeWidth: Float
) {
    val topLeft = Offset(center.x - w / 2f, center.y - h / 2f)
    val radius = when (style) {
        WidgetStyle.OCEAN -> CornerRadius(h / 2f, h / 2f)
        WidgetStyle.TERMINAL -> CornerRadius(14.dp.toPx(), 14.dp.toPx())
        WidgetStyle.AURORA -> CornerRadius(w * 0.42f, h * 0.48f)
        WidgetStyle.CRIMSON -> CornerRadius(w / 2f, h / 2f)
    }
    drawRoundRect(color = color, topLeft = topLeft, size = Size(w, h), cornerRadius = radius, style = Stroke(strokeWidth))
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawThemedShapeFill(
    style: WidgetStyle,
    center: Offset,
    w: Float,
    h: Float,
    color: Color
) {
    val topLeft = Offset(center.x - w / 2f, center.y - h / 2f)
    val radius = when (style) {
        WidgetStyle.OCEAN -> CornerRadius(h / 2f, h / 2f)
        WidgetStyle.TERMINAL -> CornerRadius(14.dp.toPx(), 14.dp.toPx())
        WidgetStyle.AURORA -> CornerRadius(w * 0.42f, h * 0.48f)
        WidgetStyle.CRIMSON -> CornerRadius(w / 2f, h / 2f)
    }
    drawRoundRect(color = color, topLeft = topLeft, size = Size(w, h), cornerRadius = radius)
}
