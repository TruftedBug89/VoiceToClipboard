package com.voicetoclipboard.core.domain

data class AgreementUpdate(val stableAppend: String, val draft: String)
data class JoinPiece(val piece: String, val strippedDot: Boolean)

object TextStabilizer {
    private val abbreviationEndRegex = Regex("""\b(?:mr|mrs|ms|dr|prof|st|sr|sra|srta|vs|etc|e\.g|i\.e|u\.s|u\.k)\.$""", RegexOption.IGNORE_CASE)
    private val cjkCharRegex = Regex("""[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]""")
    private val leadingPunctRegex = Regex("""^[.,!?;:)\]]""")
    private val keepCapsRegex = Regex("""^(?:I|I'm|I'd|I'll|I've|I\u2019m|I\u2019d|I\u2019ll|I\u2019ve|[A-Z]{2,}\b)""")
    private val punctGapRegex = Regex("""([.!?])([A-Z\u00c1\u00c9\u00cd\u00d3\u00da\u00d1\u00c4\u00d6\u00dc\u00c0\u00c8\u00cc\u00d2\u00d9\u00c2\u00ca\u00ce\u00d4\u00db\u00c7])""")
    private val initialEndRegex = Regex("""(?:^|\s)[A-Za-z]\.$""")
    private val lowerContRegex = Regex("""^[A-Z\u00c1\u00c9\u00cd\u00d3\u00da\u00d1\u00c4\u00d6\u00dc\u00c0\u00c8\u00cc\u00d2\u00d9\u00c2\u00ca\u00ce\u00d4\u00db\u00c7][a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1\u00e4\u00f6\u00fc\u00e0\u00e8\u00ec\u00f2\u00f9\u00e2\u00ea\u00ee\u00f4\u00fb\u00e7]""")
    private val endsSentenceRegex = Regex("""[.!?]["'\u2019)]?\s*$""")
    private val cleanKeyRegex = Regex("""[^\p{L}\p{N}'\u2019]""")

    fun cleanWordKey(word: String): String =
        word.lowercase().replace(cleanKeyRegex, "")

    fun splitWords(text: String): List<String> =
        text.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }

    fun isCjkDominant(text: String): Boolean {
        val compact = text.replace(Regex("""\s+"""), "")
        if (compact.isEmpty()) return false
        val count = cjkCharRegex.findAll(compact).count()
        return count > 0 && count.toDouble() / compact.length >= 0.3
    }

    fun addMissingPunctSpace(text: String): String =
        punctGapRegex.replace(text) { match ->
            val punct = match.groupValues[1]
            val next = match.groupValues[2]
            if (punct != ".") return@replace "$punct $next"
            val offset = match.range.first
            val before = text.substring((offset - 5).coerceAtLeast(0), offset)
            if (before.endsWith(".") || Regex("""\b[A-Za-z]$""").containsMatchIn(before)) {
                match.value
            } else {
                "$punct $next"
            }
        }

    fun stripTrailingPeriod(text: String): Pair<String, Boolean> {
        val trimmed = text.trim()
        if (!trimmed.endsWith(".") || trimmed.endsWith("...")) return trimmed to false
        if (abbreviationEndRegex.containsMatchIn(trimmed)) return trimmed to false
        if (initialEndRegex.containsMatchIn(trimmed)) return trimmed to false
        return trimmed.dropLast(1).trim() to true
    }

    fun lowercaseContinuation(text: String): String {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return trimmed
        val first = trimmed.split(Regex("""\s+"""), limit = 2).first()
        if (keepCapsRegex.containsMatchIn(first)) return trimmed
        return if (lowerContRegex.containsMatchIn(first)) {
            trimmed[0].lowercaseChar() + trimmed.substring(1)
        } else {
            trimmed
        }
    }

    fun formatJoinPiece(
        existing: String,
        addition: String,
        isSentenceEnd: Boolean = true,
        holdTrailingPeriod: Boolean = true,
        continuation: Boolean = true
    ): JoinPiece {
        var text = addMissingPunctSpace(addition.trim())
        if (text.isEmpty()) return JoinPiece("", false)

        var strippedDot = false
        if (holdTrailingPeriod && !isSentenceEnd) {
            val res = stripTrailingPeriod(text)
            text = res.first
            strippedDot = res.second
        }
        if (text.isEmpty()) return JoinPiece("", strippedDot)

        val hasExisting = existing.isNotEmpty()
        val endsSentence = endsSentenceRegex.containsMatchIn(existing)
        if (continuation && hasExisting && !endsSentence && !leadingPunctRegex.containsMatchIn(text)) {
            text = lowercaseContinuation(text)
        }
        val needsSpace = hasExisting && !existing.last().isWhitespace() && !leadingPunctRegex.containsMatchIn(text)
        return JoinPiece(if (needsSpace) " $text" else text, strippedDot)
    }
}

class PhraseAgreement(
    agreeN: Int = 3,
    private val holdTail: Int = 2
) {
    private val requiredHistory = (agreeN - 1).coerceAtLeast(1)
    private val history = ArrayDeque<List<String>>()
    private var committed: List<String> = emptyList()

    val committedCount: Int get() = committed.size

    fun reset() {
        history.clear()
        committed = emptyList()
    }

    fun update(hypText: String): AgreementUpdate {
        val clean = TextStabilizer.addMissingPunctSpace(hypText.trim())
        if (clean.isEmpty()) return AgreementUpdate("", "")
        if (TextStabilizer.isCjkDominant(clean)) return AgreementUpdate("", clean)

        val words = TextStabilizer.splitWords(clean)
        var stableAppend = ""

        if (history.size >= requiredHistory && words.isNotEmpty()) {
            var common = words.size
            val start = history.size - requiredHistory
            for (i in start until history.size) {
                common = minOf(common, longestCommonWordPrefix(history[i], words))
            }
            val safe = (common - holdTail).coerceAtLeast(0)
            if (safe > committed.size) {
                stableAppend = words.subList(committed.size, safe).joinToString(" ")
                committed = words.subList(0, safe).toList()
            }
        }

        history.addLast(words)
        while (history.size > requiredHistory + 1) history.removeFirst()
        val draft = if (committed.size < words.size) {
            words.subList(committed.size, words.size).joinToString(" ")
        } else {
            ""
        }
        return AgreementUpdate(stableAppend, draft)
    }

    fun finalizePhrase(finalText: String): String {
        val clean = TextStabilizer.addMissingPunctSpace(finalText.trim())
        if (clean.isEmpty()) {
            reset()
            return ""
        }
        if (TextStabilizer.isCjkDominant(clean)) {
            reset()
            return clean
        }
        val words = TextStabilizer.splitWords(clean)
        val tail = when {
            committed.isEmpty() -> words.joinToString(" ")
            words.size > committed.size -> words.subList(committed.size, words.size).joinToString(" ")
            words.size == committed.size && words.isNotEmpty() -> {
                val prevLast = committed.last()
                val finalLast = words.last()
                val prevKey = TextStabilizer.cleanWordKey(prevLast)
                if (prevKey.isNotEmpty() && prevKey == TextStabilizer.cleanWordKey(finalLast) && finalLast.length > prevLast.length) {
                    val match = Regex("""([.,!?;:]+)$""").find(finalLast)
                    if (match != null && !Regex("""[.,!?;:]$""").containsMatchIn(prevLast)) match.value else ""
                } else ""
            }
            else -> ""
        }
        reset()
        return tail
    }

    private fun longestCommonWordPrefix(a: List<String>, b: List<String>): Int {
        val limit = minOf(a.size, b.size)
        var i = 0
        while (i < limit) {
            val ka = TextStabilizer.cleanWordKey(a[i])
            val kb = TextStabilizer.cleanWordKey(b[i])
            if (ka.isEmpty() || ka != kb) break
            i++
        }
        return i
    }
}

data class CaptionParts(val committed: String, val draft: String)
data class CaptionSplit(val stable: String, val fresh: String)

/**
 * Exact port of the desktop live caption HUD formatter (c852af0 src/renderer/live.js):
 * trims committed text from the left on a word boundary and keeps unstable draft words italic.
 */
object LiveCaptionFormatter {
    const val MAX_CAPTION_CHARS = 78
    private val whitespaceRegex = Regex("\\s+")

    fun wordTail(text: String, maxChars: Int): String {
        val clean = text.replace(whitespaceRegex, " ").trim()
        if (clean.length <= maxChars) return clean
        val raw = clean.takeLast(maxChars)
        val firstSpace = raw.indexOf(' ')
        val minimumTail = minOf(12, (maxChars * 0.45).toInt())
        val trimmed = if (firstSpace != -1 && raw.length - firstSpace - 1 >= minimumTail) {
            raw.substring(firstSpace + 1)
        } else {
            raw
        }
        return "\u2026$trimmed"
    }

    fun format(
        committed: String,
        draft: String,
        maxChars: Int = MAX_CAPTION_CHARS
    ): CaptionParts {
        val c = committed.replace(whitespaceRegex, " ").trim()
        val d = draft.replace(whitespaceRegex, " ").trim()
        if (c.isEmpty() && d.isEmpty()) return CaptionParts("", "")
        val total = c.length + (if (c.isNotEmpty() && d.isNotEmpty()) 1 else 0) + d.length
        if (total <= maxChars) return CaptionParts(c, d)
        if (d.length >= maxChars) return CaptionParts("", wordTail(d, maxChars))
        val budget = maxChars - d.length - (if (d.isNotEmpty()) 1 else 0)
        if (budget < 8) return CaptionParts("", d)
        return CaptionParts(wordTail(c, budget), d)
    }

    fun splitFreshTail(previous: String, next: String): CaptionSplit {
        if (previous.isEmpty() || !next.startsWith(previous) || next.length <= previous.length) {
            return CaptionSplit(next, "")
        }
        return CaptionSplit(previous.trimEnd(), next.substring(previous.length).trimStart())
    }
}
