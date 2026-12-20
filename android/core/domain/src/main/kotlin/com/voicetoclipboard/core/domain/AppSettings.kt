package com.voicetoclipboard.core.domain

import kotlinx.serialization.Serializable

@Serializable
enum class SttEngine(val wire: String) {
    LOCAL("local"),
    GEMINI("gemini");

    companion object {
        fun fromWire(value: String?): SttEngine =
            if (value == GEMINI.wire) GEMINI else LOCAL
    }
}

@Serializable
enum class OutputMode(val wire: String) {
    CLIPBOARD("clipboard"),
    AUTOTYPE("autotype"),
    BUBBLE("bubble"),
    TOAST("toast");

    companion object {
        fun fromWire(value: String?): OutputMode =
            entries.firstOrNull { it.wire == value } ?: CLIPBOARD
    }
}

@Serializable
enum class AutotypeMethod(val wire: String) {
    UNICODE("unicode"),
    PASTE("paste");

    companion object {
        fun fromWire(value: String?): AutotypeMethod =
            if (value == PASTE.wire) PASTE else UNICODE
    }
}

@Serializable
enum class WidgetStyle(val wire: String) {
    CRIMSON("crimson"),
    OCEAN("ocean"),
    AURORA("aurora"),
    TERMINAL("terminal");

    companion object {
        fun fromWire(value: String?): WidgetStyle =
            entries.firstOrNull { it.wire == value } ?: CRIMSON
    }
}

@Serializable
enum class UiLanguage(val code: String) {
    EN("en"),
    ES("es"),
    ZH("zh");

    companion object {
        fun fromSystemLocale(tag: String?): UiLanguage {
            val lower = tag.orEmpty().lowercase()
            return when {
                lower.startsWith("es") -> ES
                lower.startsWith("zh") -> ZH
                else -> EN
            }
        }
    }
}

@Serializable
data class AppSettings(
    val configVersion: Int = CONFIG_VERSION,
    val sttEngine: SttEngine = SttEngine.LOCAL,
    val localTier: String = "mini",
    val localLanguage: String = "auto",
    val geminiModel: String = GEMINI_MODELS.first(),
    val ecoMode: Boolean = true,
    val liveDictation: Boolean = true,
    val outputMode: OutputMode = OutputMode.CLIPBOARD,
    val autotypeMethod: AutotypeMethod = AutotypeMethod.UNICODE,
    val pressEnter: Boolean = false,
    val alwaysCopyToClipboard: Boolean = true,
    val pasteKey: String = " ",
    val autoStopEnabled: Boolean = false,
    val autoStopSeconds: Float = 3.5f,
    val silenceThreshold: Int = 12,
    val alwaysOnTop: Boolean = true,
    val playFinishSound: Boolean = true,
    val saveRecordings: Boolean = false,
    val micDeviceId: String = "",
    val micDeviceLabel: String = "",
    val historyEnabled: Boolean = false,
    val historyLimit: Int = 50,
    val smoothMotion: Boolean = false,
    val idleFadeEnabled: Boolean = true,
    val idleOpacity: Float = 0.65f,
    val widgetStyle: WidgetStyle = WidgetStyle.CRIMSON,
    val uiLanguage: UiLanguage = UiLanguage.EN,
    val firstRunDone: Boolean = false,
    // Persistent floating widget (Android equivalent of the desktop draggable widget).
    val overlayEnabled: Boolean = true,
    // Normalized overlay anchor (0..1 of screen width/height). Negative X means "use default".
    val widgetX: Float = -1f,
    val widgetY: Float = 0.32f,
    val modelCooldowns: Map<String, Long> = emptyMap(),
    val keyCooldowns: Map<String, Long> = emptyMap()
) {
    val localModelKey: String
        get() = ModelRegistry.getModelKeyForTier(localTier)

    companion object {
        const val CONFIG_VERSION = 6
        val GEMINI_MODELS: List<String> = listOf(
            "gemini-transcribe-1",
            "gemini-3.5-flash-lite",
            "gemini-3.8-flash",
            "gemini-3.1-flash-lite"
        )
    }
}

object SttConfigValidator {
    fun resolveGeminiModel(value: String?): String =
        if (value != null && AppSettings.GEMINI_MODELS.contains(value)) value
        else AppSettings.GEMINI_MODELS.first()

    fun clampHistoryLimit(value: Int): Int = value.coerceIn(10, 500)

    fun clampAutoStopSeconds(value: Float): Float =
        if (value.isFinite()) value.coerceIn(1.5f, 5.0f) else 3.5f

    fun clampSilenceThreshold(value: Int): Int = value.coerceIn(2, 100)

    fun clampIdleOpacity(value: Float): Float =
        if (value.isFinite()) value.coerceIn(0.1f, 0.9f) else 0.65f

    fun clampPasteKey(value: String?): String =
        if (!value.isNullOrEmpty() && value.length <= 12) value else " "

    fun clampWidgetX(value: Float): Float =
        if (value.isFinite() && value >= 0f) value.coerceIn(0f, 1f) else -1f

    fun clampWidgetY(value: Float): Float =
        if (value.isFinite()) value.coerceIn(0f, 1f) else 0.32f

    fun validateSpeechLanguage(tier: String, value: String?): String {
        val supported = when (tier) {
            "canary" -> listOf("en", "es", "de", "fr")
            "light", "big" -> listOf("en", "es", "zh")
            else -> emptyList()
        }
        return if (value != null && supported.contains(value)) value else "auto"
    }

    fun normalize(settings: AppSettings, systemRamGb: Int): AppSettings {
        val validTier = if (ModelRegistry.isValidTier(settings.localTier)) {
            settings.localTier
        } else {
            ModelRegistry.recommendedTierForRam(systemRamGb, settings.uiLanguage.code)
        }
        return settings.copy(
            configVersion = AppSettings.CONFIG_VERSION,
            localTier = validTier,
            localLanguage = validateSpeechLanguage(validTier, settings.localLanguage),
            geminiModel = resolveGeminiModel(settings.geminiModel),
            pasteKey = clampPasteKey(settings.pasteKey),
            autoStopSeconds = clampAutoStopSeconds(settings.autoStopSeconds),
            silenceThreshold = clampSilenceThreshold(settings.silenceThreshold),
            historyLimit = clampHistoryLimit(settings.historyLimit),
            idleOpacity = clampIdleOpacity(settings.idleOpacity),
            widgetX = clampWidgetX(settings.widgetX),
            widgetY = clampWidgetY(settings.widgetY)
        )
    }
}
