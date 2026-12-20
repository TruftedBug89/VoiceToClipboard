package com.voicetoclipboard.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.voicetoclipboard.app.theme.LocalVtcPalette
import com.voicetoclipboard.app.theme.VtcPalettes
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.AutotypeMethod
import com.voicetoclipboard.core.domain.CooldownTracker
import com.voicetoclipboard.core.domain.OutputMode
import com.voicetoclipboard.core.domain.SttEngine
import com.voicetoclipboard.core.domain.UiLanguage
import com.voicetoclipboard.core.domain.WidgetStyle
import java.util.Locale
import kotlin.math.roundToInt

@Composable
fun SettingsScreen(
    state: MainUiState,
    onUpdateSettings: ((AppSettings) -> AppSettings) -> Unit,
    onSaveApiKey: (String) -> Unit,
    onClearApiKeys: () -> Unit,
    onOpenModels: () -> Unit,
    onCalibrate: () -> Unit,
    onOpenOverlaySettings: () -> Unit,
    onOpenAccessibilitySettings: () -> Unit,
    accessibilitySupported: Boolean,
    onSetOverlayEnabled: (Boolean) -> Unit,
    onCopyDiagnostics: () -> Unit
) {
    val palette = LocalVtcPalette.current
    val s = state.settings
    var keyDraft by remember { mutableStateOf("") }
    val cooldowns = remember(s.keyCooldowns, s.modelCooldowns) {
        CooldownTracker.summary(s.keyCooldowns, s.modelCooldowns)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        SectionCard("Speech Engine") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = s.sttEngine == SttEngine.LOCAL, onClick = { onUpdateSettings { it.copy(sttEngine = SttEngine.LOCAL) } }, label = { Text("Offline Local") })
                FilterChip(selected = s.sttEngine == SttEngine.GEMINI, onClick = { onUpdateSettings { it.copy(sttEngine = SttEngine.GEMINI) } }, label = { Text("Gemini Cloud") })
            }
            OutlinedButton(onClick = onOpenModels, modifier = Modifier.fillMaxWidth()) {
                Text("Browse Offline Models (${state.installedModelKeys.size} installed)")
            }
            SwitchRow("Live dictation (rolling LA-3)", s.liveDictation) { v -> onUpdateSettings { it.copy(liveDictation = v) } }
            SwitchRow("Eco mode (unload after decode)", s.ecoMode) { v -> onUpdateSettings { it.copy(ecoMode = v) } }
        }

        SectionCard("Floating Widget") {
            SwitchRow("Show floating widget over other apps", s.overlayEnabled) { v -> onSetOverlayEnabled(v) }
            Text(
                "Drag the mic orb anywhere. Tap it to dictate; tap the gear chip for tiny quick settings. Its position is saved.",
                style = MaterialTheme.typography.labelSmall,
                color = palette.textDim
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onOpenOverlaySettings) { Text("Overlay permission") }
            }
        }

        SectionCard("Gemini Cloud API") {
            Text("Preferred model", style = MaterialTheme.typography.labelLarge)
            AppSettings.GEMINI_MODELS.forEach { model ->
                FilterChip(
                    selected = s.geminiModel == model,
                    onClick = { onUpdateSettings { it.copy(geminiModel = model) } },
                    label = { Text(model) }
                )
            }
            Text(
                text = "Keys stored (Keystore AES-GCM): ${state.apiKeyCount} | Active cooldowns: ${cooldowns.modelsActive} models, ${cooldowns.keysActive} keys",
                style = MaterialTheme.typography.labelSmall,
                color = palette.textDim
            )
            OutlinedTextField(
                value = keyDraft,
                onValueChange = { keyDraft = it },
                label = { Text("Paste API key(s), comma-separated") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { onSaveApiKey(keyDraft); keyDraft = "" }, enabled = keyDraft.isNotBlank()) { Text("Save Encrypted") }
                TextButton(onClick = onClearApiKeys, enabled = state.hasApiKey) { Text("Clear Keys") }
            }
        }

        SectionCard("Output & Delivery") {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutputMode.entries.forEach { mode ->
                    FilterChip(
                        selected = s.outputMode == mode,
                        onClick = { onUpdateSettings { it.copy(outputMode = mode) } },
                        label = { Text(mode.wire) }
                    )
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AutotypeMethod.entries.forEach { method ->
                    FilterChip(
                        selected = s.autotypeMethod == method,
                        onClick = { onUpdateSettings { it.copy(autotypeMethod = method) } },
                        label = { Text("Auto-type: ${method.wire}") }
                    )
                }
            }
            SwitchRow("Always copy to clipboard", s.alwaysCopyToClipboard) { v -> onUpdateSettings { it.copy(alwaysCopyToClipboard = v) } }
            SwitchRow("Press Enter after auto-type", s.pressEnter) { v -> onUpdateSettings { it.copy(pressEnter = v) } }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (accessibilitySupported) {
                    OutlinedButton(onClick = onOpenAccessibilitySettings) { Text("Accessibility") }
                }
            }
            if (!accessibilitySupported) {
                Text(
                    "Standard build: Accessibility auto-type is not included. Results copy to the clipboard so you can paste manually.",
                    style = MaterialTheme.typography.labelSmall,
                    color = palette.textDim
                )
            }
        }

        SectionCard("Silence Detection & Auto-Stop") {
            SwitchRow("Auto-stop on silence", s.autoStopEnabled) { v -> onUpdateSettings { it.copy(autoStopEnabled = v) } }
            Text("Pause duration: ${String.format(Locale.US, "%.1f", s.autoStopSeconds)}s", style = MaterialTheme.typography.bodySmall)
            Slider(
                value = s.autoStopSeconds,
                onValueChange = { v -> onUpdateSettings { it.copy(autoStopSeconds = v) } },
                valueRange = 1.5f..5.0f
            )
            Text("Silence threshold: ${s.silenceThreshold}", style = MaterialTheme.typography.bodySmall)
            Slider(
                value = s.silenceThreshold.toFloat(),
                onValueChange = { v -> onUpdateSettings { it.copy(silenceThreshold = v.roundToInt()) } },
                valueRange = 2f..100f
            )
            OutlinedButton(onClick = onCalibrate, enabled = !state.isCalibrating) {
                Text(if (state.isCalibrating) "Calibrating..." else "Auto-calibrate noise floor")
            }
            state.calibrationFeedback?.let {
                Text(it, style = MaterialTheme.typography.labelSmall, color = palette.success)
            }
        }

        SectionCard("Appearance & Motion") {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                WidgetStyle.entries.forEach { style ->
                    val swatchPalette = VtcPalettes.forStyle(style)
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.clickable { onUpdateSettings { it.copy(widgetStyle = style) } }
                    ) {
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(swatchPalette.primary)
                                .border(
                                    width = if (s.widgetStyle == style) 3.dp else 1.dp,
                                    color = if (s.widgetStyle == style) palette.textMain else palette.border,
                                    shape = CircleShape
                                )
                        )
                        Text(style.wire, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            SwitchRow("Smooth motion", s.smoothMotion) { v -> onUpdateSettings { it.copy(smoothMotion = v) } }
            SwitchRow("Idle fade on floating bubble", s.idleFadeEnabled) { v -> onUpdateSettings { it.copy(idleFadeEnabled = v) } }
            Text("Idle opacity: ${(s.idleOpacity * 100f).roundToInt()}%", style = MaterialTheme.typography.bodySmall)
            Slider(
                value = s.idleOpacity,
                onValueChange = { v -> onUpdateSettings { it.copy(idleOpacity = v) } },
                valueRange = 0.1f..0.9f
            )
        }

        SectionCard("General & Privacy") {
            SwitchRow("Sound cues", s.playFinishSound) { v -> onUpdateSettings { it.copy(playFinishSound = v) } }
            SwitchRow("Save WAV recordings", s.saveRecordings) { v -> onUpdateSettings { it.copy(saveRecordings = v) } }
            SwitchRow("Keep transcription history", s.historyEnabled) { v -> onUpdateSettings { it.copy(historyEnabled = v) } }
            Text("History limit: ${s.historyLimit}", style = MaterialTheme.typography.bodySmall)
            Slider(
                value = s.historyLimit.toFloat(),
                onValueChange = { v -> onUpdateSettings { it.copy(historyLimit = v.roundToInt()) } },
                valueRange = 10f..500f
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                UiLanguage.entries.forEach { lang ->
                    FilterChip(
                        selected = s.uiLanguage == lang,
                        onClick = { onUpdateSettings { it.copy(uiLanguage = lang) } },
                        label = { Text(lang.code.uppercase()) }
                    )
                }
            }
            OutlinedButton(onClick = onCopyDiagnostics, modifier = Modifier.fillMaxWidth()) {
                Text("Copy Redacted Diagnostics")
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    val palette = LocalVtcPalette.current
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = palette.surface,
        modifier = Modifier.fillMaxWidth().border(1.dp, palette.border, RoundedCornerShape(14.dp))
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = palette.primaryHover)
            content()
        }
    }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
