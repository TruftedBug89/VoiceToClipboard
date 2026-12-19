package com.voicetoclipboard.core.network

import com.voicetoclipboard.core.domain.TranscriptionErrorCode
import com.voicetoclipboard.core.domain.UiLanguage
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

class NetworkTests {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun geminiTranscribe1UsesInteractionsV1BetaWithStoreFalse() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"status":"completed","output_text":"Hello world"}""")
        )
        var cds = CooldownState(emptyMap(), emptyMap())
        val transcriber = GeminiTranscriber(
            baseUrl = server.url("/").toString(),
            apiKeysProvider = { listOf("test-key-123") },
            cooldownProvider = { cds },
            cooldownSaver = { cds = it },
            preferredModelProvider = { "gemini-transcribe-1" }
        )

        val result = transcriber.transcribe(ByteArray(16) { 1 }, "audio/wav", UiLanguage.EN)
        assertTrue(result.success)
        assertEquals("Hello world", result.text)
        assertEquals("gemini-transcribe-1", result.model)

        val req = server.takeRequest()
        assertEquals("/v1beta/interactions", req.path)
        assertEquals("test-key-123", req.getHeader("x-goog-api-key"))
        val body = req.body.readUtf8()
        assertTrue(body.contains("\"store\":false"))
        assertTrue(body.contains("\"type\":\"verbatim\""))
    }

    @Test
    fun geminiFallsBackOnRateLimitAndRecordsCooldown() = runTest {
        server.enqueue(MockResponse().setResponseCode(429).setBody("""{"error":{"message":"quota exceeded"}}"""))
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"candidates":[{"content":{"parts":[{"text":"Fallback transcript"}]}}]}"""
            )
        )
        var cds = CooldownState(emptyMap(), emptyMap())
        var fallbackModel: String? = null
        val transcriber = GeminiTranscriber(
            baseUrl = server.url("/").toString(),
            apiKeysProvider = { listOf("test-key-123") },
            cooldownProvider = { cds },
            cooldownSaver = { cds = it },
            preferredModelProvider = { "gemini-transcribe-1" },
            onFallback = { m, _ -> fallbackModel = m }
        )

        val result = transcriber.transcribe(ByteArray(16) { 2 }, "audio/wav", UiLanguage.ES)
        assertTrue(result.success)
        assertEquals("Fallback transcript", result.text)
        assertEquals("gemini-3.5-flash-lite", result.model)
        assertEquals("gemini-3.5-flash-lite", fallbackModel)
        assertTrue(cds.modelCooldowns.containsKey("gemini-transcribe-1"))
    }

    @Test
    fun geminiReturnsNoApiKeyWhenEmpty() = runTest {
        val transcriber = GeminiTranscriber(
            baseUrl = server.url("/").toString(),
            apiKeysProvider = { emptyList() },
            cooldownProvider = { CooldownState(emptyMap(), emptyMap()) },
            cooldownSaver = {},
            preferredModelProvider = { "gemini-transcribe-1" }
        )
        val result = transcriber.transcribe(ByteArray(16) { 1 })
        assertFalse(result.success)
        assertEquals(TranscriptionErrorCode.NO_API_KEY, result.code)
    }

    @Test(expected = SecurityException::class)
    fun downloadManagerRejectsHttpUrls() {
        ModelDownloadManager.requireHttpsUrl("http://example.com/model.tar.bz2")
    }

    @Test
    fun downloadManagerBlocksZipSlipPaths() {
        val root = File(System.getProperty("java.io.tmpdir"), "vtc-test-root")
        assertNull(ModelDownloadManager.safeChild(root, "../evil.bin"))
        assertNull(ModelDownloadManager.safeChild(root, "/etc/passwd"))
        assertNull(ModelDownloadManager.safeChild(root, "sub\\evil.bin"))
        assertNotNull(ModelDownloadManager.safeChild(root, "tokens.txt"))
    }
}
