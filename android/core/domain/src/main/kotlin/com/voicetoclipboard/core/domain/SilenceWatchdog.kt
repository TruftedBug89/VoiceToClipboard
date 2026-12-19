package com.voicetoclipboard.core.domain

data class WatchdogDecision(
    val shouldAutoStop: Boolean = false,
    val deadMicWarning: Boolean = false,
    val pauseHintActive: Boolean = false
)

class SilenceWatchdog(
    private val enabled: Boolean,
    private val threshold: Int = 12,
    autoStopSeconds: Float = 3.5f
) {
    private val autoStopMs = (autoStopSeconds * 1000).toLong()
    private var speechFrames = 0
    private var armed = false
    private var silenceStartMs: Long? = null
    private var noiseFloor: Double? = null
    private var stopped = false

    fun reset() {
        speechFrames = 0
        armed = false
        silenceStartMs = null
        noiseFloor = null
        stopped = false
    }

    fun onFrame(level: Double, elapsedMs: Long, nowMs: Long): WatchdogDecision {
        if (!enabled || stopped) return WatchdogDecision()
        val safe = if (level.isFinite()) level else 0.0
        val currentFloor = noiseFloor
        noiseFloor = when {
            currentFloor == null -> maxOf(4.0, safe)
            safe < currentFloor -> currentFloor * 0.6 + safe * 0.4
            else -> currentFloor
        }
        val effectiveThreshold = maxOf(MIN_THRESHOLD, minOf(threshold.toDouble(), (noiseFloor ?: 4.0) + NOISE_MARGIN))
        val speaking = safe > effectiveThreshold

        if (speaking) {
            speechFrames++
            silenceStartMs = null
            if (speechFrames >= SPEECH_ARM_FRAMES) armed = true
            return WatchdogDecision()
        }

        speechFrames = 0
        if (!armed) {
            return WatchdogDecision(deadMicWarning = elapsedMs >= DEAD_MIC_MS)
        }

        if (elapsedMs < MIN_SESSION_MS) {
            return WatchdogDecision()
        }
        val sStart = silenceStartMs ?: nowMs.also { silenceStartMs = it }
        val silentMs = nowMs - sStart
        val pauseHint = silentMs >= PAUSE_HINT_MS
        if (elapsedMs >= MIN_SESSION_MS && silentMs >= autoStopMs) {
            stopped = true
            return WatchdogDecision(shouldAutoStop = true, pauseHintActive = true)
        }
        return WatchdogDecision(pauseHintActive = pauseHint)
    }

    companion object {
        private const val SPEECH_ARM_FRAMES = 3
        private const val MIN_SESSION_MS = 2_000L
        private const val DEAD_MIC_MS = 8_000L
        private const val PAUSE_HINT_MS = 300L
        private const val NOISE_MARGIN = 8.0
        private const val MIN_THRESHOLD = 6.0
    }
}
