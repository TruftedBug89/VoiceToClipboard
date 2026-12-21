package com.voicetoclipboard.app.service

import android.content.res.Resources
import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import com.voicetoclipboard.core.domain.AppSettings
import kotlin.math.roundToInt

/**
 * Pure layout-parameter and coordinate clamping helper for FloatingOverlayService.
 * Uses actual view dimensions when available so persisted drag anchors do not drift.
 */
internal object OverlayWindowPositioner {
    private const val DEFAULT_X_PX = 16
    private const val FALLBACK_SIZE_PX = 160

    fun createParams(resources: Resources, settings: AppSettings): WindowManager.LayoutParams {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val metrics = resources.displayMetrics
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = targetX(metrics.widthPixels, FALLBACK_SIZE_PX, settings.widgetX)
            y = targetY(metrics.heightPixels, FALLBACK_SIZE_PX, settings.widgetY)
        }
    }

    fun targetX(screenWidth: Int, viewWidth: Int, normX: Float): Int =
        if (normX < 0f) DEFAULT_X_PX else (normX * maxOf(screenWidth - viewWidth, 1)).roundToInt()

    fun targetY(screenHeight: Int, viewHeight: Int, normY: Float): Int =
        (normY * maxOf(screenHeight - viewHeight, 1)).roundToInt()

    fun applyNormalized(
        resources: Resources,
        settings: AppSettings,
        lp: WindowManager.LayoutParams,
        view: View,
        wm: WindowManager?
    ) {
        val metrics = resources.displayMetrics
        val w = if (view.width > 0) view.width else FALLBACK_SIZE_PX
        val h = if (view.height > 0) view.height else FALLBACK_SIZE_PX
        val tx = targetX(metrics.widthPixels, w, settings.widgetX)
        val ty = targetY(metrics.heightPixels, h, settings.widgetY)
        if (lp.x != tx || lp.y != ty) {
            lp.x = tx
            lp.y = ty
            runCatching { wm?.updateViewLayout(view, lp) }
        }
    }

    fun clampAndNormalize(
        resources: Resources,
        lp: WindowManager.LayoutParams,
        view: View,
        wm: WindowManager?
    ): Pair<Float, Float> {
        val metrics = resources.displayMetrics
        val w = maxOf(view.width, 1)
        val h = maxOf(view.height, 1)
        lp.x = lp.x.coerceIn(0, (metrics.widthPixels - w).coerceAtLeast(0))
        lp.y = lp.y.coerceIn(0, (metrics.heightPixels - h).coerceAtLeast(0))
        runCatching { wm?.updateViewLayout(view, lp) }
        val normX = (lp.x.toFloat() / maxOf(metrics.widthPixels - w, 1)).coerceIn(0f, 1f)
        val normY = (lp.y.toFloat() / maxOf(metrics.heightPixels - h, 1)).coerceIn(0f, 1f)
        return normX to normY
    }

    fun wrapAndClamp(
        resources: Resources,
        lp: WindowManager.LayoutParams,
        view: View,
        wm: WindowManager?
    ) {
        val metrics = resources.displayMetrics
        val widthSpec = View.MeasureSpec.makeMeasureSpec(metrics.widthPixels, View.MeasureSpec.AT_MOST)
        val heightSpec = View.MeasureSpec.makeMeasureSpec(metrics.heightPixels, View.MeasureSpec.AT_MOST)
        view.measure(widthSpec, heightSpec)
        val w = maxOf(view.measuredWidth, 1)
        val h = maxOf(view.measuredHeight, 1)
        lp.width = WindowManager.LayoutParams.WRAP_CONTENT
        lp.height = WindowManager.LayoutParams.WRAP_CONTENT
        lp.x = lp.x.coerceIn(0, (metrics.widthPixels - w).coerceAtLeast(0))
        lp.y = lp.y.coerceIn(0, (metrics.heightPixels - h).coerceAtLeast(0))
        runCatching { wm?.updateViewLayout(view, lp) }
    }
}
