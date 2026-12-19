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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.voicetoclipboard.app.theme.LocalVtcPalette
import com.voicetoclipboard.core.domain.ExportFormat
import com.voicetoclipboard.core.domain.HistoryEntry
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HistoryScreen(
    query: String,
    items: List<HistoryEntry>,
    historyEnabled: Boolean,
    onQueryChange: (String) -> Unit,
    onCopy: (String) -> Unit,
    onDelete: (String) -> Unit,
    onClearAll: () -> Unit,
    onExport: (ExportFormat) -> Unit
) {
    val palette = LocalVtcPalette.current
    val dateFmt = remember { SimpleDateFormat("MMM d, HH:mm", Locale.US) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background)
            .padding(16.dp)
    ) {
        OutlinedTextField(
            value = query,
            onValueChange = onQueryChange,
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            placeholder = { Text("Search history") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            ExportFormat.entries.forEach { fmt ->
                OutlinedButton(onClick = { onExport(fmt) }) { Text(fmt.extension.uppercase()) }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onClearAll, enabled = items.isNotEmpty()) { Text("Clear") }
        }
        if (!historyEnabled) {
            Spacer(Modifier.height(6.dp))
            Text(
                "History recording is disabled (privacy-first default). Enable it in Settings.",
                style = MaterialTheme.typography.labelSmall,
                color = palette.textDim
            )
        }
        Spacer(Modifier.height(10.dp))

        if (items.isEmpty()) {
            Text(
                "No saved transcriptions yet.",
                style = MaterialTheme.typography.bodyMedium,
                color = palette.textDim
            )
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(items, key = { it.id }) { entry ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = palette.surface,
                        modifier = Modifier.fillMaxWidth().border(1.dp, palette.border, RoundedCornerShape(12.dp))
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(entry.text, style = MaterialTheme.typography.bodyMedium, color = palette.textMain)
                            Spacer(Modifier.height(6.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    "${dateFmt.format(Date(entry.timestampMs))} | ${entry.engine}/${entry.model} | ${entry.chars} ch",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = palette.textDim,
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(onClick = { onCopy(entry.text) }) {
                                    Icon(Icons.Filled.ContentCopy, contentDescription = "Copy")
                                }
                                IconButton(onClick = { onDelete(entry.id) }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "Delete", tint = palette.textDim)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
