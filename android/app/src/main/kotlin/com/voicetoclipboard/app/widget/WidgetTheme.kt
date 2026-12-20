package com.voicetoclipboard.app.widget

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.voicetoclipboard.app.theme.OverlayColors

internal fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

internal fun Context.dpF(value: Float): Float = value * resources.displayMetrics.density

internal fun roundedBg(
    color: Int,
    radiusPx: Float,
    strokeWidth: Int = 0,
    strokeColor: Int = 0,
    strokeGradient: GradientDrawable.Orientation? = null,
    strokeStart: Int = 0,
    strokeEnd: Int = 0
): GradientDrawable = GradientDrawable().apply {
    shape = GradientDrawable.RECTANGLE
    setColor(color)
    cornerRadius = radiusPx
    if (strokeWidth > 0) {
        if (strokeGradient != null) {
            setStroke(strokeWidth, strokeStart, strokeEnd)
        } else {
            setStroke(strokeWidth, strokeColor)
        }
    }
}

internal fun Context.widgetTextView(text: String, sizeSp: Float, color: Int, bold: Boolean = false): TextView =
    TextView(this).apply {
        this.text = text
        textSize = sizeSp
        setTextColor(color)
        includeFontPadding = false
        gravity = Gravity.CENTER
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

internal fun Context.horizontalLayout(): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
}

internal fun View.onClick(block: () -> Unit): View = apply {
    isClickable = true
    setOnClickListener { block() }
}

internal fun OverlayColors.panelBgColor(): Int = panelBg
