package com.voicetoclipboard.app.widget

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import com.voicetoclipboard.app.theme.OverlayColors
import com.voicetoclipboard.core.domain.WidgetStyle
import kotlin.math.abs

/**
 * Themed mic orb (Crimson pulse orb, Ocean tide capsule, Aurora liquid blob,
 * Terminal neon square) matching desktop styles/themes.css (commit c852af0).
 */
class WidgetOrbView(context: Context) : View(context) {
    var style: WidgetStyle = WidgetStyle.CRIMSON
    var colors: OverlayColors = OverlayColors.DEFAULT
    var mode: WidgetMode = WidgetMode.IDLE
        set(value) { field = value; invalidate() }
    private var micLevel: Float = 0f
    private var ringProgress: Float = 0f

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val iconFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val iconStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val shapePath = Path()
    private val rect = RectF()

    fun setMicLevel(level: Double) {
        val next = ((level - 6.0) / 56.0).coerceIn(0.0, 1.0).toFloat()
        if (abs(next - micLevel) > 0.01f) {
            micLevel = next
            if (mode == WidgetMode.RECORDING) invalidate()
        }
    }

    fun currentMicLevel(): Double = micLevel.toDouble() * 56.0 + 6.0

    fun applyTheme(style: WidgetStyle, colors: OverlayColors) {
        this.style = style
        this.colors = colors
        requestLayout()
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val (w, h) = orbSize()
        setMeasuredDimension(resolveSize(w, widthMeasureSpec), resolveSize(h, heightMeasureSpec))
    }

    private fun orbSize(): Pair<Int, Int> = when (style) {
        WidgetStyle.CRIMSON -> context.dp(62) to context.dp(62)
        WidgetStyle.OCEAN -> context.dp(82) to context.dp(54)
        WidgetStyle.AURORA -> context.dp(68) to context.dp(68)
        WidgetStyle.TERMINAL -> context.dp(66) to context.dp(66)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val baseW = width - context.dpF(8f)
        val baseH = height - context.dpF(8f)
        var scale = 1f
        if (mode == WidgetMode.RECORDING) {
            scale = 1f + micLevel * 0.06f
            ringProgress = (ringProgress + 0.04f) % 1f
        } else {
            ringProgress = 0f
        }
        val w = baseW * scale
        val h = baseH * scale
        rect.set(cx - w / 2f, cy - h / 2f, cx + w / 2f, cy + h / 2f)

        // Ambient aura glow.
        val glowRadius = maxOf(w, h) * 0.9f
        val glowAlpha = when (mode) {
            WidgetMode.RECORDING -> 0x73
            WidgetMode.TRANSCRIBING -> 0x52
            else -> 0x2E
        }
        glowPaint.shader = RadialGradient(
            cx, cy, glowRadius,
            intArrayOf(withAlpha(colors.primary, glowAlpha), 0x00000000),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, glowRadius, glowPaint)

        buildShapePath(rect)

        // Body fill.
        when (mode) {
            WidgetMode.RECORDING -> {
                fillPaint.shader = LinearGradient(
                    rect.left, rect.top, rect.right, rect.bottom,
                    intArrayOf(colors.primary, colors.primaryHover),
                    null, Shader.TileMode.CLAMP
                )
                canvas.drawPath(shapePath, fillPaint)
                fillPaint.shader = null
            }
            else -> {
                fillPaint.shader = null
                fillPaint.color = colors.bgGlass
                canvas.drawPath(shapePath, fillPaint)
            }
        }

        // Contour border.
        strokePaint.strokeWidth = context.dpF(2f)
        strokePaint.color = when (mode) {
            WidgetMode.RECORDING -> colors.primaryHover
            WidgetMode.DONE -> colors.success
            WidgetMode.ERROR -> colors.danger
            WidgetMode.TRANSCRIBING -> colors.primaryHover
            WidgetMode.IDLE -> colors.borderGlass
        }
        canvas.drawPath(shapePath, strokePaint)

        // Recording sonar ring.
        if (mode == WidgetMode.RECORDING) {
            val ringScale = 1f + ringProgress * 0.22f
            val ringRect = RectF(
                cx - w / 2f * ringScale, cy - h / 2f * ringScale,
                cx + w / 2f * ringScale, cy + h / 2f * ringScale
            )
            strokePaint.strokeWidth = context.dpF(1.5f)
            strokePaint.color = withAlpha(colors.primaryHover, ((1f - ringProgress) * 150).toInt())
            buildShapePath(ringRect)
            canvas.drawPath(shapePath, strokePaint)
            buildShapePath(rect)
        }

        drawIcon(canvas, cx, cy)
        if (mode == WidgetMode.RECORDING || mode == WidgetMode.TRANSCRIBING) postInvalidateOnAnimation()
    }

    private fun buildShapePath(r: RectF) {
        shapePath.reset()
        when (style) {
            WidgetStyle.CRIMSON, WidgetStyle.OCEAN -> {
                val radius = r.height() / 2f
                shapePath.addRoundRect(r, radius, radius, Path.Direction.CW)
            }
            WidgetStyle.AURORA -> {
                val rx = r.width() * 0.42f
                val ry = r.height() * 0.46f
                val radii = floatArrayOf(
                    rx, ry, rx, ry,
                    rx, ry, rx, ry
                )
                shapePath.addRoundRect(r, radii, Path.Direction.CW)
            }
            WidgetStyle.TERMINAL -> {
                val radius = context.dpF(8f)
                shapePath.addRoundRect(r, radius, radius, Path.Direction.CW)
            }
        }
    }

    private fun drawIcon(canvas: Canvas, cx: Float, cy: Float) {
        val iconColor = when (mode) {
            WidgetMode.RECORDING -> 0xFFFFFFFF.toInt()
            WidgetMode.DONE -> colors.success
            WidgetMode.ERROR -> colors.danger
            else -> colors.primaryHover
        }
        iconFill.color = iconColor
        iconStroke.color = iconColor
        iconStroke.strokeWidth = context.dpF(2.2f)
        when (mode) {
            WidgetMode.DONE -> {
                val path = Path().apply {
                    moveTo(cx - context.dpF(8f), cy)
                    lineTo(cx - context.dpF(2f), cy + context.dpF(6f))
                    lineTo(cx + context.dpF(9f), cy - context.dpF(6f))
                }
                canvas.drawPath(path, iconStroke)
            }
            WidgetMode.ERROR -> {
                val d = context.dpF(6f)
                canvas.drawLine(cx - d, cy - d, cx + d, cy + d, iconStroke)
                canvas.drawLine(cx + d, cy - d, cx - d, cy + d, iconStroke)
            }
            WidgetMode.RECORDING -> {
                val r = RectF(
                    cx - context.dpF(7f), cy - context.dpF(7f),
                    cx + context.dpF(7f), cy + context.dpF(7f)
                )
                canvas.drawRoundRect(r, context.dpF(3f), context.dpF(3f), iconFill)
            }
            else -> {
                val headW = context.dpF(6f)
                val headH = context.dpF(11f)
                val head = RectF(
                    cx - headW / 2f, cy - context.dpF(10f),
                    cx + headW / 2f, cy - context.dpF(10f) + headH
                )
                canvas.drawRoundRect(head, headW / 2f, headW / 2f, iconFill)
                val arcRect = RectF(
                    cx - context.dpF(9f), cy - context.dpF(5f),
                    cx + context.dpF(9f), cy + context.dpF(8f)
                )
                canvas.drawArc(arcRect, 0f, 180f, false, iconStroke)
                canvas.drawLine(cx, cy + context.dpF(8f), cx, cy + context.dpF(12f), iconStroke)
                canvas.drawLine(cx - context.dpF(4f), cy + context.dpF(12f), cx + context.dpF(4f), cy + context.dpF(12f), iconStroke)
            }
        }
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }
}
