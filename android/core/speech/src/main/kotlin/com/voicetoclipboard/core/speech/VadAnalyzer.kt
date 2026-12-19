package com.voicetoclipboard.core.speech

import kotlin.math.roundToInt
import kotlin.math.sqrt

enum class NoiseEnvironment { QUIET, NORMAL, LOUD }

data class CalibrationResult(
    val p50: Double,
    val p90: Double,
    val recommendedThreshold: Int,
    val environment: NoiseEnvironment,
    val hasSound: Boolean
)

object VadAnalyzer {
    const val METER_MAX = 120.0

    /**
     * Computes a normalized speech level on the same 0..120 scale as the desktop
     * Web Audio frequency-weighted RMS meter, using time-domain RMS energy.
     */
    fun computeLevel(block: FloatArray): Double {
        if (block.isEmpty()) return 0.0
        var sum = 0.0
        for (sample in block) {
            val v = if (sample.isFinite()) sample.toDouble() else 0.0
            sum += v * v
        }
        val rms = sqrt(sum / block.size)
        return (rms * 320.0).coerceIn(0.0, METER_MAX)
    }

    fun percentile(sortedValues: List<Double>, p: Double): Double {
        if (sortedValues.isEmpty()) return 0.0
        val idx = ((p / 100.0) * (sortedValues.size - 1)).roundToInt()
            .coerceIn(0, sortedValues.lastIndex)
        return sortedValues[idx]
    }

    fun calibrate(samples: List<Double>): CalibrationResult {
        if (samples.isEmpty() || (samples.maxOrNull() ?: 0.0) < 1.0) {
            return CalibrationResult(0.0, 0.0, 12, NoiseEnvironment.QUIET, hasSound = false)
        }
        val sorted = samples.sorted()
        val p50 = percentile(sorted, 50.0)
        val p90 = percentile(sorted, 90.0)
        val threshold = (p90 * 1.25 + 6.0).roundToInt().coerceIn(2, 100)
        val env = when {
            p90 < 12.0 -> NoiseEnvironment.QUIET
            p90 > 70.0 -> NoiseEnvironment.LOUD
            else -> NoiseEnvironment.NORMAL
        }
        return CalibrationResult(p50, p90, threshold, env, hasSound = true)
    }
}
