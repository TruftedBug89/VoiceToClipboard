package com.voicetoclipboard.core.clipboard

import android.content.Intent
import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.AutotypeMethod
import com.voicetoclipboard.core.domain.DeliveryOutcome
import com.voicetoclipboard.core.domain.DeliveryResult
import com.voicetoclipboard.core.domain.OutputMode

class OutputDeliveryRouter(
    private val clipboard: ClipboardHelper,
    private val notifications: PasteNotificationHelper,
    private val openAppIntentProvider: () -> Intent,
    private val onBubbleRequested: ((String) -> Unit)? = null
) {
    fun canDirectType(): Boolean = DictationAccessibilityService.instance?.hasEditableFocus() == true

    fun tryDirectType(text: String, settings: AppSettings): Boolean {
        val service = DictationAccessibilityService.instance ?: return false
        return service.insertText(text, settings.autotypeMethod, pressEnter = false)
    }

    fun deliver(text: String, settings: AppSettings): DeliveryResult {
        if (text.isBlank()) {
            return DeliveryResult(DeliveryOutcome.NONE, copiedToClipboard = false, pastedIntoField = false)
        }
        val needsClipboard = settings.alwaysCopyToClipboard ||
            settings.outputMode == OutputMode.CLIPBOARD ||
            (settings.outputMode == OutputMode.AUTOTYPE && settings.autotypeMethod == AutotypeMethod.PASTE)
        val copied = if (needsClipboard) clipboard.copyText(text) else false

        val outcome = when (settings.outputMode) {
            OutputMode.CLIPBOARD -> {
                val ok = if (copied) true else clipboard.copyText(text)
                if (ok) DeliveryOutcome.CLIPBOARD_COPIED else DeliveryOutcome.NONE
            }
            OutputMode.AUTOTYPE -> {
                val service = DictationAccessibilityService.instance
                val pasted = service?.insertText(text, settings.autotypeMethod, settings.pressEnter) == true
                if (pasted) {
                    DeliveryOutcome.ACCESSIBILITY_PASTED
                } else {
                    val didCopy = copied || clipboard.copyText(text)
                    notifications.showResultToast(
                        if (didCopy) "Copied to clipboard" else "Transcription ready",
                        text,
                        openAppIntentProvider()
                    )
                    if (didCopy) DeliveryOutcome.CLIPBOARD_COPIED else DeliveryOutcome.NOTIFICATION_SHOWN
                }
            }
            OutputMode.BUBBLE -> {
                val cb = onBubbleRequested
                if (cb != null) {
                    cb(text)
                    DeliveryOutcome.BUBBLE_SHOWN
                } else {
                    val didCopy = copied || clipboard.copyText(text)
                    notifications.showResultToast(
                        if (didCopy) "Copied to clipboard" else "Transcription ready",
                        text,
                        openAppIntentProvider()
                    )
                    if (didCopy) DeliveryOutcome.CLIPBOARD_COPIED else DeliveryOutcome.NOTIFICATION_SHOWN
                }
            }
            OutputMode.TOAST -> {
                notifications.showResultToast("Transcribed", text, openAppIntentProvider())
                DeliveryOutcome.NOTIFICATION_SHOWN
            }
        }

        return DeliveryResult(
            primary = outcome,
            copiedToClipboard = copied || outcome == DeliveryOutcome.CLIPBOARD_COPIED,
            pastedIntoField = outcome == DeliveryOutcome.ACCESSIBILITY_PASTED
        )
    }
}
