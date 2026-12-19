package com.voicetoclipboard.app

import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.content.Intent
import com.voicetoclipboard.core.clipboard.ClipboardHelper
import com.voicetoclipboard.core.clipboard.OutputDeliveryRouter
import com.voicetoclipboard.core.clipboard.PasteNotificationHelper
import com.voicetoclipboard.core.data.HistoryDatabase
import com.voicetoclipboard.core.data.HistoryRepository
import com.voicetoclipboard.core.data.KeystoreSecretStore
import com.voicetoclipboard.core.data.PreferencesSettingsStore
import com.voicetoclipboard.core.data.RecordingsStore
import com.voicetoclipboard.core.domain.SafeRingLogger
import com.voicetoclipboard.core.network.CooldownState
import com.voicetoclipboard.core.network.GeminiTranscriber
import com.voicetoclipboard.core.network.ModelDownloadManager
import com.voicetoclipboard.core.speech.AudioCaptureEngine
import com.voicetoclipboard.core.speech.LiveDictationCoordinator
import com.voicetoclipboard.core.speech.SherpaOfflineEngine
import com.voicetoclipboard.core.speech.SoundCuePlayer
import kotlinx.coroutines.launch
import java.io.File
import kotlin.math.ceil

class VoiceApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        container.notifications.ensureChannels()
        container.appScope.launch {
            container.modelDownloads.pruneStaleTempFiles()
        }
    }
}

class AppContainer(context: Context) {
    private val appContext = context.applicationContext
    val appScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
    val overlayRunning = kotlinx.coroutines.flow.MutableStateFlow(false)
    val systemRamGb: Int = detectRamGb(appContext)
    val logger = SafeRingLogger(maxEntries = 200)
    val modelsDir: File = File(appContext.filesDir, "models")

    val settingsStore = PreferencesSettingsStore(appContext, systemRamGb)
    val secretStore = KeystoreSecretStore(appContext)
    val historyDb = HistoryDatabase.create(appContext)
    val historyRepository = HistoryRepository(historyDb.historyDao())
    val recordingsStore = RecordingsStore(appContext)

    val modelDownloads = ModelDownloadManager(modelsDir)
    val localSpeechEngine = SherpaOfflineEngine(
        modelsRootDir = modelsDir,
        isModelInstalled = { modelDownloads.isInstalled(it) }
    )
    val audioCapture = AudioCaptureEngine()
    val soundCues = SoundCuePlayer()
    val clipboard = ClipboardHelper(appContext)
    val notifications = PasteNotificationHelper(appContext)

    val deliveryRouter = OutputDeliveryRouter(
        clipboard = clipboard,
        notifications = notifications,
        openAppIntentProvider = {
            Intent(appContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
        }
    )

    val geminiTranscriber = GeminiTranscriber(
        apiKeysProvider = { secretStore.getApiKeys() },
        cooldownProvider = {
            val s = settingsStore.load()
            CooldownState(s.modelCooldowns, s.keyCooldowns)
        },
        cooldownSaver = { state ->
            settingsStore.update {
                it.copy(modelCooldowns = state.modelCooldowns, keyCooldowns = state.keyCooldowns)
            }
        },
        preferredModelProvider = { settingsStore.load().geminiModel },
        onFallback = { model, keyIdx ->
            logger.warn("gemini", "Switched to fallback model=$model (key #$keyIdx)")
        },
        onWarn = { msg -> logger.warn("gemini", msg) }
    )

    private fun detectRamGb(context: Context): Int {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return 4
        val info = ActivityManager.MemoryInfo()
        am.getMemoryInfo(info)
        return ceil(info.totalMem / (1024.0 * 1024.0 * 1024.0)).toInt().coerceAtLeast(1)
    }

    fun buildLiveCoordinator(
        onUpdate: (com.voicetoclipboard.core.domain.LiveUpdateEvent) -> Unit
    ): LiveDictationCoordinator = LiveDictationCoordinator(
        localEngine = localSpeechEngine,
        geminiTranscribe = { wav, lang -> geminiTranscriber.transcribe(wav, "audio/wav", lang) },
        settingsProvider = { settingsStore.load() },
        onUpdate = onUpdate,
        typeIntoFocused = { text, settings ->
            deliveryRouter.tryDirectType(text, settings)
        },
        isTargetFocused = { deliveryRouter.canDirectType() },
        copyToClipboard = { text -> clipboard.copyText(text) },
        onDeliverFallback = { text ->
            val didCopy = clipboard.copyText(text)
            notifications.showResultToast(
                if (didCopy) "Copied to clipboard" else "Transcription ready",
                text,
                Intent(appContext, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
            )
        },
        onPressEnter = {
            com.voicetoclipboard.core.clipboard.DictationAccessibilityService.instance?.insertText(
                "\n",
                com.voicetoclipboard.core.domain.AutotypeMethod.UNICODE,
                pressEnter = true
            )
        },
        onSaveRecording = { wav -> recordingsStore.saveWav(wav) },
        onAppendHistory = { text, engine, model, lang, startedAt, path ->
            val limit = settingsStore.load().historyLimit
            historyRepository.add(
                com.voicetoclipboard.core.domain.HistoryEntry(
                    id = "hist_${System.currentTimeMillis()}_${(1000..9999).random()}",
                    text = text,
                    timestampMs = System.currentTimeMillis(),
                    engine = engine.wire,
                    model = model,
                    lang = lang.code,
                    chars = text.length,
                    durationMs = (System.currentTimeMillis() - startedAt).coerceAtLeast(0L),
                    recordingFile = path
                ),
                limit = limit
            )
        }
    )
}
