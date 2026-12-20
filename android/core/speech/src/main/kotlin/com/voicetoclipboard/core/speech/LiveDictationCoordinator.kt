package com.voicetoclipboard.core.speech

import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.LiveCaptionFormatter
import com.voicetoclipboard.core.domain.ErrorSanitizer
import com.voicetoclipboard.core.domain.LiveSessionSummary
import com.voicetoclipboard.core.domain.LiveSegmenter
import com.voicetoclipboard.core.domain.LiveUpdateEvent
import com.voicetoclipboard.core.domain.LiveUpdateKind
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.OutputMode
import com.voicetoclipboard.core.domain.PhraseAgreement
import com.voicetoclipboard.core.domain.SegmentRange
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.domain.TextStabilizer
import com.voicetoclipboard.core.domain.TranscriptionErrorCode
import com.voicetoclipboard.core.domain.TranscriptionResult
import com.voicetoclipboard.core.domain.UiLanguage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong

private data class LiveTuning(
    val pauseMs: Int,
    val minSpeechMs: Int,
    val giveUpMs: Int,
    val maxSegmentMs: Int,
    val rollIntervalMs: Int,
    val minRollMs: Int,
    val agreeN: Int,
    val holdTail: Int,
    val rollThrottle: Double
)

class LiveDictationCoordinator(
    private val localEngine: LocalSpeechEngine,
    private val geminiTranscribe: suspend (wavBytes: ByteArray, uiLanguage: UiLanguage) -> TranscriptionResult,
    private val settingsProvider: suspend () -> AppSettings,
    private val onUpdate: (LiveUpdateEvent) -> Unit,
    private val typeIntoFocused: (String, AppSettings) -> Boolean,
    private val isTargetFocused: () -> Boolean,
    private val copyToClipboard: (String) -> Unit,
    private val onDeliverFallback: (String) -> Unit,
    private val onPressEnter: () -> Unit = {},
    private val onSaveRecording: suspend (wavBytes: ByteArray) -> String?,
    private val onAppendHistory: suspend (text: String, engine: SttEngine, model: String, lang: UiLanguage, startedAt: Long, recordingPath: String?) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val idGen = AtomicLong(0L)
    private val queueMutex = Mutex()
    private var active: ActiveSession? = null

    private inner class ActiveSession(
        val id: Long,
        val settings: AppSettings,
        val tuning: LiveTuning,
        val fastModel: Boolean,
        val startedAt: Long = System.currentTimeMillis()
    ) {
        val segmenter = LiveSegmenter(
            sampleRate = SAMPLE_RATE,
            threshold = settings.silenceThreshold,
            pauseMs = tuning.pauseMs,
            minSpeechMs = tuning.minSpeechMs,
            giveUpMs = tuning.giveUpMs,
            maxSegmentMs = tuning.maxSegmentMs
        )
        val agreement = PhraseAgreement(agreeN = tuning.agreeN, holdTail = tuning.holdTail)
        val pendingJobs = CopyOnWriteArrayList<Job>()
        @Volatile var ending = false
        @Volatile var cancelled = false
        @Volatile var rollInFlight = false
        @Volatile var finalPending = 0
        @Volatile var phraseGen = 0
        @Volatile var nextRollSample = 0
        var unconfirmedFrom: Int? = null
        var degradedCode: String? = null
        var activeRangeStart = 0
        var incrementalCount = 0
        var rollCalls = 0
        var firstPreviewMs: Long? = null
        var draft = ""
        var lastDraftSent = ""
        var pendingHeldDot = false
        var text = ""
        var typed = ""
        var held = ""
        var phrases = 0
        var usedModel: String? = null
    }

    fun close() {
        active = null
        scope.cancel()
    }

    suspend fun begin(): Long {
        val settings = settingsProvider()
        val tuning = if (settings.sttEngine == SttEngine.GEMINI) GEMINI_TUNING else LOCAL_TUNING
        val spec = ModelRegistry.getModel(settings.localModelKey)
        val fast = settings.sttEngine == SttEngine.LOCAL && tuning.rollIntervalMs > 0 && spec?.fast == true
        val session = ActiveSession(id = idGen.incrementAndGet(), settings = settings, tuning = tuning, fastModel = fast)
        active = session
        if (settings.sttEngine == SttEngine.LOCAL) {
            scope.launch {
                val hint = spec?.let { ModelRegistry.languageHint(it, settings.localLanguage) } ?: "auto"
                runCatching { localEngine.prepareRecording(settings.localModelKey, hint) }
            }
        }
        return session.id
    }

    fun push(sessionId: Long, block: FloatArray, level: Double): Boolean {
        val session = active ?: return false
        if (session.id != sessionId || session.ending) return false
        val closed = session.segmenter.push(block, level)
        for (range in closed) enqueueRange(session, range)
        if (closed.isEmpty()) maybeScheduleRoll(session)
        return true
    }

    suspend fun end(sessionId: Long, cancel: Boolean = false): LiveSessionSummary {
        val session = active ?: return LiveSessionSummary(success = false, code = TranscriptionErrorCode.NO_SESSION)
        if (session.id != sessionId) return LiveSessionSummary(success = false, code = TranscriptionErrorCode.NO_SESSION)
        session.ending = true
        if (cancel) {
            session.cancelled = true
            active = null
            if (session.settings.sttEngine == SttEngine.LOCAL && session.settings.ecoMode) {
                runCatching { localEngine.unloadAll() }
            }
            return LiveSessionSummary(success = true, cancelled = true)
        }
        val flushed = session.segmenter.flush()
        for (job in session.pendingJobs.toList()) {
            job.join()
        }
        session.pendingJobs.clear()
        for (range in flushed) {
            queueMutex.withLock { processRange(session, range) }
        }
        if (!session.cancelled && session.unconfirmedFrom != null) {
            runFinalPass(session)
        }
        active = null
        return finishSession(session)
    }

    private fun enqueueRange(session: ActiveSession, range: SegmentRange) {
        session.finalPending++
        val job = scope.launch {
            queueMutex.withLock { processRange(session, range) }
        }
        session.pendingJobs.add(job)
        job.invokeOnCompletion { session.pendingJobs.remove(job) }
    }

    private suspend fun processRange(session: ActiveSession, range: SegmentRange) {
        try {
            if (session.cancelled || session.unconfirmedFrom != null) return
            if (session.settings.sttEngine == SttEngine.GEMINI && session.incrementalCount >= GEMINI_MAX_INCREMENTAL) {
                holdUnconfirmed(session, range.start)
                return
            }
            session.activeRangeStart = range.start
            val samples = session.segmenter.slice(range.start, range.end)
            if (samples.size < MIN_CHUNK_SAMPLES) {
                session.agreement.reset()
                session.draft = ""
                return
            }
            session.incrementalCount++
            val result = safeTranscribe(session, samples)
            if (session.cancelled) return
            val isSentenceEnd = range.reason == "flush" || range.reason == "short" || range.reason == "sweep"
            if (applyFinalResult(session, result, isSentenceEnd)) return
            session.agreement.reset()
            session.draft = ""
            if (!result.success && result.code != TranscriptionErrorCode.NO_SPEECH) {
                holdUnconfirmed(session, session.activeRangeStart)
                session.degradedCode = result.code ?: TranscriptionErrorCode.TRANSCRIPTION_ERROR
                notify(session, LiveUpdateKind.DEGRADED, code = session.degradedCode)
            }
        } finally {
            session.phraseGen++
            session.finalPending = (session.finalPending - 1).coerceAtLeast(0)
            session.nextRollSample = 0
            session.lastDraftSent = ""
        }
    }

    private fun maybeScheduleRoll(session: ActiveSession) {
        if (!session.fastModel || session.settings.sttEngine != SttEngine.LOCAL) return
        if (session.cancelled || session.ending || session.unconfirmedFrom != null) return
        if (session.rollInFlight || session.finalPending > 0 || !session.segmenter.hasOpenPhrase) return
        val start = session.segmenter.openPhraseStart ?: return
        val end = session.segmenter.totalSamples
        if (end - start < session.tuning.minRollMs * SAMPLE_RATE / 1000) return
        if (end < session.nextRollSample) return

        session.rollInFlight = true
        session.nextRollSample = end + session.tuning.rollIntervalMs * SAMPLE_RATE / 1000
        val gen = session.phraseGen
        val job = scope.launch {
            try {
                queueMutex.withLock { processRoll(session, start, end, gen) }
            } finally {
                session.rollInFlight = false
            }
        }
        session.pendingJobs.add(job)
        job.invokeOnCompletion { session.pendingJobs.remove(job) }
    }

    private suspend fun processRoll(session: ActiveSession, start: Int, end: Int, gen: Int) {
        if (session.cancelled || session.ending || session.unconfirmedFrom != null) return
        if (gen != session.phraseGen || session.finalPending > 0) return
        val samples = session.segmenter.slice(start, end)
        if (samples.size < MIN_CHUNK_SAMPLES) return
        val t0 = System.currentTimeMillis()
        session.rollCalls++
        val result = safeTranscribe(session, samples)
        val elapsedMs = System.currentTimeMillis() - t0
        val nextIntervalMs = maxOf(
            session.tuning.rollIntervalMs.toLong(),
            (elapsedMs * session.tuning.rollThrottle).toLong()
        )
        session.nextRollSample = maxOf(session.nextRollSample, end + (nextIntervalMs * SAMPLE_RATE / 1000L).toInt())

        if (session.cancelled || session.ending || gen != session.phraseGen || session.finalPending > 0) return
        if (!result.success || result.text.isBlank()) return
        if (result.model != null) session.usedModel = result.model
        if (session.firstPreviewMs == null) session.firstPreviewMs = System.currentTimeMillis() - session.startedAt

        val update = session.agreement.update(result.text)
        session.draft = update.draft
        if (update.stableAppend.isNotEmpty()) {
            acceptPiece(session, update.stableAppend, isSentenceEnd = false, isFinalPhrase = false)
            return
        }
        val parts = LiveCaptionFormatter.format(session.text, session.draft)
        val captionKey = parts.committed + "\u0000" + parts.draft
        if (captionKey != session.lastDraftSent) {
            session.lastDraftSent = captionKey
            notify(session, LiveUpdateKind.PREVIEW)
        }
    }

    private suspend fun runFinalPass(session: ActiveSession) {
        val from = session.unconfirmedFrom ?: return
        session.unconfirmedFrom = null
        session.agreement.reset()
        val samples = session.segmenter.slice(from, session.segmenter.totalSamples)
        if (samples.size < MIN_CHUNK_SAMPLES) return
        val result = safeTranscribe(session, samples)
        if (!session.cancelled && !applyFinalResult(session, result, isSentenceEnd = true)) {
            if (!result.success && result.code != TranscriptionErrorCode.NO_SPEECH) {
                session.degradedCode = result.code ?: TranscriptionErrorCode.TRANSCRIPTION_ERROR
            }
        }
    }

    private suspend fun safeTranscribe(session: ActiveSession, samples: FloatArray): TranscriptionResult =
        runCatching {
            if (session.settings.sttEngine == SttEngine.GEMINI) {
                val wav = WavEncoder.pcmToWav(samples, SAMPLE_RATE)
                geminiTranscribe(wav, session.settings.uiLanguage)
            } else {
                val spec = ModelRegistry.getModel(session.settings.localModelKey)
                val hint = spec?.let { ModelRegistry.languageHint(it, session.settings.localLanguage) } ?: "auto"
                localEngine.transcribe(session.settings.localModelKey, samples, SAMPLE_RATE, hint, ecoMode = false)
            }
        }.getOrElse { e ->
            TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.TRANSCRIPTION_ERROR,
                error = ErrorSanitizer.sanitize(e)
            )
        }

    private fun applyFinalResult(session: ActiveSession, result: TranscriptionResult, isSentenceEnd: Boolean): Boolean {
        if (!result.success || result.text.isBlank()) return false
        if (result.model != null) session.usedModel = result.model
        val tail = session.agreement.finalizePhrase(result.text)
        session.draft = ""
        if (tail.isEmpty()) {
            session.phrases++
            notify(session, if (session.held.isNotEmpty()) LiveUpdateKind.HELD else LiveUpdateKind.TYPED)
            return true
        }
        acceptPiece(session, tail, isSentenceEnd = isSentenceEnd, isFinalPhrase = true)
        return true
    }

    private fun acceptPiece(session: ActiveSession, text: String, isSentenceEnd: Boolean, isFinalPhrase: Boolean) {
        if (isFinalPhrase) session.phrases++
        val soFar = session.typed + session.held
        val join = TextStabilizer.formatJoinPiece(soFar, text, isSentenceEnd = isSentenceEnd, holdTrailingPeriod = true)
        session.pendingHeldDot = !isSentenceEnd && join.strippedDot
        if (join.piece.isEmpty()) return
        session.text += join.piece
        val pending = session.held + join.piece
        if (isTargetFocused() && typeIntoFocused(pending, session.settings)) {
            session.typed += pending
            session.held = ""
            notify(session, LiveUpdateKind.TYPED)
        } else {
            session.held = pending
            notify(session, LiveUpdateKind.HELD)
        }
    }

    private fun flushHeldPeriod(session: ActiveSession) {
        if (!session.pendingHeldDot) return
        session.pendingHeldDot = false
        val soFar = session.typed + session.held
        if (soFar.isEmpty() || Regex("""[.!?]["'\u2019)]?\s*$""").containsMatchIn(soFar)) return
        session.text += "."
        val pending = session.held + "."
        if (isTargetFocused() && typeIntoFocused(pending, session.settings)) {
            session.typed += pending
            session.held = ""
        } else {
            session.held = pending
        }
    }

    private suspend fun finishSession(session: ActiveSession): LiveSessionSummary {
        flushHeldPeriod(session)
        var fallback = false
        if (session.held.isNotEmpty()) {
            if (isTargetFocused() && typeIntoFocused(session.held, session.settings)) {
                session.typed += session.held
                session.held = ""
            } else {
                fallback = true
                onDeliverFallback(session.held)
            }
        }
        val keepClipboard = session.settings.alwaysCopyToClipboard || session.settings.outputMode == OutputMode.CLIPBOARD
        if (session.text.isNotEmpty() && keepClipboard) {
            copyToClipboard(session.text)
        }
        if (session.typed.isNotEmpty() && session.settings.pressEnter && !fallback) {
            onPressEnter()
        }
        var recordingPath: String? = null
        if (session.text.isNotEmpty() && session.settings.saveRecordings) {
            recordingPath = runCatching {
                onSaveRecording(WavEncoder.pcmToWav(session.segmenter.audio(), SAMPLE_RATE))
            }.getOrNull()
        }
        if (session.text.isNotEmpty() && session.settings.historyEnabled) {
            val modelName = session.usedModel ?: if (session.settings.sttEngine == SttEngine.GEMINI) {
                session.settings.geminiModel
            } else {
                session.settings.localModelKey
            }
            runCatching {
                onAppendHistory(session.text, session.settings.sttEngine, modelName, session.settings.uiLanguage, session.startedAt, recordingPath)
            }
        }
        if (session.settings.sttEngine == SttEngine.LOCAL && session.settings.ecoMode) {
            runCatching { localEngine.unloadAll() }
        }
        if (session.text.isEmpty()) {
            val code = session.degradedCode ?: TranscriptionErrorCode.NO_SPEECH
            return LiveSessionSummary(success = false, code = code, error = if (code == TranscriptionErrorCode.NO_SPEECH) "No speech detected." else null)
        }
        return LiveSessionSummary(
            success = true,
            text = session.text,
            model = session.usedModel,
            typed = session.typed.isNotEmpty(),
            typedChars = session.typed.length,
            heldChars = session.held.length,
            phrases = session.phrases,
            rollCalls = session.rollCalls,
            firstPreviewMs = session.firstPreviewMs,
            capped = session.segmenter.capped,
            degraded = session.degradedCode
        )
    }

    private fun holdUnconfirmed(session: ActiveSession, from: Int) {
        if (session.unconfirmedFrom == null) session.unconfirmedFrom = from
    }

    private fun notify(session: ActiveSession, kind: LiveUpdateKind, code: String? = null) {
        onUpdate(
            LiveUpdateEvent(
                sessionId = session.id,
                kind = kind,
                text = session.text,
                draft = session.draft,
                heldChars = session.held.length,
                focused = isTargetFocused(),
                code = code
            )
        )
    }

    companion object {
        private const val SAMPLE_RATE = 16_000
        private const val MIN_CHUNK_SAMPLES = 2_400
        private const val GEMINI_MAX_INCREMENTAL = 4
        // Mirrors desktop stt/live-tuning.js: LA-3 + holdTail=2, 180 ms rolling previews.
        private val LOCAL_TUNING = LiveTuning(1500, 160, 4000, 12000, 180, 220, 3, 2, 1.5)
        private val GEMINI_TUNING = LiveTuning(1500, 900, 6000, 20000, 0, 0, 3, 2, 2.5)
    }
}
