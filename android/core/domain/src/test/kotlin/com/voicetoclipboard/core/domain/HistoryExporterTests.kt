package com.voicetoclipboard.core.domain

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HistoryExporterTests {
    @Test
    fun csvNeutralizesFormulaInjection() {
        val entries = listOf(
            HistoryEntry(
                id = "h1",
                text = "=cmd|' /C calc'!A0",
                timestampMs = 1_700_000_000_000L,
                engine = "local",
                model = "mini-multilingual",
                lang = "en",
                chars = 18,
                durationMs = 500L
            ),
            HistoryEntry(
                id = "h2",
                text = "+1234",
                timestampMs = 1_700_000_001_000L,
                engine = "gemini",
                model = "gemini-transcribe-1",
                lang = "es",
                chars = 5,
                durationMs = 300L
            )
        )
        val csv = HistoryExporter.serialize(entries, ExportFormat.CSV)
        assertTrue(csv.contains("\"'=cmd|' /C calc'!A0\""))
        assertTrue(csv.contains("\"'+1234\""))
        assertFalse(csv.contains("\"=cmd"))
    }

    @Test
    fun jsonAndTxtIncludeContent() {
        val entries = listOf(
            HistoryEntry("h1", "Hello world", 1_700_000_000_000L, "local", "mini-multilingual", "en", 11, 250L)
        )
        val json = HistoryExporter.serialize(entries, ExportFormat.JSON)
        val txt = HistoryExporter.serialize(entries, ExportFormat.TXT)
        assertTrue(json.contains("\"Hello world\""))
        assertTrue(txt.contains("Hello world"))
        assertTrue(txt.contains("(local/mini-multilingual)"))
    }
}
