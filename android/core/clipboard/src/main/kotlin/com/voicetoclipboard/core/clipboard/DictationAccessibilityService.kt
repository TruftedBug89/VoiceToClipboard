package com.voicetoclipboard.core.clipboard

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.voicetoclipboard.core.domain.AutotypeMethod

/**
 * Strictly opt-in Accessibility Service enabling direct auto-type/paste into
 * the currently focused editable field when the user enables it in Android
 * Settings. Never inspects, logs, or types into password fields.
 */
class DictationAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Passive: we only query focus on explicit user dictation delivery.
    }

    override fun onInterrupt() {
        // No continuous state held.
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun hasEditableFocus(): Boolean {
        val node = findEditableFocus() ?: return false
        return try {
            !node.isPassword && node.isEditable
        } finally {
            @Suppress("DEPRECATION")
            node.recycle()
        }
    }

    fun insertText(text: String, method: AutotypeMethod, pressEnter: Boolean): Boolean {
        if (text.isEmpty()) return false
        val node = findEditableFocus() ?: return false
        return try {
            if (node.isPassword || !node.isEditable) return false
            val inserted = when (method) {
                AutotypeMethod.PASTE -> node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
                AutotypeMethod.UNICODE -> appendViaSetText(node, text)
                    || node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
            }
            if (inserted && pressEnter && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
            }
            inserted
        } finally {
            @Suppress("DEPRECATION")
            node.recycle()
        }
    }

    private fun appendViaSetText(node: AccessibilityNodeInfo, addition: String): Boolean {
        val existing = node.text?.toString().orEmpty()
        val combined = existing + addition
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, combined)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    private fun findEditableFocus(): AccessibilityNodeInfo? {
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return null
        if (focused.isEditable) return focused
        @Suppress("DEPRECATION")
        focused.recycle()
        return null
    }

    companion object {
        @Volatile
        var instance: DictationAccessibilityService? = null
            private set

        val isConnected: Boolean get() = instance != null
    }
}
