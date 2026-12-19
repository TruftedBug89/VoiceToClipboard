package com.voicetoclipboard.core.domain

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class SafeRingLogger(private val maxEntries: Int = 200) {
    private val lock = Any()
    private val entries = ArrayDeque<String>(maxEntries)
    private val timeFormat = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)

    fun info(tag: String, message: String) = append("INFO", tag, message)
    fun warn(tag: String, message: String) = append("WARN", tag, message)
    fun error(tag: String, message: String, throwable: Throwable? = null) {
        val detail = if (throwable != null) "$message: ${ErrorSanitizer.sanitize(throwable)}" else message
        append("ERROR", tag, detail)
    }

    private fun append(level: String, tag: String, rawMessage: String) {
        val safe = ErrorSanitizer.sanitize(rawMessage)
        val ts = synchronized(lock) {
            val stamp = timeFormat.format(Date())
            val line = "$stamp [$level] [$tag] $safe"
            if (entries.size >= maxEntries) entries.removeFirst()
            entries.addLast(line)
            line
        }
        // Intentionally avoid logging raw values or Android Log calls in pure JVM module.
        @Suppress("UNUSED_VARIABLE")
        val unused = ts
    }

    fun tail(count: Int = 40): List<String> = synchronized(lock) {
        entries.toList().takeLast(count.coerceAtLeast(0))
    }

    fun clear() = synchronized(lock) {
        entries.clear()
    }
}

object DiagnosticsReportBuilder {
    fun build(
        appVersion: String,
        androidSdk: Int,
        deviceModel: String,
        settings: AppSettings,
        installedModelKeys: Set<String>,
        cooldownSummary: CooldownSummary,
        recentLogs: List<String>,
        hasApiKeyConfigured: Boolean
    ): String = buildString {
        appendLine("VoiceToClipboard Android Diagnostics")
        appendLine("Version: $appVersion (SDK $androidSdk, $deviceModel)")
        appendLine("Engine: ${settings.sttEngine.wire}")
        appendLine("Local tier: ${settings.localTier} (${settings.localModelKey}), lang=${settings.localLanguage}")
        appendLine("Installed models: ${installedModelKeys.sorted().joinToString(", ").ifEmpty { "none" }}")
        appendLine("Gemini model: ${settings.geminiModel}, key configured: $hasApiKeyConfigured")
        appendLine("Gemini cooldowns: models=${cooldownSummary.modelsActive}, keys=${cooldownSummary.keysActive}, retryInMs=${cooldownSummary.nextRetryInMs}")
        appendLine("Live dictation: ${settings.liveDictation}, ecoMode=${settings.ecoMode}, output=${settings.outputMode.wire}")
        appendLine("Auto-stop: ${settings.autoStopEnabled} (${settings.autoStopSeconds}s, threshold=${settings.silenceThreshold})")
        appendLine("Theme: ${settings.widgetStyle.wire}, locale=${settings.uiLanguage.code}, smoothMotion=${settings.smoothMotion}")
        appendLine()
        appendLine("Recent logs (redacted):")
        recentLogs.takeLast(40).forEach { appendLine(ErrorSanitizer.sanitize(it)) }
    }
}
