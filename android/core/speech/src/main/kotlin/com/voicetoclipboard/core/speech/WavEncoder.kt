package com.voicetoclipboard.core.speech

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

object WavEncoder {
    const val SAMPLE_RATE_16K = 16_000
    const val WAV_HEADER_BYTES = 44
    const val MAX_AUDIO_SECONDS = 15 * 60

    fun validatePcm(samples: FloatArray, sampleRate: Int = SAMPLE_RATE_16K) {
        require(sampleRate > 0) { "Invalid audio sample rate." }
        require(samples.isNotEmpty()) { "Audio buffer is empty." }
        require(samples.size.toDouble() / sampleRate <= MAX_AUDIO_SECONDS) {
            "Recording exceeds the ${MAX_AUDIO_SECONDS / 60}-minute limit."
        }
        for (sample in samples) {
            require(sample.isFinite()) { "Audio buffer contains invalid samples." }
        }
    }

    fun pcmToWav(samples: FloatArray, sampleRate: Int = SAMPLE_RATE_16K): ByteArray {
        validatePcm(samples, sampleRate)
        val dataBytes = samples.size * 2
        val buffer = ByteBuffer.allocate(WAV_HEADER_BYTES + dataBytes).order(ByteOrder.LITTLE_ENDIAN)

        buffer.put("RIFF".toByteArray(Charsets.US_ASCII))
        buffer.putInt(36 + dataBytes)
        buffer.put("WAVE".toByteArray(Charsets.US_ASCII))
        buffer.put("fmt ".toByteArray(Charsets.US_ASCII))
        buffer.putInt(16)
        buffer.putShort(1) // PCM
        buffer.putShort(1) // Mono
        buffer.putInt(sampleRate)
        buffer.putInt(sampleRate * 2) // Byte rate
        buffer.putShort(2) // Block align
        buffer.putShort(16) // Bits per sample
        buffer.put("data".toByteArray(Charsets.US_ASCII))
        buffer.putInt(dataBytes)

        for (raw in samples) {
            val clamped = raw.coerceIn(-1f, 1f)
            val pcm16 = if (clamped < 0f) {
                (clamped * 32768f).roundToInt().coerceIn(-32768, 0)
            } else {
                (clamped * 32767f).roundToInt().coerceIn(0, 32767)
            }
            buffer.putShort(pcm16.toShort())
        }
        return buffer.array()
    }
}
