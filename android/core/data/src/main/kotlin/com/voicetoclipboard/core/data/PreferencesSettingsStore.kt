package com.voicetoclipboard.core.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.SttConfigValidator
import com.voicetoclipboard.core.domain.UiLanguage
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.Locale

private val Context.vtcDataStore: DataStore<Preferences> by preferencesDataStore(name = "vtc_settings")

class PreferencesSettingsStore(
    private val context: Context,
    private val systemRamGb: Int
) {
    private val settingsKey = stringPreferencesKey("app_settings_json")
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    val settingsFlow: Flow<AppSettings> = context.vtcDataStore.data.map { prefs ->
        decodeOrDefault(prefs[settingsKey])
    }

    suspend fun load(): AppSettings = settingsFlow.first()

    suspend fun update(transform: (AppSettings) -> AppSettings): AppSettings {
        var updated = defaultSettings()
        context.vtcDataStore.edit { prefs ->
            val current = decodeOrDefault(prefs[settingsKey])
            updated = SttConfigValidator.normalize(transform(current), systemRamGb)
            prefs[settingsKey] = json.encodeToString(updated)
        }
        context.getSharedPreferences(BOOT_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_OVERLAY_ENABLED, updated.overlayEnabled)
            .apply()
        return updated
    }

    suspend fun save(settings: AppSettings): AppSettings = update { settings }

    private fun decodeOrDefault(raw: String?): AppSettings {
        if (raw.isNullOrBlank()) return defaultSettings()
        return runCatching {
            val decoded = json.decodeFromString<AppSettings>(raw)
            SttConfigValidator.normalize(decoded, systemRamGb)
        }.getOrElse { defaultSettings() }
    }

    private fun defaultSettings(): AppSettings {
        val locale = UiLanguage.fromSystemLocale(Locale.getDefault().toLanguageTag())
        return SttConfigValidator.normalize(
            AppSettings(uiLanguage = locale),
            systemRamGb
        )
    }

    companion object {
        private const val BOOT_PREFS_NAME = "vtc_boot_flags"
        private const val KEY_OVERLAY_ENABLED = "overlay_enabled"

        fun isOverlayEnabledSync(context: Context): Boolean =
            context.getSharedPreferences(BOOT_PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_OVERLAY_ENABLED, true)
    }
}
