package com.voicetoclipboard.core.speech

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.sin

class SoundCuePlayer {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun playStart() = playToneSequence(listOf(520.0 to 55, 740.0 to 70), volume = 0.22)
    fun playStop() = playToneSequence(listOf(660.0 to 55, 440.0 to 65), volume = 0.20)
    fun playFinish() = playToneSequence(listOf(587.0 to 60, 880.0 to 90), volume = 0.22)
    fun playError() = playToneSequence(listOf(300.0 to 100, 220.0 to 130), volume = 0.24)

    private fun playToneSequence(tones: List<Pair<Double, Int>>, volume: Double) {
        scope.launch {
            runCatching {
                val sampleRate = 24_000
                val totalSamples = tones.sumOf { (sampleRate * it.second) / 1000 }
                val pcm = ShortArray(totalSamples)
                var cursor = 0
                for ((freq, durationMs) in tones) {
                    val count = (sampleRate * durationMs) / 1000
                    for (i in 0 until count) {
                        val env = when {
                            i < 120 -> i / 120.0
                            i > count - 120 -> (count - i) / 120.0
                            else -> 1.0
                        }.coerceIn(0.0, 1.0)
                        val wave = sin(2.0 * PI * freq * i / sampleRate)
                        pcm[cursor++] = (wave * env * volume * Short.MAX_VALUE).toInt().toShort()
                    }
                }
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                val format = AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
                val track = AudioTrack.Builder()
                    .setAudioAttributes(attrs)
                    .setAudioFormat(format)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(pcm.size * 2)
                    .build()
                try {
                    track.write(pcm, 0, pcm.size)
                    track.play()
                    val sleepMs = tones.sumOf { it.second }.toLong() + 80L
                    kotlinx.coroutines.delay(sleepMs)
                } finally {
                    runCatching { track.release() }
                }
            }
        }
    }
}
