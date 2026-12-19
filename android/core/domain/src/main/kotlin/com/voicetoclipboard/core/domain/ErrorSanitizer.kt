package com.voicetoclipboard.core.domain

object ErrorSanitizer {
    private val secretPatterns: List<Pair<Regex, String>> = listOf(
        Regex("""AIza[0-9A-Za-z_-]{20,}""") to "[REDACTED]",
        Regex("""([a-z][a-z0-9+.-]*://)[^/\s@:]+:[^/\s@]+@""", RegexOption.IGNORE_CASE) to "$1[REDACTED]:[REDACTED]@",
        Regex("""(authorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Token)?\s*)[A-Za-z0-9._~+/=-]{8,}""", RegexOption.IGNORE_CASE) to "$1[REDACTED]",
        Regex("""([?&][\w.-]*(?:key|token|sig|signature)=)[^&\s"']+""", RegexOption.IGNORE_CASE) to "$1[REDACTED]",
        Regex("""((?:key|api[_-]?key|token|authorization|x-goog-api-key|x-api-key|client[_-]?secret|password|passwd|secret)["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[^\s,;"'}]+""", RegexOption.IGNORE_CASE) to "$1[REDACTED]",
        Regex("""((?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/-]{8,}""", RegexOption.IGNORE_CASE) to "$1[REDACTED]"
    )

    fun sanitize(raw: String?): String {
        var result = raw.orEmpty().ifEmpty { "Unknown error" }
        for ((pattern, replacement) in secretPatterns) {
            result = pattern.replace(result, replacement)
        }
        return result
    }

    fun sanitize(error: Throwable?): String {
        if (error == null) return "Unknown error"
        val builder = StringBuilder()
        var current: Throwable? = error
        var depth = 0
        while (current != null && depth <= 5) {
            if (depth > 0) builder.append(" | ")
            val msg = try {
                current.message?.takeIf { it.isNotBlank() } ?: current::class.simpleName ?: "Unknown error"
            } catch (_: Throwable) {
                "Unknown error"
            }
            builder.append(msg)
            current = current.cause
            depth++
        }
        return sanitize(builder.toString())
    }
}
