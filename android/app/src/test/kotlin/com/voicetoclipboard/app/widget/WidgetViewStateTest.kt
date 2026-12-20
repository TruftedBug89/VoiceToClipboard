package com.voicetoclipboard.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetViewStateTest {
    @Test
    fun idleAndErrorStatesProduceReadableCaptions() {
        val (idle, next) = WidgetViewState.captionFor(WidgetMode.IDLE, "ignored", "", "")
        assertEquals("TAP TO DICTATE", idle.label)
        assertEquals("", next)
        assertFalse(idle.busy)

        val (error, _) = WidgetViewState.captionFor(WidgetMode.ERROR, "", "", "", "Mic blocked")
        assertEquals("ERROR", error.label)
        assertEquals("Mic blocked", error.committed)
        assertTrue(error.error)
    }

    @Test
    fun recordingTracksFreshCommittedWordsAndDraft() {
        val first = WidgetViewState.captionFor(WidgetMode.RECORDING, "hello world", "draft", "")
        assertTrue(first.first.fresh.isNotEmpty() || first.first.committed.isNotEmpty())
        assertEquals("draft", first.first.draft)
        val second = WidgetViewState.captionFor(WidgetMode.RECORDING, "hello world again", "tail", first.second)
        assertEquals("again", second.first.fresh)
        assertEquals("tail", second.first.draft)
        assertTrue(second.first.caret)
    }

    @Test
    fun transcribingAndDoneReflectState() {
        val busy = WidgetViewState.captionFor(WidgetMode.TRANSCRIBING, "final words", "", "")
        assertTrue(busy.first.busy)
        assertTrue(busy.first.caret)

        val done = WidgetViewState.captionFor(WidgetMode.DONE, "Copied text", "", "")
        assertTrue(done.first.done)
        assertEquals("COPIED", done.first.label)
        assertEquals("Copied text", done.first.committed)
    }
}
