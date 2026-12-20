package com.voicetoclipboard.core.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DomainTests {
    @Test
    fun modelRegistryHasValidSha256Pins() {
        val hex64 = Regex("^[a-f0-9]{64}$")
        assertEquals(11, ModelRegistry.models.size)
        for (model in ModelRegistry.models) {
            assertTrue("Archive sha256 invalid for ${model.key}", hex64.matches(model.sha256))
            assertTrue("URL must be HTTPS for ${model.key}", model.downloadUrl.startsWith("https://"))
            for ((file, hash) in model.fileHashes) {
                assertTrue("File hash invalid for ${model.key}/$file: $hash", hex64.matches(hash))
            }
        }
    }

    @Test
    fun configValidatorClampsAndMigrates() {
        val raw = AppSettings(
            localTier = "nonexistent-tier",
            localLanguage = "invalid",
            geminiModel = "legacy-model",
            autoStopSeconds = 99f,
            silenceThreshold = 500,
            historyLimit = 1,
            idleOpacity = 5f,
            pasteKey = "super-long-invalid-key"
        )
        val clean = SttConfigValidator.normalize(raw, systemRamGb = 8)
        assertEquals(AppSettings.CONFIG_VERSION, clean.configVersion)
        assertEquals("mini", clean.localTier)
        assertEquals("auto", clean.localLanguage)
        assertEquals(AppSettings.GEMINI_MODELS.first(), clean.geminiModel)
        assertEquals(5.0f, clean.autoStopSeconds, 0.001f)
        assertEquals(100, clean.silenceThreshold)
        assertEquals(10, clean.historyLimit)
        assertEquals(0.9f, clean.idleOpacity, 0.001f)
        assertEquals(" ", clean.pasteKey)
    }

    @Test
    fun recommendedTierRespectsLanguageAndRam() {
        assertEquals("zh-light", ModelRegistry.recommendedTierForRam(8, "zh"))
        assertEquals("mini", ModelRegistry.recommendedTierForRam(2, "es"))
        assertEquals("moonshine", ModelRegistry.recommendedTierForRam(4, "en"))
        assertEquals("mini", ModelRegistry.recommendedTierForRam(8, "en"))
    }

    @Test
    fun errorSanitizerRedactsSecretsAndCauseChains() {
        val fakeKey = "AIza" + "SyDummyTestKey" + "1234567890abcdef"
        val cause = IllegalStateException("GET https://example.com?key=$fakeKey&x=1")
        val top = RuntimeException("Authorization: Basic dXNlcjpwYXNzMTIzNDU2 {\"api_key\":\"secretvalue\"}", cause)
        val clean = ErrorSanitizer.sanitize(top)
        assertFalse(clean.contains("AIzaSy"))
        assertFalse(clean.contains("dXNlcjpwYXNz"))
        assertFalse(clean.contains("secretvalue"))
        assertTrue(clean.contains("[REDACTED]"))
    }

    @Test
    fun cooldownTrackerComputesRemainingAndSummary() {
        val now = 1_000_000L
        val keys = mapOf("k1" to now + 10_000L, "k2" to now - 100L)
        val models = mapOf("m1" to now + 5_000L, "m2" to now + 20_000L)
        val s = CooldownTracker.summary(keys, models, now)
        assertEquals(1, s.keysActive)
        assertEquals(2, s.modelsActive)
        assertEquals(5_000L, s.nextRetryInMs)
        assertEquals(20_000L, s.retryInMs)
        assertEquals(16, CooldownTracker.keyCooldownId("demo-key").length)
    }

    @Test
    fun phraseAgreementStabilizesWithHoldTail() {
        val agreement = PhraseAgreement(agreeN = 3, holdTail = 2)
        val u1 = agreement.update("one two three four five")
        assertEquals("", u1.stableAppend)
        val u2 = agreement.update("one two three four five six")
        assertEquals("", u2.stableAppend)
        val u3 = agreement.update("one two three four five six")
        assertEquals("one two three", u3.stableAppend)
        assertEquals("four five six", u3.draft)
        val tail = agreement.finalizePhrase("one two three four five six.")
        assertEquals("four five six.", tail)
    }

    @Test
    fun phraseAgreementHandlesPeriodDeferralAndContinuation() {
        val held = TextStabilizer.formatJoinPiece("", "Hello world.", isSentenceEnd = false, holdTrailingPeriod = true)
        assertEquals("Hello world", held.piece)
        assertTrue(held.strippedDot)
        val cont = TextStabilizer.formatJoinPiece("Hello world", "Today is fine", isSentenceEnd = true, continuation = true)
        assertEquals(" today is fine", cont.piece)
        val keepI = TextStabilizer.formatJoinPiece("Hello world", "I agree", isSentenceEnd = true, continuation = true)
        assertEquals(" I agree", keepI.piece)
    }

    @Test
    fun silenceWatchdogArmsAndStops() {
        val wd = SilenceWatchdog(enabled = true, threshold = 12, autoStopSeconds = 1.5f)
        wd.onFrame(30.0, 200, 200)
        wd.onFrame(30.0, 400, 400)
        wd.onFrame(30.0, 600, 600)
        val early = wd.onFrame(2.0, 1000, 1000)
        assertFalse(early.shouldAutoStop)
        val armedMin = wd.onFrame(2.0, 2000, 2000)
        assertFalse(armedMin.shouldAutoStop)
        val later = wd.onFrame(2.0, 3600, 3600)
        assertTrue(later.shouldAutoStop)
    }

    @Test
    fun liveSegmenterEmitsPauseAndFlush() {
        val seg = LiveSegmenter(sampleRate = 16_000, threshold = 12, pauseMs = 1500, minSpeechMs = 160)
        val block = FloatArray(1600) { 0.1f }
        val quiet = FloatArray(1600) { 0.0f }
        repeat(4) { seg.push(block, 40.0) }
        var closed = emptyList<SegmentRange>()
        repeat(18) {
            val res = seg.push(quiet, 2.0)
            if (res.isNotEmpty()) closed = res
        }
        assertTrue(closed.isNotEmpty())
        assertEquals("pause", closed.first().reason)
        assertNotNull(seg.audio())
    }

    @Test
    fun phraseChunksDedupesWhisperOverlap() {
        val out = PhraseChunks.dedupeWhisperOverlap(
            "the quick brown fox jumps over",
            "brown fox jumps over the lazy dog"
        )
        assertEquals("the lazy dog", out)
    }

    @Test
    fun modelPickerSortsStrictlyByDownloadSizeAndUsesDesktopCoverage() {
        val sorted = ModelRegistry.sortForPicker(selectedKey = "big-multilingual", installedKeys = setOf("mini-multilingual"))
        assertEquals(11, sorted.size)
        for (i in 0 until sorted.lastIndex) {
            assertTrue(
                "Expected size order at $i: ${sorted[i].key} (${sorted[i].downloadBytes}) <= ${sorted[i + 1].key}",
                sorted[i].downloadBytes <= sorted[i + 1].downloadBytes
            )
        }
        assertEquals("moonshine-en", sorted.first().key)
        val mini = ModelRegistry.getModel("mini-multilingual")!!
        assertTrue(ModelRegistry.pickerCoverage(mini).contains("es"))
        assertFalse(ModelRegistry.pickerCoverage(mini).contains("zh"))
        assertEquals("about 550 MB RAM", ModelRegistry.shortRam("about 550 MB RAM").replace("about", "about"))
        assertEquals(1, ModelRegistry.downloadMiB(ModelRegistry.getModel("mini-multilingual")!!) / 100)
    }

    @Test
    fun liveCaptionFormatterMatchesDesktopWordTailAndSplit() {
        val short = LiveCaptionFormatter.format("Hello world", "there")
        assertEquals("Hello world", short.committed)
        assertEquals("there", short.draft)

        val longCommitted = (1..30).joinToString(" ") { "word$it" }
        val parts = LiveCaptionFormatter.format(longCommitted, "tail draft", maxChars = 40)
        assertTrue(parts.committed.startsWith("\u2026"))
        assertEquals("tail draft", parts.draft)
        assertTrue(parts.committed.length + 1 + parts.draft.length <= 40)

        val split = LiveCaptionFormatter.splitFreshTail("Hello", "Hello world")
        assertEquals("Hello", split.stable)
        assertEquals("world", split.fresh)
        val reset = LiveCaptionFormatter.splitFreshTail("Hello", "Other text")
        assertEquals("Other text", reset.stable)
        assertEquals("", reset.fresh)
    }

    @Test
    fun widgetSettingsClampAndDefault() {
        val defaults = SttConfigValidator.normalize(AppSettings(), systemRamGb = 8)
        assertTrue(defaults.overlayEnabled)
        assertEquals(-1f, defaults.widgetX, 0.0001f)
        assertEquals(0.32f, defaults.widgetY, 0.0001f)
        val clamped = SttConfigValidator.normalize(
            AppSettings(widgetX = 2.5f, widgetY = -3f),
            systemRamGb = 8
        )
        assertEquals(1f, clamped.widgetX, 0.0001f)
        assertEquals(0f, clamped.widgetY, 0.0001f)
    }
}
