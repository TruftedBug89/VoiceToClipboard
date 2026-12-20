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

    @Test
    fun liveCoordinatorRunsEndToEndWithFakeEngine() = kotlinx.coroutines.runBlocking {
        val fake = object : LocalSpeechEngine {
            override val isRuntimeAvailable: Boolean = true

            override suspend fun prepareRecording(modelKey: String, languageHint: String) = Unit

            override suspend fun transcribe(
                modelKey: String,
                pcm: FloatArray,
                sampleRate: Int,
                languageHint: String,
                ecoMode: Boolean
            ): com.voicetoclipboard.core.domain.TranscriptionResult =
                com.voicetoclipboard.core.domain.TranscriptionResult(
                    success = true,
                    text = "hello world this is a test",
                    model = "moonshine-en"
                )

            override suspend fun unloadAll() = Unit
        }
        val events = java.util.Collections.synchronizedList(
            mutableListOf<com.voicetoclipboard.core.domain.LiveUpdateEvent>()
        )
        val copied = mutableListOf<String>()
        val saved = mutableListOf<ByteArray>()
        val coordinator = LiveDictationCoordinator(
            localEngine = fake,
            geminiTranscribe = { _, _ -> com.voicetoclipboard.core.domain.TranscriptionResult(false) },
            settingsProvider = {
                com.voicetoclipboard.core.domain.AppSettings(
                    sttEngine = com.voicetoclipboard.core.domain.SttEngine.LOCAL,
                    localTier = "moonshine",
                    ecoMode = false,
                    historyEnabled = true,
                    saveRecordings = true
                )
            },
            onUpdate = { events.add(it) },
            typeIntoFocused = { _, _ -> false },
            isTargetFocused = { false },
            copyToClipboard = { copied.add(it) },
            onDeliverFallback = { copied.add(it) },
            onSaveRecording = { wav ->
                saved.add(wav)
                "recording.wav"
            },
            onAppendHistory = { _, _, _, _, _, _ -> }
        )
        val id = coordinator.begin()
        assertTrue(coordinator.push(id, FloatArray(1600) { 0.1f }, 40.0))
        repeat(8) { coordinator.push(id, FloatArray(1600) { 0.1f }, 40.0) }
        repeat(25) { coordinator.push(id, FloatArray(1600) { 0.0f }, 1.0) }
        val summary = coordinator.end(id)
        assertTrue("expected success but got ${summary.error}", summary.success)
        assertTrue(summary.text.isNotBlank())
        assertTrue(copied.isNotEmpty())
        assertTrue(saved.isNotEmpty())
        assertTrue(events.isNotEmpty())
        coordinator.close()
    }
}
