package com.voicetoclipboard.core.network

import com.voicetoclipboard.core.domain.AppSettings
import com.voicetoclipboard.core.domain.CooldownTracker
import com.voicetoclipboard.core.domain.ErrorSanitizer
import com.voicetoclipboard.core.domain.SttConfigValidator
import com.voicetoclipboard.core.domain.TranscriptionErrorCode
import com.voicetoclipboard.core.domain.TranscriptionResult
import com.voicetoclipboard.core.domain.UiLanguage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.Base64
import java.util.concurrent.TimeUnit

data class CooldownState(
    val modelCooldowns: Map<String, Long>,
    val keyCooldowns: Map<String, Long>
)

private class HttpApiException(val statusCode: Int, message: String) : Exception(message)

class GeminiTranscriber(
    private val client: OkHttpClient = defaultClient(),
    private val baseUrl: String = DEFAULT_BASE_URL,
    private val apiKeysProvider: () -> List<String>,
    private val cooldownProvider: suspend () -> CooldownState,
    private val cooldownSaver: suspend (CooldownState) -> Unit,
    private val preferredModelProvider: suspend () -> String,
    private val onFallback: (model: String, keyIndexOneBased: Int) -> Unit = { _, _ -> },
    private val onWarn: (String) -> Unit = {},
    private val nowMs: () -> Long = { System.currentTimeMillis() }
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    suspend fun transcribe(
        audioBytes: ByteArray,
        mimeType: String = "audio/wav",
        uiLanguage: UiLanguage = UiLanguage.EN
    ): TranscriptionResult = withContext(Dispatchers.IO) {
        val keys = apiKeysProvider().map { it.trim() }.filter { it.isNotEmpty() }
        if (keys.isEmpty()) {
            return@withContext TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.NO_API_KEY,
                error = "GEMINI_API_KEY is not configured."
            )
        }
        if (audioBytes.isEmpty()) {
            return@withContext TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.NO_SPEECH,
                error = "Audio buffer is empty."
            )
        }

        val now = nowMs()
        val stored = cooldownProvider()
        var modelCds = CooldownTracker.pruneExpired(stored.modelCooldowns, now)
        var keyCds = CooldownTracker.pruneExpired(stored.keyCooldowns, now)
        if (modelCds.size != stored.modelCooldowns.size || keyCds.size != stored.keyCooldowns.size) {
            cooldownSaver(CooldownState(modelCds, keyCds))
        }

        val preferred = SttConfigValidator.resolveGeminiModel(preferredModelProvider())
        val chain = (listOf(preferred) + AppSettings.GEMINI_MODELS.filter { it != preferred })
            .filterNot { CooldownTracker.isCoolingDown(modelCds, it, now) }

        val usableKeys = keys.mapIndexedNotNull { idx, key ->
            if (CooldownTracker.isCoolingDown(keyCds, CooldownTracker.keyCooldownId(key), now)) null
            else idx to key
        }

        if (usableKeys.isEmpty() || chain.isEmpty()) {
            val why = when {
                usableKeys.isEmpty() && chain.isEmpty() -> "All Gemini API keys and models are rate-limited"
                usableKeys.isEmpty() -> "All Gemini API keys are rate-limited"
                else -> "All Gemini models are rate-limited"
            }
            return@withContext TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.RATE_LIMITED,
                error = "$why - try again tomorrow."
            )
        }

        val audioB64 = Base64.getEncoder().encodeToString(audioBytes)
        val cleanMime = mimeType.substringBefore(';').trim().lowercase()
        val prompt = promptForLanguage(uiLanguage)
        var authFailures = 0
        var rateLimited = false

        keyLoop@ for ((keyIndex, apiKey) in usableKeys) {
            for (model in chain) {
                for (attempt in 0..1) {
                    try {
                        val transcript = requestTranscript(apiKey, model, audioB64, cleanMime, prompt)
                        if (transcript.isBlank()) {
                            return@withContext TranscriptionResult(
                                success = false,
                                code = TranscriptionErrorCode.NO_SPEECH,
                                error = "No speech detected."
                            )
                        }

                        val keyId = CooldownTracker.keyCooldownId(apiKey)
                        if (modelCds.containsKey(model) || keyCds.containsKey(keyId)) {
                            modelCds = modelCds - model
                            keyCds = keyCds - keyId
                            cooldownSaver(CooldownState(modelCds, keyCds))
                        }

                        val fallbackUsed = model != preferred || keyIndex > 0
                        if (fallbackUsed) {
                            onFallback(model, keyIndex + 1)
                        }
                        return@withContext TranscriptionResult(
                            success = true,
                            text = transcript,
                            model = model,
                            fallbackUsed = fallbackUsed,
                            fallbackKeyIndex = if (fallbackUsed) keyIndex + 1 else null
                        )
                    } catch (e: HttpApiException) {
                        onWarn("[gemini] API attempt failed ($model, status=${e.statusCode})")
                        if (isAuthError(e.statusCode, e.message.orEmpty())) {
                            authFailures++
                            continue@keyLoop
                        }
                        if (isRateLimitError(e.statusCode, e.message.orEmpty())) {
                            rateLimited = true
                            modelCds = modelCds + (model to (nowMs() + CooldownTracker.GEMINI_COOLDOWN_MS))
                            cooldownSaver(CooldownState(modelCds, keyCds))
                            break
                        }
                        if (e.statusCode == 400 || e.statusCode == 404) break
                        if (attempt == 0) delay(400)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        onWarn("[gemini] Request failed ($model): ${ErrorSanitizer.sanitize(e)}")
                        if (attempt == 0) delay(400)
                    }
                }
            }
        }

        return@withContext when {
            rateLimited -> TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.RATE_LIMITED,
                error = "Gemini quota reached. Try again later."
            )
            authFailures > 0 -> TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.AUTH_ERROR,
                error = "Gemini rejected the API key. Check your key in Settings."
            )
            else -> TranscriptionResult(
                success = false,
                code = TranscriptionErrorCode.NETWORK_ERROR,
                error = "Gemini request failed. Check your connection and try again."
            )
        }
    }

    private fun requestTranscript(
        apiKey: String,
        model: String,
        audioB64: String,
        mimeType: String,
        prompt: String
    ): String {
        val cleanBase = baseUrl.trimEnd('/')
        val url: String
        val bodyObj: JsonObject

        if (model == TRANSCRIBE_MODEL) {
            url = "$cleanBase/v1beta/interactions"
            bodyObj = buildJsonObject {
                put("model", model)
                put("store", false)
                putJsonArray("input") {
                    addJsonObject {
                        put("type", "audio")
                        put("data", audioB64)
                        put("mime_type", mimeType)
                    }
                }
                putJsonObject("generation_config") {
                    putJsonObject("transcription_config") {
                        putJsonObject("mode") { put("type", "verbatim") }
                    }
                }
            }
        } else {
            url = "$cleanBase/v1beta/models/$model:generateContent"
            bodyObj = buildJsonObject {
                put("contents", buildJsonArray {
                    addJsonObject {
                        putJsonArray("parts") {
                            addJsonObject {
                                putJsonObject("inlineData") {
                                    put("mimeType", mimeType)
                                    put("data", audioB64)
                                }
                            }
                            addJsonObject { put("text", prompt) }
                        }
                    }
                })
            }
        }

        val request = Request.Builder()
            .url(url)
            .header("x-goog-api-key", apiKey)
            .post(bodyObj.toString().toRequestBody(jsonMedia))
            .build()

        client.newCall(request).execute().use { response ->
            val rawBody = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw HttpApiException(response.code, ErrorSanitizer.sanitize(rawBody.take(300)))
            }
            val parsed = json.parseToJsonElement(rawBody).jsonObject
            return if (model == TRANSCRIBE_MODEL) {
                val status = parsed["status"]?.jsonPrimitive?.contentOrNull
                if (status != null && status != "completed") {
                    throw HttpApiException(502, "Transcription did not complete.")
                }
                parsed["output_text"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            } else {
                extractGenerateContentText(parsed)
            }
        }
    }

    private fun extractGenerateContentText(root: JsonObject): String {
        val candidates = root["candidates"]?.jsonArray ?: return ""
        val first = candidates.firstOrNull()?.jsonObject ?: return ""
        val parts = first["content"]?.jsonObject?.get("parts")?.jsonArray ?: return ""
        return parts.mapNotNull { it.jsonObject["text"]?.jsonPrimitive?.contentOrNull }
            .joinToString("")
            .trim()
    }

    companion object {
        const val DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com"
        const val TRANSCRIBE_MODEL = "gemini-transcribe-1"

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .callTimeout(60, TimeUnit.SECONDS)
            .build()

        fun isRateLimitError(statusCode: Int, message: String): Boolean =
            statusCode == 429 || Regex("""RESOURCE_EXHAUSTED|rate.?limit|too many requests|quota""", RegexOption.IGNORE_CASE)
                .containsMatchIn(message)

        fun isAuthError(statusCode: Int, message: String): Boolean {
            if (statusCode == 401 || statusCode == 403) return true
            return statusCode == 400 && Regex("""api key|unauthorized|forbidden|permission|invalid.?key|authentication""", RegexOption.IGNORE_CASE)
                .containsMatchIn(message)
        }

        fun promptForLanguage(lang: UiLanguage): String = when (lang) {
            UiLanguage.ES -> "Transcripción estricta de voz a texto. Devuelve SOLO las palabras exactas del audio, palabra por palabra, manteniendo los préstamos de otros idiomas (por ejemplo, palabras en español dentro de una frase en inglés) tal cual. Nunca añadas, corrijas, expliques ni respondas. Si no hay voz, no devuelvas nada."
            UiLanguage.ZH -> "严格的语音转文字。只输出音频中说出的话，逐字逐句，保持中英文混说（例如中文句子里的英文单词）原样不变。不要添加、删除、解释或回应任何内容。如果没有语音，则不输出任何内容。"
            UiLanguage.EN -> "Strict speech-to-text. Output ONLY the exact words spoken in the audio, verbatim, preserving code-switched words from other languages exactly as spoken. Never add, remove, explain, or respond. If there is no speech, output nothing."
        }
    }
}
