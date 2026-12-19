package com.voicetoclipboard.core.speech

import com.voicetoclipboard.core.domain.LocalModelSpec
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.TranscriptionErrorCode
import com.voicetoclipboard.core.domain.TranscriptionResult
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File

object ThreadScheduler {
    fun physicalCores(): Int = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)

    fun numThreadsFor(spec: LocalModelSpec): Int {
        val cores = physicalCores()
        val cap = if (spec.backend == "whisper" || spec.tier == "big" || spec.tier == "zh-big" || spec.tier == "parakeet") 8 else 6
        return cores.coerceAtLeast(2).coerceAtMost(minOf(cap, cores)).coerceAtLeast(1)
    }
}

interface LocalSpeechEngine {
    val isRuntimeAvailable: Boolean
    suspend fun prepareRecording(modelKey: String, languageHint: String)
    suspend fun transcribe(
        modelKey: String,
        pcm: FloatArray,
        sampleRate: Int,
        languageHint: String,
        ecoMode: Boolean
    ): TranscriptionResult
    suspend fun unloadAll()
}

/**
 * Adapter boundary for the sherpa-onnx Android AAR (v2.0.4).
 * When the AAR is not yet placed in core/speech/libs/, this adapter compiles
 * and degrades cleanly by reporting RUNTIME_UNAVAILABLE so Gemini, audio, UI,
 * overlay, clipboard, and live-dictation modules work out of the box.
 */
class SherpaOfflineEngine(
    private val modelsRootDir: File,
    private val isModelInstalled: (LocalModelSpec) -> Boolean
) : LocalSpeechEngine {
    private val mutex = Mutex()

    override val isRuntimeAvailable: Boolean by lazy {
        runCatching {
            Class.forName("com.k2fsa.sherpa.onnx.OfflineRecognizer")
            true
        }.getOrDefault(false)
    }

    override suspend fun prepareRecording(modelKey: String, languageHint: String) {
        mutex.withLock {
            // Hook for eager OfflineRecognizer warm-up once the AAR is attached.
        }
    }

    override suspend fun transcribe(
        modelKey: String,
        pcm: FloatArray,
        sampleRate: Int,
        languageHint: String,
        ecoMode: Boolean
    ): TranscriptionResult = mutex.withLock {
        val spec = ModelRegistry.getModel(modelKey)
            ?: return@withLock TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.MODEL_MISSING,
                error = "Unknown local model: $modelKey"
            )
        if (!isModelInstalled(spec)) {
            return@withLock TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.MODEL_MISSING,
                error = "Model ${spec.name} is not downloaded yet."
            )
        }
        if (!isRuntimeAvailable) {
            return@withLock TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.RUNTIME_UNAVAILABLE,
                error = "Attach sherpa-onnx-android.aar in core/speech/libs/ to enable offline decoding."
            )
        }
        val modelDir = File(modelsRootDir, spec.key)
        if (!modelDir.isDirectory) {
            return@withLock TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.MODEL_MISSING,
                error = "Model directory is missing: ${spec.key}"
            )
        }
        // Native AAR bridge is invoked here once sherpa-onnx-android.aar is linked.
        TranscriptionResult(
            success = false,
            model = spec.key,
            code = TranscriptionErrorCode.RUNTIME_UNAVAILABLE,
            error = "Native sherpa-onnx bridge not yet linked in this build."
        )
    }

    override suspend fun unloadAll() {
        mutex.withLock {
            // Release native OfflineRecognizer instance when AAR is attached.
        }
    }
}
