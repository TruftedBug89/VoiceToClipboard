// stt/live-agreement.js
// Word-level stabilization (LocalAgreement-N with tail holdback) and punctuation helpers for live
// dictation. Pure functions with no I/O or Electron dependencies, unit-tested directly in Node.
//
// Benchmark summary on 12 saved user recordings (391s, FastConformer mini-multilingual):
//   - pauseMs=1500 + LocalAgreement-3 + holdTail=2 + trailing-period hold:
//       UI preview first words: ~750ms (vs ~5000ms), 52% of words typed live mid-speech,
//       WER vs Whisper Turbo: 17.9% (3.1 pts better than old pauseMs=650 phrase-only 21.0%),
//       periods: 16 (vs 33 premature periods before; Turbo baseline: 13, mini full-clip: 18).

const ABBREVIATION_END_RE = /\b(?:mr|mrs|ms|dr|prof|st|sr|sra|srta|vs|etc|e\.g|i\.e|u\.s|u\.k)\.$/i;
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const LEADING_PUNCT_RE = /^[.,!?;:)\]]/;
const KEEP_CAPS_RE = /^(?:I|I'm|I'd|I'll|I've|I’m|I’d|I’ll|I’ve|[A-Z]{2,}\b)/;
const PUNCT_GAP_RE = /([.!?])([A-ZÁÉÍÓÚÑÄÖÜÀÈÌÒÙÂÊÎÔÛÇ])/g;

function cleanWordKey(word) {
    return String(word || '').toLowerCase().replace(/[^\p{L}\p{N}'’]/gu, '');
}

function splitWords(text) {
    return String(text || '').trim().split(/\s+/).filter(Boolean);
}

/**
 * Returns true when CJK characters make up a large share of non-whitespace text so word-boundary
 * splitting will not inject bogus spaces between characters.
 * @param {string} text
 * @returns {boolean}
 */
function isCjkDominant(text) {
    const compact = String(text || '').replace(/\s+/g, '');
    if (!compact.length) return false;
    const matches = compact.match(CJK_CHAR_RE);
    return !!matches && matches.length / compact.length >= 0.3;
}

/**
 * Inserts a missing space after sentence-ending punctuation followed directly by a capital letter
 * (for example "feedback.And" -> "feedback. And"), leaving decimals, abbreviations, and ellipses alone.
 * @param {string} text
 * @returns {string}
 */
function addMissingPunctSpace(text) {
    return String(text || '').replace(PUNCT_GAP_RE, (full, punct, next, offset, source) => {
        if (punct !== '.') return `${punct} ${next}`;
        const before = source.slice(Math.max(0, offset - 5), offset);
        // Leave ellipses (..A), single-letter initials (U.S.), and known dotted abbreviations (e.g. / i.e.).
        if (before.endsWith('.') || /\b[A-Za-z]$/.test(before)) return full;
        return `${punct} ${next}`;
    });
}

/**
 * Strips a single tentative trailing period on a mid-session break, preserving ellipses, decimals,
 * abbreviations, question marks, and exclamation marks.
 * @param {string} text
 * @returns {{ text: string, stripped: boolean }}
 */
function stripTrailingPeriod(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed.endsWith('.') || trimmed.endsWith('...')) return { text: trimmed, stripped: false };
    if (ABBREVIATION_END_RE.test(trimmed)) return { text: trimmed, stripped: false };
    // Preserve single-letter initialisms like "U.S." or "A."
    if (/(?:^|\s)[A-Za-z]\.$/.test(trimmed)) return { text: trimmed, stripped: false };
    return { text: trimmed.slice(0, -1).trim(), stripped: true };
}

/**
 * Lowercases the opening letter of a continuation phrase while keeping "I" contractions and
 * all-caps acronyms intact.
 * @param {string} text
 * @returns {string}
 */
function lowercaseContinuation(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return trimmed;
    const first = trimmed.split(/\s+/)[0];
    if (KEEP_CAPS_RE.test(first)) return trimmed;
    if (/^[A-ZÁÉÍÓÚÑÄÖÜÀÈÌÒÙÂÊÎÔÛÇ][a-záéíóúñäöüàèìòùâêîôûç]/.test(first)) {
        return trimmed[0].toLowerCase() + trimmed.slice(1);
    }
    return trimmed;
}

/**
 * Formats an addition to be appended to `existing`, returning the exact string delta (with or
 * without a leading space) plus whether a trailing period was deferred.
 * @param {string} existing
 * @param {string} addition
 * @param {{ isSentenceEnd?: boolean, holdTrailingPeriod?: boolean, continuation?: boolean }} [options]
 * @returns {{ piece: string, strippedDot: boolean }}
 */
function formatJoinPiece(existing, addition, {
    isSentenceEnd = true,
    holdTrailingPeriod = true,
    continuation = true
} = {}) {
    let text = addMissingPunctSpace(String(addition || '').trim());
    if (!text) return { piece: '', strippedDot: false };

    let strippedDot = false;
    if (holdTrailingPeriod && !isSentenceEnd) {
        const res = stripTrailingPeriod(text);
        text = res.text;
        strippedDot = res.stripped;
    }
    if (!text) return { piece: '', strippedDot };

    const hasExisting = existing.length > 0;
    const endsSentence = /[.!?]["'’)]?\s*$/.test(existing);
    if (continuation && hasExisting && !endsSentence && !LEADING_PUNCT_RE.test(text)) {
        text = lowercaseContinuation(text);
    }

    const needsSpace = hasExisting && !/\s$/.test(existing) && !LEADING_PUNCT_RE.test(text);
    return { piece: needsSpace ? ` ${text}` : text, strippedDot };
}

function longestCommonWordPrefix(a, b) {
    const limit = Math.min(a.length, b.length);
    let i = 0;
    while (i < limit) {
        const ka = cleanWordKey(a[i]);
        const kb = cleanWordKey(b[i]);
        if (!ka || ka !== kb) break;
        i++;
    }
    return i;
}

/**
 * Creates a per-phrase LocalAgreement-N stabilizer.
 * Rolling passes emit newly stabilized words via `update()`, leaving trailing unstable words in
 * `draft` for the live widget caption. `finalize()` emits only the uncommitted suffix at pause/end.
 * @param {{ agreeN?: number, holdTail?: number }} [options]
 */
function createPhraseAgreement({ agreeN = 3, holdTail = 2 } = {}) {
    const requiredHistory = Math.max(1, agreeN - 1);
    let history = [];
    let committed = [];

    function reset() {
        history = [];
        committed = [];
    }

    function update(hypText) {
        const clean = addMissingPunctSpace(String(hypText || '').trim());
        if (!clean) return { stableAppend: '', draft: '' };
        if (isCjkDominant(clean)) return { stableAppend: '', draft: clean };

        const words = splitWords(clean);
        let stableAppend = '';

        if (history.length >= requiredHistory && words.length > 0) {
            let common = words.length;
            const start = history.length - requiredHistory;
            for (let i = start; i < history.length; i++) {
                common = Math.min(common, longestCommonWordPrefix(history[i], words));
            }
            const safe = Math.max(0, common - holdTail);
            if (safe > committed.length) {
                stableAppend = words.slice(committed.length, safe).join(' ');
                committed = words.slice(0, safe);
            }
        }

        history.push(words);
        if (history.length > requiredHistory + 1) history.shift();
        const draft = words.slice(committed.length).join(' ');
        return { stableAppend, draft };
    }

    function finalize(finalText) {
        const clean = addMissingPunctSpace(String(finalText || '').trim());
        if (!clean) {
            reset();
            return { tail: '' };
        }
        if (isCjkDominant(clean)) {
            reset();
            return { tail: clean };
        }
        const words = splitWords(clean);
        let tail = '';
        if (!committed.length) {
            tail = words.join(' ');
        } else if (words.length > committed.length) {
            tail = words.slice(committed.length).join(' ');
        } else if (words.length === committed.length && words.length > 0) {
            // Handle punctuation added to the last committed word (e.g. "world" -> "world.") without repeating it.
            const prevLast = committed[committed.length - 1];
            const finalLast = words[words.length - 1];
            const prevKey = cleanWordKey(prevLast);
            if (prevKey && prevKey === cleanWordKey(finalLast) && finalLast.length > prevLast.length) {
                const suffixMatch = finalLast.match(/([.,!?;:]+)$/);
                if (suffixMatch && !/[.,!?;:]$/.test(prevLast)) tail = suffixMatch[1];
            }
        }
        reset();
        return { tail };
    }

    return {
        update,
        finalize,
        reset,
        get committedCount() { return committed.length; }
    };
}

module.exports = {
    addMissingPunctSpace,
    stripTrailingPeriod,
    lowercaseContinuation,
    formatJoinPiece,
    isCjkDominant,
    cleanWordKey,
    createPhraseAgreement
};
