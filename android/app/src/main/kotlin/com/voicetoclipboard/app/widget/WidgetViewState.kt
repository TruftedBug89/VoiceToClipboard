package com.voicetoclipboard.app.widget

import com.voicetoclipboard.core.domain.LiveCaptionFormatter

enum class WidgetMode { IDLE, RECORDING, TRANSCRIBING, DONE, ERROR }

data class WidgetCaption(
    val committed: String = "",
    val fresh: String = "",
    val draft: String = "",
    val caret: Boolean = false,
    val busy: Boolean = false,
    val done: Boolean = false,
    val error: Boolean = false,
    val label: String = "TAP TO DICTATE"
)

/**
 * Pure view-model for the persistent floating widget. Keeps caption formatting and state
 * transitions deterministic and JVM-testable without Android framework calls.
 */
object WidgetViewState {
    fun captionFor(
        mode: WidgetMode,
        text: String,
        draft: String,
        lastCommitted: String,
        errorText: String? = null
    ): Pair<WidgetCaption, String> {
        val emptyCaption = WidgetCaption(
            label = when (mode) {
                WidgetMode.IDLE -> "TAP TO DICTATE"
                WidgetMode.RECORDING -> "LISTENING"
                WidgetMode.TRANSCRIBING -> "TRANSCRIBING"
                WidgetMode.DONE -> "DONE"
                WidgetMode.ERROR -> "ERROR"
            }
        )
        if (mode == WidgetMode.ERROR) {
            val message = errorText?.takeIf { it.isNotBlank() } ?: "Transcription failed"
            return WidgetCaption(label = "ERROR", committed = message, error = true) to ""
        }
        if (mode == WidgetMode.IDLE) {
            return WidgetCaption(label = "TAP TO DICTATE") to ""
        }
        if (mode == WidgetMode.DONE) {
            val done = text.trim()
            if (done.isEmpty()) return WidgetCaption(label = "DONE", done = true) to ""
            val parts = LiveCaptionFormatter.format(done, "", 78)
            return WidgetCaption(
                committed = parts.committed,
                draft = "",
                done = true,
                label = "COPIED"
            ) to ""
        }
        if (mode == WidgetMode.TRANSCRIBING) {
            val parts = LiveCaptionFormatter.format(text, draft, 78)
            return WidgetCaption(
                committed = parts.committed,
                draft = parts.draft,
                busy = true,
                caret = true,
                label = "TRANSCRIBING"
            ) to parts.committed
        }
        val combined = (text + " " + draft).trim()
        if (combined.isEmpty()) {
            return WidgetCaption(busy = true, label = "LISTENING") to ""
        }
        val parts = LiveCaptionFormatter.format(text, draft, 78)
        val split = LiveCaptionFormatter.splitFreshTail(lastCommitted, parts.committed)
        return WidgetCaption(
            committed = split.stable,
            fresh = split.fresh,
            draft = parts.draft,
            caret = true,
            busy = false,
            label = "LISTENING"
        ) to parts.committed
    }
}
