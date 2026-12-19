package com.voicetoclipboard.core.domain

import kotlin.math.abs

data class AudioRange(val start: Int, val end: Int)

object PhraseChunks {
    fun whisperChunkPlan(totalSamples: Int, sampleRate: Int = 16_000): List<AudioRange> {
        val chunkSize = 28 * sampleRate
        val overlap = 1 * sampleRate
        if (totalSamples <= 0) return emptyList()
        if (totalSamples <= chunkSize) return listOf(AudioRange(0, totalSamples))

        val ranges = ArrayList<AudioRange>()
        var start = 0
        val step = chunkSize - overlap
        while (start < totalSamples) {
            val end = minOf(start + chunkSize, totalSamples)
            ranges.add(AudioRange(start, end))
            if (end >= totalSamples) break
            start += step
        }
        return ranges
    }

    fun quietBoundaryPlan(
        samples: FloatArray,
        sampleRate: Int = 16_000,
        maxSeconds: Int = 20,
        lookbackSeconds: Int = 5
    ): List<AudioRange> {
        val maxLen = maxSeconds * sampleRate
        val minTail = 2 * sampleRate
        if (samples.isEmpty()) return emptyList()
        if (samples.size <= maxLen) return listOf(AudioRange(0, samples.size))

        val frameLen = (0.12 * sampleRate).toInt().coerceAtLeast(1)
        val ranges = ArrayList<AudioRange>()
        var cursor = 0
        while (cursor < samples.size) {
            val remaining = samples.size - cursor
            if (remaining <= maxLen) {
                ranges.add(AudioRange(cursor, samples.size))
                break
            }
            val limit = cursor + maxLen
            val searchStart = (limit - lookbackSeconds * sampleRate).coerceAtLeast(cursor + minTail)
            var bestCut = limit
            var bestEnergy = Double.MAX_VALUE
            var pos = searchStart
            while (pos + frameLen <= limit && samples.size - (pos + frameLen) >= minTail) {
                var sum = 0.0
                for (i in pos until pos + frameLen) {
                    val v = samples[i].toDouble()
                    sum += v * v
                }
                if (sum < bestEnergy) {
                    bestEnergy = sum
                    bestCut = pos + frameLen
                }
                pos += frameLen
            }
            ranges.add(AudioRange(cursor, bestCut))
            cursor = bestCut
        }
        return ranges
    }

    fun boostQuietSpeech(samples: FloatArray): FloatArray {
        var peak = 0f
        for (s in samples) {
            val a = abs(s)
            if (a > peak) peak = a
        }
        if (peak < 0.001f || peak >= 0.2f) return samples
        val gain = (0.2f / peak).coerceAtMost(8.0f)
        return FloatArray(samples.size) { (samples[it] * gain).coerceIn(-1f, 1f) }
    }

    fun dedupeWhisperOverlap(previous: String, current: String): String {
        val prevWords = TextStabilizer.splitWords(previous)
        val currWords = TextStabilizer.splitWords(current)
        if (prevWords.isEmpty() || currWords.isEmpty()) return current.trim()

        val maxOverlap = minOf(12, prevWords.size, currWords.size)
        for (len in maxOverlap downTo 2) {
            var matched = true
            for (i in 0 until len) {
                val pKey = TextStabilizer.cleanWordKey(prevWords[prevWords.size - len + i])
                val cKey = TextStabilizer.cleanWordKey(currWords[i])
                if (pKey.isEmpty() || pKey != cKey) {
                    matched = false
                    break
                }
            }
            if (matched) {
                return currWords.subList(len, currWords.size).joinToString(" ")
            }
        }
        return current.trim()
    }
}
