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
import androidx.compose.material.icons.filled.CheckCircle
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
    onSelect: (LocalModelSpec) -> Unit,
    onDownload: (LocalModelSpec) -> Unit,
    onCancelDownload: () -> Unit,
    onDelete: (LocalModelSpec) -> Unit,
    onDismiss: () -> Unit
) {
    val palette = LocalVtcPalette.current
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("all") }

    val models = remember(selectedKey, installedKeys, query, filter) {
        val sorted = ModelRegistry.sortForPicker(selectedKey, installedKeys)
        sorted.filter { spec ->
            val matchesFilter = when (filter) {
                "installed" -> spec.key in installedKeys
                "en", "es", "zh" -> filter in spec.languages
                else -> true
            }
            val q = query.trim().lowercase()
            val matchesQuery = q.isEmpty() ||
                spec.name.lowercase().contains(q) ||
                spec.description.lowercase().contains(q) ||
                spec.languages.any { it.contains(q) }
            matchesFilter && matchesQuery
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = palette.surface) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Text("Offline Speech Models", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                placeholder = { Text("Search models or languages") },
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
            Spacer(Modifier.height(10.dp))

            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(models, key = { it.key }) { spec ->
                    val isInstalled = spec.key in installedKeys
                    val isSelected = spec.key == selectedKey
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
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(spec.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        "${spec.downloadSizeMib} | ${spec.ramEstimate}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textDim
                                    )
                                }
                                if (isSelected) {
                                    Icon(Icons.Filled.CheckCircle, contentDescription = "Selected", tint = palette.primaryHover)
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
