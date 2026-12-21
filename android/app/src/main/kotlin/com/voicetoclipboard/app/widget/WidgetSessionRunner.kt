package com.voicetoclipboard.app.widget

import com.voicetoclipboard.app.VoiceApp
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.HistoryEntry
import com.voicetoclipboard.core.domain.LiveUpdateEvent
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.speech.LiveDictationCoordinator
import com.voicetoclipboard.core.speech.WavEncoder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

interface WidgetSessionListener {
    fun onWidgetPhase(phase: WidgetMode, text: String, draft: String, error: String? = null)
    fun onWidgetLevel(level: Double)
}

/**
 * Owns one dictation session started from the persistent floating widget.
 * Reuses the same live coordinator (LocalAgreement + segmenter) as the main screen so
 * capturing live captions and final delivery obey one code path.
 */
class WidgetSessionRunner(
    private val app: VoiceApp,
    private val listener: WidgetSessionListener
) {
    private val container = app.container
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var coordinator: LiveDictationCoordinator? = null
    private var pendingJob: Job? = null
    private var activeSessionId: Long? = null
    @Volatile private var stopping = false

    val isActive: Boolean get() = pendingJob?.isActive == true || activeSessionId != null

    fun start() {
        if (isActive) return
        stopping = false
        val job = scope.launch { runStart() }
        pendingJob = job
    }

    private suspend fun runStart() {
        if (container.audioCapture.isCapturing) {
            listener.onWidgetPhase(WidgetMode.ERROR, "", "", "A recording is already running")
            return
        }
        val settings = container.settingsStore.load()
        coordinator?.close()
        coordinator = null
        var liveId: Long? = null
        val localCoordinator = if (settings.liveDictation) {
            container.buildLiveCoordinator { event -> onLiveUpdate(event) }.also {
                coordinator = it
            }
        } else null

        if (localCoordinator != null) {
            liveId = localCoordinator.begin()
            activeSessionId = liveId
        }
        listener.onWidgetPhase(WidgetMode.RECORDING, "", "")
        var lastLevelEmit = 0L
        val ok = container.audioCapture.start(
            onBlock = { block, level ->
                val now = System.currentTimeMillis()
                if (now - lastLevelEmit >= 40) {
                    lastLevelEmit = now
                    scope.launch { listener.onWidgetLevel(level) }
                }
                if (liveId != null) localCoordinator?.push(liveId, block, level)
            },
            onError = { err ->
                container.logger.error("widget", err)
                if (!stopping) scope.launch { failSession(err) }
            }
        )
        if (!ok) {
            if (liveId != null) {
                activeSessionId = null
                runCatching { localCoordinator?.end(liveId, cancel = true) }
            }
            listener.onWidgetPhase(WidgetMode.ERROR, "", "", "Microphone unavailable")
            return
        }
        if (stopping) {
            runCatching { container.audioCapture.cancel() }
            if (liveId != null) {
                activeSessionId = null
                runCatching { localCoordinator?.end(liveId, cancel = true) }
            }
            return
        }
        if (settings.playFinishSound) container.soundCues.playStart()
    }

    private fun onLiveUpdate(event: LiveUpdateEvent) {
        if (stopping) return
        val text = event.text
        val draft = event.draft
        scope.launch {
            if (!stopping) listener.onWidgetPhase(WidgetMode.RECORDING, text, draft)
        }
    }

    fun stop() {
        if (stopping) return
        stopping = true
        if (container.audioCapture.isCapturing) {
            listener.onWidgetPhase(WidgetMode.TRANSCRIBING, "", "")
            container.audioCapture.requestStop()
        }
        scope.launch { runStop() }
    }

    private suspend fun runStop() {
        val settings = container.settingsStore.load()
        if (settings.playFinishSound) container.soundCues.playStop()
        listener.onWidgetPhase(WidgetMode.TRANSCRIBING, "", "")
        val pcm = container.audioCapture.stopAndGetPcm()
        val liveId = activeSessionId
        activeSessionId = null
        if (liveId != null) {
            val summary = coordinator?.end(liveId, cancel = false)
            if (summary?.success == true) {
                if (settings.playFinishSound) container.soundCues.playFinish()
                listener.onWidgetPhase(WidgetMode.DONE, summary.text, "")
            } else {
                if (settings.playFinishSound) container.soundCues.playError()
                listener.onWidgetPhase(
                    WidgetMode.ERROR,
                    "",
                    "",
                    summary?.error ?: summary?.code ?: "Transcription failed"
                )
            }
            return
        }
        if (pcm.isEmpty()) {
            listener.onWidgetPhase(WidgetMode.ERROR, "", "", "No audio captured")
            return
        }
        transcribeClassic(pcm, settings)
    }

    private suspend fun transcribeClassic(pcm: FloatArray, settings: AppSettings) {
        val startedAt = System.currentTimeMillis()
        val result = if (settings.sttEngine == SttEngine.GEMINI) {
            val wav = runCatching { WavEncoder.pcmToWav(pcm) }.getOrNull()
            if (wav == null) {
                listener.onWidgetPhase(WidgetMode.ERROR, "", "", "Recording too long to encode")
                return
            }
            container.geminiTranscriber.transcribe(wav, "audio/wav", settings.uiLanguage)
        } else {
            val spec = ModelRegistry.getModel(settings.localModelKey)
            val hint = spec?.let { ModelRegistry.languageHint(it, settings.localLanguage) } ?: "auto"
            container.localSpeechEngine.transcribe(settings.localModelKey, pcm, WavEncoder.SAMPLE_RATE_16K, hint, settings.ecoMode)
        }
        if (!result.success) {
            if (settings.playFinishSound) container.soundCues.playError()
            listener.onWidgetPhase(WidgetMode.ERROR, "", "", result.error ?: result.code ?: "Transcription failed")
            return
        }
        container.deliveryRouter.deliver(result.text, settings)
        val recPath = if (settings.saveRecordings) {
            runCatching { container.recordingsStore.saveWav(WavEncoder.pcmToWav(pcm)) }.getOrNull()
        } else null
        if (settings.historyEnabled) {
            container.historyRepository.add(
                HistoryEntry(
                    id = "hist_${System.currentTimeMillis()}_${(1000..9999).random()}",
                    text = result.text,
                    timestampMs = System.currentTimeMillis(),
                    engine = settings.sttEngine.wire,
                    model = result.model ?: settings.localModelKey,
                    lang = settings.uiLanguage.code,
                    chars = result.text.length,
                    durationMs = (System.currentTimeMillis() - startedAt).coerceAtLeast(0L),
                    recordingFile = recPath
                ),
                limit = settings.historyLimit
            )
        }
        if (settings.playFinishSound) container.soundCues.playFinish()
        listener.onWidgetPhase(WidgetMode.DONE, result.text, "")
    }

    fun cancel() {
        stopping = true
        scope.launch {
            val liveId = activeSessionId
            activeSessionId = null
            runCatching { container.audioCapture.cancel() }
            if (liveId != null) runCatching { coordinator?.end(liveId, cancel = true) }
            listener.onWidgetPhase(WidgetMode.IDLE, "", "")
        }
    }

    private suspend fun failSession(message: String) {
        val liveId = activeSessionId
        activeSessionId = null
        if (container.audioCapture.isCapturing) runCatching { container.audioCapture.cancel() }
        if (liveId != null) runCatching { coordinator?.end(liveId, cancel = true) }
        listener.onWidgetPhase(WidgetMode.ERROR, "", "", message)
    }

    fun dispose() {
        pendingJob?.cancel()
        pendingJob = null
        val liveId = activeSessionId
        activeSessionId = null
        val activeCoordinator = coordinator
        coordinator = null
        runCatching { container.audioCapture.requestStop() }
        if (liveId != null && activeCoordinator != null) {
            app.container.appScope.launch {
                runCatching { activeCoordinator.end(liveId, cancel = true) }
                activeCoordinator.close()
            }
        } else {
            activeCoordinator?.close()
        }
        scope.cancel()
    }
}
