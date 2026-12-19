package com.voicetoclipboard.core.clipboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context

class ClipboardHelper(private val context: Context) {
    private val manager: ClipboardManager?
        get() = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager

    fun copyText(text: String, label: String = "VoiceToClipboard"): Boolean {
        if (text.isEmpty()) return false
        val mgr = manager ?: return false
        return runCatching {
            mgr.setPrimaryClip(ClipData.newPlainText(label, text))
            true
        }.getOrDefault(false)
    }

    fun readText(): String? {
        val mgr = manager ?: return null
        val clip = mgr.primaryClip ?: return null
        if (clip.itemCount <= 0) return null
        return clip.getItemAt(0).coerceToText(context)?.toString()
    }
}
