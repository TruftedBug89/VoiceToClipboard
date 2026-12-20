package com.voicetoclipboard.core.speech

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class AudioCaptureEngine(
    private val sampleRate: Int = WavEncoder.SAMPLE_RATE_16K,
    private val blockSamples: Int = 1_600
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val capturing = AtomicBoolean(false)
    private var recordJob: Job? = null
    private var audioRecord: AudioRecord? = null
    private val pcmAccumulatorLock = Any()
    private val maxAccumulatorBytes = WavEncoder.MAX_AUDIO_SECONDS * sampleRate * 2
    private var pcmAccumulator = ByteArrayOutputStream()
    private val generation = AtomicLong(0L)

    @Volatile
    var lastRecordedPcm: FloatArray? = null
        private set

    val isCapturing: Boolean get() = capturing.get()

    @SuppressLint("MissingPermission")
    fun start(
        onBlock: (samples: FloatArray, level: Double) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        if (!capturing.compareAndSet(false, true)) return false
        val myGeneration = generation.incrementAndGet()

        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) {
            capturing.set(false)
            onError("Microphone buffer initialization failed.")
            return false
        }

        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf * 2, blockSamples * 4)
            )
        } catch (e: SecurityException) {
            capturing.set(false)
            onError("Microphone permission denied.")
            return false
        } catch (e: Exception) {
            capturing.set(false)
            onError(e.message ?: "Unable to open microphone.")
            return false
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            capturing.set(false)
            onError("Microphone hardware is unavailable.")
            return false
        }

        synchronized(pcmAccumulatorLock) { pcmAccumulator = ByteArrayOutputStream() }
        audioRecord = recorder
        try {
            recorder.startRecording()
        } catch (e: IllegalStateException) {
            runCatching { recorder.release() }
            audioRecord = null
            capturing.set(false)
            onError(e.message ?: "Failed to start microphone recording.")
            return false
        }

        recordJob = scope.launch {
            val shortBuf = ShortArray(blockSamples)
            val byteBuf = ByteBuffer.allocate(blockSamples * 2).order(ByteOrder.LITTLE_ENDIAN)
            try {
                while (isActive && capturing.get() && generation.get() == myGeneration) {
                    val read = recorder.read(shortBuf, 0, shortBuf.size)
                    if (generation.get() != myGeneration) break
                    if (read > 0) {
                        val floats = FloatArray(read)
                        byteBuf.clear()
                        for (i in 0 until read) {
                            val s = shortBuf[i]
                            floats[i] = s / 32768f
                            byteBuf.putShort(s)
                        }
                        synchronized(pcmAccumulatorLock) {
                            val chunkLen = read * 2
                            if (pcmAccumulator.size() + chunkLen <= maxAccumulatorBytes) {
                                pcmAccumulator.write(byteBuf.array(), 0, chunkLen)
                            }
                        }
                        val level = VadAnalyzer.computeLevel(floats)
                        onBlock(floats, level)
                    } else if (read < 0) {
                        onError("AudioRecord read error: $read")
                        break
                    }
                }
            } finally {
                runCatching { recorder.stop() }
                runCatching { recorder.release() }
                if (generation.get() == myGeneration) {
                    audioRecord = null
                    capturing.set(false)
                }
            }
        }
        return true
    }

    suspend fun stopAndGetPcm(): FloatArray {
        capturing.set(false)
        recordJob?.join()
        recordJob = null
        val bytes = synchronized(pcmAccumulatorLock) {
            val out = pcmAccumulator.toByteArray()
            pcmAccumulator = ByteArrayOutputStream()
            out
        }
        val samples = pcm16BytesToFloatArray(bytes)
        if (samples.isNotEmpty()) lastRecordedPcm = samples
        return samples
    }

    fun requestStop() {
        capturing.set(false)
        generation.incrementAndGet()
        recordJob?.cancel()
        runCatching { audioRecord?.stop() }
    }

    suspend fun cancel() {
        capturing.set(false)
        generation.incrementAndGet()
        recordJob?.join()
        recordJob = null
        synchronized(pcmAccumulatorLock) { pcmAccumulator = ByteArrayOutputStream() }
    }

    private fun pcm16BytesToFloatArray(bytes: ByteArray): FloatArray {
        val count = bytes.size / 2
        val out = FloatArray(count)
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until count) {
            out[i] = buf.short / 32768f
        }
        return out
    }
}
