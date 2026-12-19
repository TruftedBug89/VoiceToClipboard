package com.voicetoclipboard.core.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTests {
    @Test
    fun wavEncoderWritesValidHeaderAndPcm16() {
        val samples = FloatArray(160) { if (it % 2 == 0) 0.5f else -0.5f }
        val wav = WavEncoder.pcmToWav(samples, 16_000)
        assertEquals(WavEncoder.WAV_HEADER_BYTES + samples.size * 2, wav.size)
        assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
        assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
        assertEquals("data", String(wav, 36, 4, Charsets.US_ASCII))
    }

    @Test(expected = IllegalArgumentException::class)
    fun wavEncoderRejectsEmptyBuffer() {
        WavEncoder.pcmToWav(FloatArray(0))
    }

    @Test(expected = IllegalArgumentException::class)
    fun wavEncoderRejectsNonFiniteSample() {
        WavEncoder.pcmToWav(floatArrayOf(0f, Float.NaN, 0.2f))
    }

    @Test
    fun vadAnalyzerComputesCalibrationAndEnvironment() {
        val quietSamples = List(50) { 0.0 }
        val noSound = VadAnalyzer.calibrate(quietSamples)
        assertFalse(noSound.hasSound)

        val roomNoise = (1..100).map { 8.0 + (it % 10) }
        val result = VadAnalyzer.calibrate(roomNoise)
        assertTrue(result.hasSound)
        assertEquals(NoiseEnvironment.NORMAL, result.environment)
        assertTrue(result.recommendedThreshold in 2..100)
    }
}
