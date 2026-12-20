package com.voicetoclipboard.app.widget

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.voicetoclipboard.app.theme.OverlayColors
import kotlin.math.PI
import kotlin.math.cos

/**
 * Live caption HUD matching the desktop #status-badge.caption design from commit c852af0:
 * dark rounded pill, three level bars, stable text, freshly committed words in green,
 * italic draft words, and a blinking caret.
 */
class WidgetCaptionView(context: Context) : LinearLayout(context) {
    private val bars = arrayOfNulls<View>(3)
    private val messageView = TextView(context)
    private val caretView = View(context)
    private var busyAnimator: ValueAnimator? = null
    private var caretAnimator: ObjectAnimator? = null
    private var colors: OverlayColors = OverlayColors.DEFAULT
    private var currentCaption: WidgetCaption = WidgetCaption()

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        visibility = GONE
        setPadding(context.dp(12), context.dp(6), context.dp(12), context.dp(6))

        val barsRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        for (i in 0..2) {
            val bar = View(context)
            val lp = LayoutParams(context.dp(3), context.dp(12))
            lp.setMargins(context.dp(1), 0, context.dp(1), 0)
            bar.layoutParams = lp
            bars[i] = bar
            barsRow.addView(bar)
        }
        addView(barsRow)

        messageView.apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(0xFFEEFBF3.toInt())
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
            maxWidth = context.dp(236)
            includeFontPadding = false
            setLineSpacing(0f, 1.12f)
        }
        val msgLp = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
        msgLp.setMargins(context.dp(8), 0, 0, 0)
        addView(messageView, msgLp)

        caretView.apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val caretLp = LayoutParams(context.dp(2), context.dp(11))
        caretLp.setMargins(context.dp(3), 0, 0, context.dp(1))
        addView(caretView, caretLp)
        caretView.visibility = GONE
    }

    fun applyColors(colors: OverlayColors) {
        this.colors = colors
    }

    fun update(caption: WidgetCaption, micLevel: Double) {
        currentCaption = caption
        val hasText = caption.committed.isNotEmpty() || caption.fresh.isNotEmpty() || caption.draft.isNotEmpty()
        messageView.text = if (hasText) buildSpannable(caption) else caption.label
        messageView.setTextSize(
            TypedValue.COMPLEX_UNIT_SP,
            if (hasText) 12f else 10f
        )
        if (!hasText) {
            messageView.setTextColor(if (caption.error) colors.danger else colors.textDim)
            messageView.letterSpacing = 0.12f
        } else {
            messageView.setTextColor(0xFFEEFBF3.toInt())
            messageView.letterSpacing = 0f
        }

        val showBars = hasText || (caption.busy && !caption.error && !caption.done)
        for (bar in bars) bar?.visibility = if (showBars) View.VISIBLE else View.GONE
        val barColor = if (caption.busy) colors.warning else colors.success
        for (bar in bars) {
            bar?.background = roundedBg(barColor, context.dpF(99f))
        }
        if (showBars) {
            if (caption.busy) startBusyBars() else {
                stopBusyBars()
                applyIdleBars(micLevel)
            }
        } else {
            stopBusyBars()
        }

        val borderColor = when {
            caption.error -> withAlpha(colors.danger, 0x66)
            caption.done -> withAlpha(colors.success, 0x57)
            caption.busy -> 0x6BF59E0B
            else -> withAlpha(colors.primary, 0x4D)
        }
        background = roundedBg(
            color = 0xF00C0E15.toInt(),
            radiusPx = context.dpF(14f),
            strokeWidth = context.dp(1),
            strokeColor = borderColor
        )

        caretView.visibility = if (caption.caret) View.VISIBLE else View.GONE
        caretView.background = roundedBg(
            when {
                caption.busy -> colors.warning
                caption.done -> colors.success
                else -> colors.primaryHover
            },
            context.dpF(1f)
        )
        if (caption.caret) startCaretBlink() else stopCaretBlink()
        visibility = if (hasText || caption.busy || caption.error || caption.done) View.VISIBLE else GONE
    }

    fun setMicLevel(level: Double) {
        if (currentCaption.busy) return
        val visible = currentCaption.committed.isNotEmpty() ||
            currentCaption.fresh.isNotEmpty() ||
            currentCaption.draft.isNotEmpty()
        if (visible) applyIdleBars(level)
    }

    private fun buildSpannable(caption: WidgetCaption): CharSequence {
        val builder = SpannableStringBuilder()
        val committedColor = when {
            caption.error -> 0xFFFFD9DE.toInt()
            caption.busy -> 0xFFFEF3C7.toInt()
            else -> 0xFFEEFBF3.toInt()
        }
        val freshColor = if (caption.busy) 0xFFFDE68A.toInt() else 0xFF86EFAC.toInt()
        val draftColor = if (caption.busy) 0xCCFDE68A.toInt() else 0xADDADCF0.toInt()

        fun appendPart(text: String, color: Int, italic: Boolean) {
            if (text.isEmpty()) return
            if (builder.isNotEmpty()) builder.append(' ')
            val start = builder.length
            builder.append(text)
            val end = builder.length
            builder.setSpan(
                ForegroundColorSpan(color),
                start,
                end,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            if (italic) {
                builder.setSpan(
                    StyleSpan(Typeface.ITALIC),
                    start,
                    end,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }
        }
        appendPart(caption.committed, committedColor, italic = false)
        appendPart(caption.fresh, freshColor, italic = false)
        appendPart(caption.draft, draftColor, italic = true)
        return builder
    }

    private fun normLevel(level: Double): Float =
        ((level - 6.0) / 56.0).coerceIn(0.0, 1.0).toFloat()

    private fun applyIdleBars(level: Double) {
        val n = normLevel(level)
        val factors = floatArrayOf(0.58f, 0.76f, 0.68f)
        for (i in 0..2) {
            bars[i]?.scaleY = 0.2f + n * factors[i]
        }
    }

    private fun startBusyBars() {
        if (busyAnimator?.isRunning == true) return
        busyAnimator?.cancel()
        busyAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1100L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            addUpdateListener { anim ->
                val v = anim.animatedValue as Float
                for (i in 0..2) {
                    val phase = (v + i * 0.18f).coerceAtMost(1f)
                    val wave = 0.5f - 0.5f * cos((phase * 2f * PI).toFloat())
                    bars[i]?.scaleY = 0.28f + 0.44f * wave
                }
            }
            start()
        }
    }

    private fun stopBusyBars() {
        busyAnimator?.cancel()
        busyAnimator = null
    }

    private fun startCaretBlink() {
        if (caretAnimator?.isRunning == true) return
        caretAnimator?.cancel()
        caretAnimator = ObjectAnimator.ofFloat(caretView, View.ALPHA, 0.95f, 0.15f).apply {
            duration = 450L
            repeatCount = ObjectAnimator.INFINITE
            repeatMode = ObjectAnimator.REVERSE
            start()
        }
    }

    private fun stopCaretBlink() {
        caretAnimator?.cancel()
        caretAnimator = null
        caretView.alpha = 1f
    }

    override fun onDetachedFromWindow() {
        stopBusyBars()
        stopCaretBlink()
        super.onDetachedFromWindow()
    }
}

internal fun withAlpha(color: Int, alpha: Int): Int =
    (color and 0x00FFFFFF) or ((alpha.coerceIn(0, 255)) shl 24)
