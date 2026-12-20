package com.voicetoclipboard.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.voicetoclipboard.app.theme.LocalVtcPalette
import com.voicetoclipboard.core.domain.ModelRegistry
import com.voicetoclipboard.core.domain.RecordingPhase
import com.voicetoclipboard.core.domain.SttEngine

@Composable
fun MainScreen(
    state: MainUiState,
    onMicClick: () -> Unit,
    onCancelClick: () -> Unit,
    onRetryClick: () -> Unit,
    onCopyClick: () -> Unit,
    onEngineChange: (SttEngine) -> Unit,
    onOpenModels: () -> Unit,
    onToggleOverlay: () -> Unit,
    overlayRunning: Boolean,
    onDismissTour: () -> Unit
) {
    val palette = LocalVtcPalette.current
    val activeModelName = if (state.settings.sttEngine == SttEngine.GEMINI) {
        state.settings.geminiModel
    } else {
        ModelRegistry.getModel(state.settings.localModelKey)?.name ?: state.settings.localModelKey
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)
        ) {
            FilterChip(
                selected = state.settings.sttEngine == SttEngine.LOCAL,
                onClick = { onEngineChange(SttEngine.LOCAL) },
                label = { Text("Offline") }
            )
            FilterChip(
                selected = state.settings.sttEngine == SttEngine.GEMINI,
                onClick = { onEngineChange(SttEngine.GEMINI) },
                label = { Text("Gemini Cloud") }
            )
        }

        Spacer(Modifier.height(8.dp))
        Text(
            text = activeModelName,
            style = MaterialTheme.typography.labelLarge,
            color = palette.textDim,
            textAlign = TextAlign.Center
        )

        Spacer(Modifier.height(24.dp))
        VisualizerOrb(
            phase = state.phase,
            level = state.micLevel,
            smoothMotion = state.settings.smoothMotion,
            onClick = onMicClick
        )

        Spacer(Modifier.height(12.dp))
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = palette.surface,
            modifier = Modifier.border(1.dp, palette.border, RoundedCornerShape(999.dp))
        ) {
            Text(
                text = state.statusMessage,
                color = when (state.phase) {
                    RecordingPhase.RECORDING -> palette.primaryHover
                    RecordingPhase.ERROR -> palette.error
                    RecordingPhase.DONE -> palette.success
                    else -> palette.textMain
                },
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
            )
        }

        if (state.phase == RecordingPhase.RECORDING) {
            Spacer(Modifier.height(8.dp))
            TextButton(onClick = onCancelClick) {
                Icon(Icons.Filled.Close, contentDescription = null)
                Spacer(Modifier.padding(start = 4.dp))
                Text("Cancel")
            }
        }

        Spacer(Modifier.height(20.dp))

        // Live caption / transcript card
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = palette.surface,
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, palette.border, RoundedCornerShape(16.dp))
        ) {
            Column(modifier = Modifier.padding(16.dp)) {
                if (state.errorMessage != null) {
                    Text(
                        text = state.errorMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = palette.error
                    )
                    if (state.transcript.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                    }
                }
                if (state.transcript.isBlank() && state.liveDraft.isBlank()) {
                    if (state.errorMessage == null) {
                        Text(
                            text = "Your dictated text will appear here and copy automatically.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.textDim
                        )
                    }
                } else {
                    Text(
                        text = state.transcript,
                        style = MaterialTheme.typography.bodyLarge,
                        color = palette.textMain
                    )
                    if (state.liveDraft.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = state.liveDraft,
                            style = MaterialTheme.typography.bodyMedium,
                            fontStyle = FontStyle.Italic,
                            color = palette.primaryHover
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally)
        ) {
            OutlinedButton(onClick = onCopyClick, enabled = state.transcript.isNotBlank()) {
                Icon(Icons.Filled.ContentCopy, contentDescription = null)
                Spacer(Modifier.padding(start = 4.dp))
                Text("Copy")
            }
            OutlinedButton(onClick = onRetryClick, enabled = state.canRetry && state.phase != RecordingPhase.RECORDING) {
                Icon(Icons.Filled.Refresh, contentDescription = null)
                Spacer(Modifier.padding(start = 4.dp))
                Text("Retry")
            }
        }

        Spacer(Modifier.height(14.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally)
        ) {
            AssistChip(
                onClick = onOpenModels,
                label = { Text("Models") },
                leadingIcon = { Icon(Icons.Filled.Memory, contentDescription = null) }
            )
            AssistChip(
                onClick = onToggleOverlay,
                label = { Text(if (overlayRunning) "Widget: on" else "Widget: off") },
                leadingIcon = { Icon(Icons.Filled.Layers, contentDescription = null) }
            )
        }
    }

    if (!state.settings.firstRunDone) {
        AlertDialog(
            onDismissRequest = onDismissTour,
            title = { Text("Welcome to VoiceToClipboard") },
            text = {
                Text(
                    "Dictate locally offline with sherpa-onnx models or opt in to Gemini cloud transcription. " +
                        "Tap the mic orb to start, or use the floating Widget button and Quick Settings tile to dictate over any app."
                )
            },
            confirmButton = {
                Button(onClick = onDismissTour) { Text("Get started") }
            }
        )
    }
}
