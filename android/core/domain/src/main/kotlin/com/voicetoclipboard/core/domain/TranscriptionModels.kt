package com.voicetoclipboard.core.domain

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

object TranscriptionErrorCode {
    const val NO_API_KEY = "NO_API_KEY"
    const val NO_SPEECH = "NO_SPEECH"
    const val RATE_LIMITED = "RATE_LIMITED"
    const val AUTH_ERROR = "AUTH_ERROR"
    const val NETWORK_ERROR = "NETWORK_ERROR"
    const val MODEL_MISSING = "MODEL_MISSING"
    const val RUNTIME_UNAVAILABLE = "RUNTIME_UNAVAILABLE"
    const val CANCELLED = "CANCELLED"
    const val TRANSCRIPTION_ERROR = "TRANSCRIPTION_ERROR"
    const val NO_SESSION = "NO_SESSION"
    const val PERMISSION_DENIED = "PERMISSION_DENIED"
}

data class TranscriptionResult(
    val success: Boolean,
    val text: String = "",
    val model: String? = null,
    val code: String? = null,
    val error: String? = null,
    val typed: Boolean = false,
    val fallbackUsed: Boolean = false,
    val fallbackKeyIndex: Int? = null
)

@Serializable
data class HistoryEntry(
    val id: String,
    val text: String,
    @SerialName("ts")
    val timestampMs: Long,
    val engine: String,
    val model: String,
    val lang: String,
    val chars: Int,
    val durationMs: Long,
    val recordingFile: String? = null
)

enum class LiveUpdateKind {
    PREVIEW,
    TYPED,
    HELD,
    DEGRADED
}

data class LiveUpdateEvent(
    val sessionId: Long,
    val kind: LiveUpdateKind,
    val text: String,
    val draft: String = "",
    val chars: Int = text.length,
    val heldChars: Int = 0,
    val focused: Boolean = false,
    val code: String? = null
)

data class LiveSessionSummary(
    val success: Boolean,
    val text: String = "",
    val model: String? = null,
    val code: String? = null,
    val error: String? = null,
    val cancelled: Boolean = false,
    val typed: Boolean = false,
    val typedChars: Int = 0,
    val heldChars: Int = 0,
    val phrases: Int = 0,
    val rollCalls: Int = 0,
    val firstPreviewMs: Long? = null,
    val capped: Boolean = false,
    val degraded: String? = null
)

enum class RecordingPhase {
    IDLE,
    RECORDING,
    TRANSCRIBING,
    DONE,
    ERROR
}

sealed interface DownloadState {
    data object Idle : DownloadState
    data class Downloading(val modelKey: String, val bytesRead: Long, val totalBytes: Long) : DownloadState {
        val progress: Float get() = if (totalBytes > 0L) (bytesRead.toFloat() / totalBytes).coerceIn(0f, 1f) else 0f
    }
    data class Verifying(val modelKey: String) : DownloadState
    data class Extracting(val modelKey: String) : DownloadState
    data class Completed(val modelKey: String) : DownloadState
    data class Failed(val modelKey: String, val reason: String) : DownloadState
}

enum class DeliveryOutcome {
    CLIPBOARD_COPIED,
    ACCESSIBILITY_PASTED,
    BUBBLE_SHOWN,
    NOTIFICATION_SHOWN,
    NONE
}

data class DeliveryResult(
    val primary: DeliveryOutcome,
    val copiedToClipboard: Boolean,
    val pastedIntoField: Boolean
)
