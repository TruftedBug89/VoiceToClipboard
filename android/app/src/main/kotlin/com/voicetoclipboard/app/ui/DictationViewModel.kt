package com.voicetoclipboard.app.ui

import android.app.Application
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.voicetoclipboard.app.VoiceApp
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.CooldownTracker
import com.voicetoclipboard.core.domain.DeliveryOutcome
import com.voicetoclipboard.core.domain.DiagnosticsReportBuilder
import com.voicetoclipboard.core.domain.DownloadState
import com.voicetoclipboard.core.domain.ExportFormat
import com.voicetoclipboard.core.domain.HistoryEntry
import com.voicetoclipboard.core.domain.HistoryExporter
import com.voicetoclipboard.core.domain.LocalModelSpec
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.RecordingPhase
import com.voicetoclipboard.core.domain.SilenceWatchdog
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.speech.CalibrationResult
import com.voicetoclipboard.core.speech.VadAnalyzer
import com.voicetoclipboard.core.speech.WavEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean

data class MainUiState(
    val settings: AppSettings = AppSettings(),
    val phase: RecordingPhase = RecordingPhase.IDLE,
    val statusMessage: String = "Tap to dictate",
    val transcript: String = "",
    val liveDraft: String = "",
    val micLevel: Double = 0.0,
    val errorMessage: String? = null,
    val canRetry: Boolean = false,
    val hasApiKey: Boolean = false,
    val apiKeyCount: Int = 0,
    val installedModelKeys: Set<String> = emptySet(),
    val downloadState: DownloadState = DownloadState.Idle,
    val isCalibrating: Boolean = false,
    val calibrationFeedback: String? = null,
    val historyQuery: String = "",
    val showModelPicker: Boolean = false,
    val recommendedModelKey: String = "mini-multilingual"
)

class DictationViewModel(application: Application) : AndroidViewModel(application) {
    private val container = (application as VoiceApp).container
    private val _ui = MutableStateFlow(MainUiState())
    val uiState: StateFlow<MainUiState> = _ui.asStateFlow()

    private val historyQueryFlow = MutableStateFlow("")
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val historyItems: StateFlow<List<HistoryEntry>> = historyQueryFlow
        .flatMapLatest { q -> container.historyRepository.observe(q) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val liveCoordinator = container.buildLiveCoordinator { event ->
        _ui.update {
            it.copy(
                transcript = event.text,
                liveDraft = event.draft,
                statusMessage = when {
                    event.code != null -> "Live fallback: ${event.code}"
                    event.heldChars > 0 -> "Listening (held)"
                    else -> "Listening"
                }
            )
        }
    }

    private var activeLiveSessionId: Long? = null
    private var watchdog: SilenceWatchdog? = null
    private var recordingStartedAt: Long = 0L
    private val stopping = AtomicBoolean(false)

    init {
        viewModelScope.launch {
            val installed = withContext(Dispatchers.IO) {
                ModelRegistry.models.filter { container.modelDownloads.isInstalled(it) }.map { it.key }.toSet()
            }
            val keyCount = withContext(Dispatchers.IO) { container.secretStore.getKeyCount() }
            val uiLanguageCode = withContext(Dispatchers.IO) { container.settingsStore.load().uiLanguage.code }
            val recommendedKey = ModelRegistry.getModelKeyForTier(
                ModelRegistry.recommendedTierForRam(container.systemRamGb, uiLanguageCode)
            )
            _ui.update {
                it.copy(
                    installedModelKeys = installed,
                    hasApiKey = keyCount > 0,
                    apiKeyCount = keyCount,
                    recommendedModelKey = recommendedKey
                )
            }
        }
        viewModelScope.launch {
            container.settingsStore.settingsFlow.collect { settings ->
                _ui.update {
                    it.copy(
                        settings = settings,
                        recommendedModelKey = ModelRegistry.getModelKeyForTier(
                            ModelRegistry.recommendedTierForRam(container.systemRamGb, settings.uiLanguage.code)
                        )
                    )
                }
            }
        }
        viewModelScope.launch {
            container.modelDownloads.state.collect { dlState ->
                _ui.update { it.copy(downloadState = dlState) }
                if (dlState is DownloadState.Completed) {
                    val installed = withContext(Dispatchers.IO) {
                        ModelRegistry.models.filter { container.modelDownloads.isInstalled(it) }.map { it.key }.toSet()
                    }
                    _ui.update { it.copy(installedModelKeys = installed) }
                }
            }
        }
    }

    override fun onCleared() {
        val liveId = activeLiveSessionId
        activeLiveSessionId = null
        container.audioCapture.requestStop()
        container.modelDownloads.cancelActive()
        if (liveId != null) {
            container.appScope.launch { runCatching { liveCoordinator.end(liveId, cancel = true) } }
        }
        liveCoordinator.close()
        super.onCleared()
    }

    fun toggleRecording() {
        when (_ui.value.phase) {
            RecordingPhase.IDLE, RecordingPhase.DONE, RecordingPhase.ERROR -> startRecording()
            RecordingPhase.RECORDING -> stopRecording()
            RecordingPhase.TRANSCRIBING -> Unit
        }
    }

    fun startRecording() {
        if (container.audioCapture.isCapturing) return
        viewModelScope.launch {
            val settings = container.settingsStore.load()
            recordingStartedAt = System.currentTimeMillis()
            watchdog = SilenceWatchdog(settings.autoStopEnabled, settings.silenceThreshold, settings.autoStopSeconds)
            val liveId = if (settings.liveDictation) liveCoordinator.begin() else null
            activeLiveSessionId = liveId

            val started = container.audioCapture.start(
                onBlock = { block, level ->
                    _ui.update { it.copy(micLevel = level) }
                    if (liveId != null) liveCoordinator.push(liveId, block, level)
                    val decision = watchdog?.onFrame(
                        level = level,
                        elapsedMs = System.currentTimeMillis() - recordingStartedAt,
                        nowMs = System.currentTimeMillis()
                    )
                    if (decision?.shouldAutoStop == true) {
                        stopRecording()
                    }
                },
                onError = { err ->
                    container.logger.error("audio", err)
                    val orphan = activeLiveSessionId
                    activeLiveSessionId = null
                    if (orphan != null) {
                        viewModelScope.launch { runCatching { liveCoordinator.end(orphan, cancel = true) } }
                    }
                    _ui.update { it.copy(phase = RecordingPhase.ERROR, errorMessage = err, statusMessage = err, micLevel = 0.0) }
                }
            )

            if (!started) {
                if (liveId != null) {
                    if (activeLiveSessionId == liveId) activeLiveSessionId = null
                    liveCoordinator.end(liveId, cancel = true)
                }
                return@launch
            }
            if (settings.playFinishSound) container.soundCues.playStart()
            if (container.audioCapture.isCapturing) {
                _ui.update {
                    it.copy(
                        phase = RecordingPhase.RECORDING,
                        statusMessage = "Listening",
                        errorMessage = null,
                        liveDraft = "",
                        transcript = if (liveId != null) "" else it.transcript
                    )
                }
            }
        }
    }

    fun stopRecording() {
        if (!stopping.compareAndSet(false, true)) return
        if (!container.audioCapture.isCapturing) {
            stopping.set(false)
            return
        }
        viewModelScope.launch {
            try {
                val settings = container.settingsStore.load()
                if (settings.playFinishSound) container.soundCues.playStop()
                _ui.update { it.copy(phase = RecordingPhase.TRANSCRIBING, statusMessage = "Transcribing", micLevel = 0.0) }

                val pcm = container.audioCapture.stopAndGetPcm()
                val liveId = activeLiveSessionId
                activeLiveSessionId = null

                if (liveId != null) {
                    val summary = liveCoordinator.end(liveId, cancel = false)
                    if (summary.success) {
                        if (settings.playFinishSound) container.soundCues.playFinish()
                        _ui.update {
                            it.copy(
                                phase = RecordingPhase.DONE,
                                transcript = summary.text,
                                liveDraft = "",
                                statusMessage = if (summary.typed) "Typed into field" else "Copied to clipboard",
                                canRetry = container.audioCapture.lastRecordedPcm != null
                            )
                        }
                    } else {
                        if (settings.playFinishSound) container.soundCues.playError()
                        _ui.update {
                            it.copy(
                                phase = RecordingPhase.ERROR,
                                errorMessage = summary.error ?: summary.code ?: "Transcription failed",
                                statusMessage = summary.code ?: "Error",
                                liveDraft = "",
                                canRetry = container.audioCapture.lastRecordedPcm != null
                            )
                        }
                    }
                    return@launch
                }

                if (pcm.isEmpty()) {
                    _ui.update { it.copy(phase = RecordingPhase.ERROR, errorMessage = "No audio captured.", statusMessage = "No speech") }
                    return@launch
                }
                transcribeClassic(pcm, settings)
            } finally {
                stopping.set(false)
            }
        }
    }

    fun cancelRecording() {
        viewModelScope.launch {
            val liveId = activeLiveSessionId
            activeLiveSessionId = null
            container.audioCapture.cancel()
            if (liveId != null) liveCoordinator.end(liveId, cancel = true)
            _ui.update { it.copy(phase = RecordingPhase.IDLE, statusMessage = "Tap to dictate", liveDraft = "", micLevel = 0.0) }
        }
    }

    fun retryLastRecording() {
        val last = container.audioCapture.lastRecordedPcm ?: return
        viewModelScope.launch {
            _ui.update { it.copy(phase = RecordingPhase.TRANSCRIBING, statusMessage = "Retrying", errorMessage = null) }
            transcribeClassic(last, container.settingsStore.load())
        }
    }

    private suspend fun transcribeClassic(pcm: FloatArray, settings: AppSettings) {
        val startedAt = System.currentTimeMillis()
        val result = if (settings.sttEngine == SttEngine.GEMINI) {
            val wav = runCatching { WavEncoder.pcmToWav(pcm) }.getOrElse { err ->
                if (settings.playFinishSound) container.soundCues.playError()
                _ui.update {
                    it.copy(
                        phase = RecordingPhase.ERROR,
                        errorMessage = err.message ?: "Recording could not be encoded.",
                        statusMessage = "Error",
                        canRetry = false
                    )
                }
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
            _ui.update {
                it.copy(
                    phase = RecordingPhase.ERROR,
                    errorMessage = result.error ?: result.code ?: "Transcription failed",
                    statusMessage = result.code ?: "Error",
                    canRetry = true
                )
            }
            return
        }

        val deliveryResult = container.deliveryRouter.deliver(result.text, settings)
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
        val doneLabel = when (deliveryResult.primary) {
            DeliveryOutcome.ACCESSIBILITY_PASTED -> "Typed into field"
            DeliveryOutcome.BUBBLE_SHOWN -> "Ready in bubble"
            DeliveryOutcome.NOTIFICATION_SHOWN -> "Notification shown"
            DeliveryOutcome.CLIPBOARD_COPIED -> "Copied to clipboard"
            DeliveryOutcome.NONE -> "Done"
        }
        _ui.update {
            it.copy(
                phase = RecordingPhase.DONE,
                transcript = result.text,
                statusMessage = doneLabel,
                canRetry = true
            )
        }
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings) {
        viewModelScope.launch { container.settingsStore.update(transform) }
    }

    fun saveApiKey(rawInput: String) {
        val keys = rawInput.split(',', '\n', ';').map { it.trim() }.filter { it.isNotEmpty() }
        container.secretStore.saveApiKeys(keys)
        _ui.update { it.copy(hasApiKey = container.secretStore.hasApiKey(), apiKeyCount = container.secretStore.getKeyCount()) }
    }

    fun clearApiKeys() {
        container.secretStore.clearApiKeys()
        _ui.update { it.copy(hasApiKey = false, apiKeyCount = 0) }
    }

    fun copyTranscript() {
        val text = _ui.value.transcript
        if (text.isNotBlank()) container.clipboard.copyText(text)
    }

    fun copyText(text: String) {
        if (text.isNotBlank()) container.clipboard.copyText(text)
    }

    fun openModelPicker(open: Boolean) {
        _ui.update { it.copy(showModelPicker = open) }
    }

    fun downloadModel(spec: LocalModelSpec) {
        viewModelScope.launch { container.modelDownloads.downloadAndInstall(spec) }
    }

    fun cancelDownload() = container.modelDownloads.cancelActive()

    fun deleteModel(spec: LocalModelSpec) {
        viewModelScope.launch {
            val installed = withContext(Dispatchers.IO) {
                container.modelDownloads.deleteModel(spec)
                ModelRegistry.models.filter { container.modelDownloads.isInstalled(it) }.map { it.key }.toSet()
            }
            _ui.update { it.copy(installedModelKeys = installed) }
        }
    }

    fun calibrateNoiseFloor(durationSec: Int = 4) {
        if (_ui.value.isCalibrating || container.audioCapture.isCapturing) return
        viewModelScope.launch {
            _ui.update { it.copy(isCalibrating = true, calibrationFeedback = "Stay quiet for ${durationSec}s...") }
            val samples = mutableListOf<Double>()
            try {
                val ok = container.audioCapture.start(
                    onBlock = { _, level -> samples.add(level) },
                    onError = { err -> _ui.update { it.copy(calibrationFeedback = err) } }
                )
                if (!ok) return@launch
                delay(durationSec * 1000L)
                container.audioCapture.cancel()
                val result: CalibrationResult = VadAnalyzer.calibrate(samples)
                if (!result.hasSound) {
                    _ui.update { it.copy(calibrationFeedback = "No microphone sound detected.") }
                    return@launch
                }
                updateSettings { it.copy(silenceThreshold = result.recommendedThreshold) }
                _ui.update {
                    it.copy(
                        calibrationFeedback = "Set threshold to ${result.recommendedThreshold} (${result.environment.name.lowercase()}, p90=${result.p90.toInt()})"
                    )
                }
            } finally {
                if (container.audioCapture.isCapturing) container.audioCapture.requestStop()
                _ui.update { it.copy(isCalibrating = false) }
            }
        }
    }

    fun setHistoryQuery(query: String) {
        historyQueryFlow.value = query
        _ui.update { it.copy(historyQuery = query) }
    }

    fun deleteHistoryItem(id: String) {
        viewModelScope.launch { container.historyRepository.delete(id) }
    }

    fun clearHistory() {
        viewModelScope.launch { container.historyRepository.clear() }
    }

    suspend fun buildExportContent(format: ExportFormat): String {
        val entries = container.historyRepository.getAll()
        return HistoryExporter.serialize(entries, format)
    }

    fun copyDiagnosticsReport() {
        viewModelScope.launch {
            val s = container.settingsStore.load()
            val summary = CooldownTracker.summary(s.keyCooldowns, s.modelCooldowns)
            val report = DiagnosticsReportBuilder.build(
                appVersion = "5.3.0",
                androidSdk = Build.VERSION.SDK_INT,
                deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}",
                settings = s,
                installedModelKeys = _ui.value.installedModelKeys,
                cooldownSummary = summary,
                recentLogs = container.logger.tail(40),
                hasApiKeyConfigured = container.secretStore.hasApiKey()
            )
            container.clipboard.copyText(report, "VoiceToClipboard Diagnostics")
        }
    }
}
