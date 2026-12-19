package com.voicetoclipboard.core.domain

import kotlin.math.roundToInt
import kotlin.math.sqrt

data class SegmentRange(val start: Int, val end: Int, val reason: String)

private data class EnergyFrame(val end: Int, val energy: Double)

private data class OpenPhrase(
    val start: Int,
    var speechEnd: Int,
    var speechSamples: Int = 0,
    var silenceSamples: Int = 0
)

class LiveSegmenter(
    private val sampleRate: Int = 16_000,
    private val threshold: Int = 12,
    pauseMs: Int = 1_500,
    minSpeechMs: Int = 160,
    giveUpMs: Int = 4_000,
    maxSegmentMs: Int = 12_000,
    preRollMs: Int = 320,
    trailMs: Int = 250,
    maxSeconds: Int = 900,
    private val energyFloor: Double = 0.0004
) {
    private val maxSamples = maxSeconds * sampleRate
    private val pauseSamples = pauseMs * sampleRate / 1000
    private val minSpeechSamples = minSpeechMs * sampleRate / 1000
    private val giveUpSamples = giveUpMs * sampleRate / 1000
    private val maxSegmentSamples = maxSegmentMs * sampleRate / 1000
    private val preRollSamples = preRollMs * sampleRate / 1000
    private val trailSamples = trailMs * sampleRate / 1000
    private val frameSamples = (FRAME_MS * sampleRate / 1000.0).roundToInt()

    private val lock = Any()
    private val blocks = ArrayList<FloatArray>()
    private val blockStarts = ArrayList<Int>()
    private val frames = ArrayList<EnergyFrame>()
    private var phrase: OpenPhrase? = null
    private var noiseFloor: Double? = null
    private var speakingStreak = 0
    private var streakStart = 0
    private var emitted = 0

    @Volatile
    var totalSamples: Int = 0
        private set
    @Volatile
    var capped: Boolean = false
        private set

    val durationMs: Double get() = totalSamples * 1000.0 / sampleRate
    val hasOpenPhrase: Boolean get() = synchronized(lock) { phrase != null }
    val openPhraseStart: Int? get() = synchronized(lock) { phrase?.start }

    fun push(block: FloatArray, level: Double): List<SegmentRange> = synchronized(lock) {
        if (block.isEmpty() || capped) return emptyList()
        if (totalSamples + block.size > maxSamples) {
            capped = true
            return emptyList()
        }
        val closed = ArrayList<SegmentRange>(1)
        val start = totalSamples
        blocks.add(block)
        blockStarts.add(start)
        totalSamples += block.size

        val safeLevel = if (level.isFinite()) level else 0.0
        val speaking = safeLevel > thresholdFor(safeLevel)
        if (speaking) {
            if (speakingStreak == 0) streakStart = start
            speakingStreak++
        } else {
            speakingStreak = 0
        }

        if (phrase == null && speakingStreak >= ARM_BLOCKS) {
            openPhrase(streakStart - preRollSamples)
        }
        val current = phrase ?: return closed

        if (speaking) {
            current.speechEnd = totalSamples
            current.speechSamples += block.size
            current.silenceSamples = 0
        } else {
            current.silenceSamples += block.size
        }
        addEnergyFrames(block, start)

        val longEnough = current.speechSamples >= minSpeechSamples
        when {
            current.silenceSamples >= pauseSamples && longEnough ->
                closed.add(closePhrase(current, current.speechEnd + trailSamples, "pause"))
            current.silenceSamples >= giveUpSamples ->
                closed.add(closePhrase(current, current.speechEnd + trailSamples, "short"))
            totalSamples - current.start >= maxSegmentSamples -> {
                val split = closePhrase(current, quietestCut(current), "max")
                closed.add(split)
                openPhrase(split.end)
                if (speaking) phrase?.speechEnd = totalSamples
            }
        }
        return closed
    }

    fun flush(): List<SegmentRange> = synchronized(lock) {
        phrase?.let { return listOf(closePhrase(it, it.speechEnd + trailSamples, "flush")) }
        if (emitted > 0 || totalSamples < MIN_SWEEP_MS * sampleRate / 1000) return emptyList()
        return if (hasMissedSpeech()) listOf(SegmentRange(0, totalSamples, "sweep")) else emptyList()
    }

    fun audio(): FloatArray = synchronized(lock) { slice(0, totalSamples) }

    fun slice(start: Int, end: Int): FloatArray = synchronized(lock) {
        val from = start.coerceIn(0, totalSamples)
        val to = end.coerceIn(from, totalSamples)
        val out = FloatArray(to - from)
        var filled = 0
        for (i in blocks.indices) {
            if (from + filled >= to) break
            val bStart = blockStarts[i]
            val b = blocks[i]
            val copyFrom = maxOf(from + filled, bStart)
            val copyTo = minOf(to, bStart + b.size)
            if (copyTo <= copyFrom) continue
            b.copyInto(out, copyFrom - from, copyFrom - bStart, copyTo - bStart)
            filled = copyTo - from
        }
        return out
    }

    private fun thresholdFor(level: Double): Double {
        val currentFloor = noiseFloor
        noiseFloor = when {
            currentFloor == null -> maxOf(4.0, level)
            level < currentFloor -> currentFloor * 0.6 + level * 0.4
            else -> currentFloor
        }
        return maxOf(MIN_THRESHOLD, minOf(threshold.toDouble(), (noiseFloor ?: 4.0) + NOISE_MARGIN))
    }

    private fun openPhrase(start: Int) {
        phrase = OpenPhrase(start = start.coerceAtLeast(0), speechEnd = start.coerceAtLeast(0))
        frames.clear()
    }

    private fun closePhrase(current: OpenPhrase, end: Int, reason: String): SegmentRange {
        val closed = SegmentRange(current.start, minOf(end, totalSamples), reason)
        phrase = null
        frames.clear()
        emitted++
        return closed
    }

    private fun quietestCut(current: OpenPhrase): Int {
        val earliest = maxOf(current.start, totalSamples - SPLIT_LOOKBACK_MS * sampleRate / 1000)
        var best: EnergyFrame? = null
        for (frame in frames) {
            if (frame.end < earliest || frame.end <= current.start) continue
            if (best == null || frame.energy < best.energy) best = frame
        }
        return best?.end ?: totalSamples
    }

    private fun addEnergyFrames(block: FloatArray, start: Int) {
        var offset = 0
        while (offset < block.size) {
            val end = minOf(offset + frameSamples, block.size)
            frames.add(EnergyFrame(start + end, meanSquare(block, offset, end)))
            offset += frameSamples
        }
    }

    private fun hasMissedSpeech(): Boolean {
        val samples = audio()
        val powers = ArrayList<Double>()
        var start = 0
        while (start + frameSamples <= samples.size) {
            powers.add(meanSquare(samples, start, start + frameSamples))
            start += frameSamples
        }
        if (powers.size < 3) return false
        powers.sort()
        val noise = maxOf(powers[powers.size / 4], 1e-12)
        val thirdLoudest = powers[powers.size - 3]
        return thirdLoudest >= SWEEP_CONTRAST * noise && sqrt(thirdLoudest) >= energyFloor * SWEEP_LEVEL
    }

    private fun meanSquare(samples: FloatArray, from: Int, to: Int): Double {
        if (to <= from) return 0.0
        var sum = 0.0
        for (i in from until to) {
            val s = samples[i].toDouble()
            sum += s * s
        }
        return sum / (to - from)
    }

    companion object {
        private const val NOISE_MARGIN = 8.0
        private const val MIN_THRESHOLD = 6.0
        private const val ARM_BLOCKS = 2
        private const val FRAME_MS = 120
        private const val SPLIT_LOOKBACK_MS = 3_000
        private const val MIN_SWEEP_MS = 400
        private const val SWEEP_CONTRAST = 8.0
        private const val SWEEP_LEVEL = 8.0
    }
}
