package com.voicetoclipboard.app.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.voicetoclipboard.app.theme.LocalVtcPalette
import com.voicetoclipboard.core.domain.DownloadState
import com.voicetoclipboard.core.domain.LocalModelSpec
import com.voicetoclipboard.core.domain.ModelRegistry

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelPickerSheet(
    selectedKey: String,
    installedKeys: Set<String>,
    downloadState: DownloadState,
    recommendedKey: String,
    onSelect: (LocalModelSpec) -> Unit,
    onDownload: (LocalModelSpec) -> Unit,
    onCancelDownload: () -> Unit,
    onDelete: (LocalModelSpec) -> Unit,
    onDismiss: () -> Unit
) {
    val palette = LocalVtcPalette.current
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("all") }

    val models = remember(selectedKey, installedKeys, query, filter, recommendedKey) {
        // Desktop c852af0: always strictly smallest download to largest, never reordered by selection.
        val sorted = ModelRegistry.sortForPicker(selectedKey, installedKeys)
        sorted.filter { spec ->
            val coverage = ModelRegistry.pickerCoverage(spec)
            val matchesFilter = when (filter) {
                "installed" -> spec.key in installedKeys
                "en", "es", "zh" -> filter in coverage
                else -> true
            }
            val q = query.trim().lowercase()
            val haystack = buildList {
                add(spec.name)
                add(ModelRegistry.fitSummary(spec.tier))
                add(spec.description)
                add(ModelRegistry.shortRam(spec.ramEstimate))
                addAll(coverage)
            }.joinToString(" ").lowercase()
            matchesFilter && (q.isEmpty() || haystack.contains(q))
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = palette.surface) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Text("Choose an offline model", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                placeholder = { Text("Search by model or feature") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("all" to "All", "en" to "EN", "es" to "ES", "zh" to "ZH", "installed" to "Installed")
                    .forEach { (id, label) ->
                        FilterChip(selected = filter == id, onClick = { filter = id }, label = { Text(label) })
                    }
            }
            Spacer(Modifier.height(6.dp))
            Text(
                text = if (models.isEmpty()) {
                    "No matches. Try another filter."
                } else {
                    "Models shown \u00b7 ${models.size} \u00b7 Sorted by size: smallest to largest"
                },
                style = MaterialTheme.typography.labelSmall,
                color = palette.textDim
            )
            Spacer(Modifier.height(8.dp))

            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 430.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(models, key = { it.key }) { spec ->
                    val isInstalled = spec.key in installedKeys
                    val isSelected = spec.key == selectedKey
                    val isRecommended = spec.key == recommendedKey
                    val isBusy = (downloadState as? DownloadState.Downloading)?.modelKey == spec.key ||
                        (downloadState as? DownloadState.Verifying)?.modelKey == spec.key ||
                        (downloadState as? DownloadState.Extracting)?.modelKey == spec.key

                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = palette.background,
                        modifier = Modifier
                            .fillMaxWidth()
                            .border(
                                width = if (isSelected) 2.dp else 1.dp,
                                color = if (isSelected) palette.primary else palette.border,
                                shape = RoundedCornerShape(12.dp)
                            )
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Row(verticalAlignment = Alignment.Top, modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        spec.name,
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        if (isSelected) {
                                            Text(
                                                "\u2713",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = palette.primaryHover,
                                                fontWeight = FontWeight.Bold
                                            )
                                        }
                                        if (isInstalled) Chip("Installed", palette.success)
                                        if (isRecommended) Chip("Recommended", palette.primaryHover)
                                        if (spec.fast) Chip("Live", palette.primary)
                                    }
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        ModelRegistry.fitSummary(spec.tier),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textDim
                                    )
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(
                                        "${ModelRegistry.downloadMiB(spec)} MiB",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textMain,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Text(
                                        ModelRegistry.shortRam(spec.ramEstimate),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textDim
                                    )
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(spec.description, style = MaterialTheme.typography.bodySmall, color = palette.textDim)
                            Spacer(Modifier.height(6.dp))

                            if (isBusy) {
                                val progress = (downloadState as? DownloadState.Downloading)?.progress
                                if (progress != null) {
                                    LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                                } else {
                                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                                }
                                Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text(
                                        when (downloadState) {
                                            is DownloadState.Downloading -> "Downloading ${(downloadState.progress * 100).toInt()}%"
                                            is DownloadState.Verifying -> "Verifying SHA-256"
                                            is DownloadState.Extracting -> "Extracting archive"
                                            else -> ""
                                        },
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                    TextButton(onClick = onCancelDownload) { Text("Cancel") }
                                }
                            } else {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    OutlinedButton(onClick = { onSelect(spec) }) {
                                        Text(if (isSelected) "Selected" else "Use")
                                    }
                                    if (!isInstalled) {
                                        TextButton(onClick = { onDownload(spec) }) {
                                            Icon(Icons.Filled.Download, contentDescription = null)
                                            Spacer(Modifier.padding(start = 4.dp))
                                            Text("Download")
                                        }
                                    } else {
                                        IconButton(onClick = { onDelete(spec) }) {
                                            Icon(Icons.Filled.Delete, contentDescription = "Delete model", tint = palette.textDim)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Chip(label: String, color: androidx.compose.ui.graphics.Color) {
    Surface(
        shape = RoundedCornerShape(5.dp),
        color = color.copy(alpha = 0.16f)
    ) {
        Text(
            text = label,
            color = color,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
        )
    }
}
