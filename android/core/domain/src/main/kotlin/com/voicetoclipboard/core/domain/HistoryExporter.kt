package com.voicetoclipboard.core.domain

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

enum class ExportFormat(val extension: String, val mimeType: String) {
    JSON("json", "application/json"),
    CSV("csv", "text/csv"),
    TXT("txt", "text/plain")
}

object HistoryExporter {
    private val json = Json { prettyPrint = true }
    private val formulaPrefixRegex = Regex("""^[=+\-@\t\r]""")

    fun csvCell(value: String?): String {
        var escaped = (value ?: "").replace("\"", "\"\"")
        if (formulaPrefixRegex.containsMatchIn(escaped)) {
            escaped = "'$escaped"
        }
        return "\"$escaped\""
    }

    fun serialize(entries: List<HistoryEntry>, format: ExportFormat): String = when (format) {
        ExportFormat.JSON -> json.encodeToString(entries)
        ExportFormat.CSV -> buildCsv(entries)
        ExportFormat.TXT -> buildTxt(entries)
    }

    private fun buildCsv(entries: List<HistoryEntry>): String {
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val rows = entries.joinToString("\n") { entry ->
            val stamp = if (entry.timestampMs > 0L) iso.format(Date(entry.timestampMs)) else ""
            listOf(
                csvCell(entry.id),
                csvCell(stamp),
                csvCell(entry.engine),
                csvCell(entry.model),
                csvCell(entry.lang),
                entry.chars.coerceAtLeast(0).toString(),
                entry.durationMs.coerceAtLeast(0L).toString(),
                csvCell(entry.text)
            ).joinToString(",")
        }
        return "id,timestamp,engine,model,lang,chars,durationMs,text\n$rows\n"
    }

    private fun buildTxt(entries: List<HistoryEntry>): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
        return entries.joinToString("\n---\n\n") { entry ->
            val stamp = if (entry.timestampMs > 0L) fmt.format(Date(entry.timestampMs)) else ""
            "[$stamp] (${entry.engine}/${entry.model})\n${entry.text}\n"
        }
    }
}
