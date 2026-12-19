package com.voicetoclipboard.core.domain

import java.security.MessageDigest

data class CooldownSummary(
    val keysActive: Int,
    val modelsActive: Int,
    val nextRetryInMs: Long,
    val retryInMs: Long
)

object CooldownTracker {
    const val GEMINI_COOLDOWN_MS: Long = 24L * 60L * 60L * 1000L

    fun keyCooldownId(apiKey: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(apiKey.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(16)
    }

    fun pruneExpired(cooldowns: Map<String, Long>, nowMs: Long = System.currentTimeMillis()): Map<String, Long> =
        cooldowns.filterValues { it > nowMs }

    fun remainingCooldownMs(cooldowns: Map<String, Long>, nowMs: Long = System.currentTimeMillis()): Long {
        var min = 0L
        for (until in cooldowns.values) {
            val remain = until - nowMs
            if (remain > 0L && (min == 0L || remain < min)) {
                min = remain
            }
        }
        return min
    }

    fun maxRemainingMs(cooldowns: Map<String, Long>, nowMs: Long = System.currentTimeMillis()): Long {
        var max = 0L
        for (until in cooldowns.values) {
            val remain = until - nowMs
            if (remain > max) {
                max = remain
            }
        }
        return max
    }

    fun summary(
        keyCooldowns: Map<String, Long>,
        modelCooldowns: Map<String, Long>,
        nowMs: Long = System.currentTimeMillis()
    ): CooldownSummary {
        val activeKeys = keyCooldowns.count { it.value > nowMs }
        val activeModels = modelCooldowns.count { it.value > nowMs }
        val keyMin = remainingCooldownMs(keyCooldowns, nowMs)
        val modelMin = remainingCooldownMs(modelCooldowns, nowMs)
        val nextRetry = listOf(keyMin, modelMin).filter { it > 0L }.minOrNull() ?: 0L
        val fullClear = maxOf(maxRemainingMs(keyCooldowns, nowMs), maxRemainingMs(modelCooldowns, nowMs))
        return CooldownSummary(
            keysActive = activeKeys,
            modelsActive = activeModels,
            nextRetryInMs = nextRetry,
            retryInMs = fullClear
        )
    }

    fun isCoolingDown(cooldowns: Map<String, Long>, id: String, nowMs: Long = System.currentTimeMillis()): Boolean =
        (cooldowns[id] ?: 0L) > nowMs
}
