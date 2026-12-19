// stt/live-segmenter.js
// Splits a continuous 16 kHz PCM stream into phrase segments at natural pauses, so live dictation
// can transcribe and type each phrase while the speaker keeps talking. Pure: no audio devices and
// no timers. The caller pushes blocks in capture order and receives sample ranges to transcribe.
// Every accepted sample stays addressable: whatever an incremental pass could not confirm can be
// re-read with slice() for a final pass, so segmentation never drops speech by itself.

const NOISE_MARGIN = 8;
const MIN_THRESHOLD = 6;
// Consecutive speaking blocks needed to open a phrase (about 170 ms with 85 ms blocks).
const ARM_BLOCKS = 2;
// Energy frames used to pick a low-energy cut when a phrase must be split.
const FRAME_MS = 120;
const SPLIT_LOOKBACK_MS = 3000;
const MIN_SWEEP_MS = 400;
// A sweep needs three frames clearly louder than the room noise to count as missed speech.
const SWEEP_CONTRAST = 8;
const SWEEP_LEVEL = 8;

function meanSquare(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return samples.length ? sum / samples.length : 0;
}

/**
 * Creates a segmenter for one live session.
 * @param {object} [options]
 * @param {number} [options.sampleRate] Input rate in Hz.
 * @param {number} [options.threshold] User silence threshold (2 to 100).
 * @param {number} [options.pauseMs] Silence that closes a phrase.
 * @param {number} [options.minSpeechMs] Speech a phrase needs before a pause can close it.
 * @param {number} [options.giveUpMs] Silence that closes a phrase which is still too short.
 * @param {number} [options.maxSegmentMs] Longest phrase before a forced low-energy split.
 * @param {number} [options.preRollMs] Audio kept before the first spoken block.
 * @param {number} [options.trailMs] Audio kept after the last spoken block.
 * @param {number} [options.maxSeconds] Audio kept for the session.
 * @param {number} [options.energyFloor] RMS below which the mic counts as too quiet.
 */
function createLiveSegmenter({
    sampleRate = 16000,
    threshold = 12,
    pauseMs = 650,
    minSpeechMs = 160,
    giveUpMs = 4000,
    maxSegmentMs = 12000,
    preRollMs = 320,
    trailMs = 250,
    maxSeconds = 900,
    energyFloor = 0.0004
} = {}) {
    const maxSamples = Math.round(maxSeconds * sampleRate);
    const pauseSamples = pauseMs * sampleRate / 1000;
    const minSpeechSamples = minSpeechMs * sampleRate / 1000;
    const giveUpSamples = giveUpMs * sampleRate / 1000;
    const maxSegmentSamples = maxSegmentMs * sampleRate / 1000;
    const preRollSamples = preRollMs * sampleRate / 1000;
    const trailSamples = trailMs * sampleRate / 1000;
    const frameSamples = Math.round(FRAME_MS * sampleRate / 1000);

    const blocks = [];
    const blockStarts = [];
    let total = 0;
    let capped = false;
    let noiseFloor = null;
    let speakingStreak = 0;
    let streakStart = 0;
    let phrase = null;
    let frames = [];
    let emitted = 0;

    function thresholdFor(level) {
        if (noiseFloor === null) noiseFloor = Math.max(4, level);
        else if (level < noiseFloor) noiseFloor = noiseFloor * 0.6 + level * 0.4;
        return Math.max(MIN_THRESHOLD, Math.min(threshold, noiseFloor + NOISE_MARGIN));
    }

    function openPhrase(start) {
        phrase = { start: Math.max(0, start), speechEnd: start, speechSamples: 0, silenceSamples: 0 };
        frames = [];
    }

    // Closes the open phrase. `end` is the exclusive end of the transcribed range.
    function closePhrase(end, reason) {
        const closed = { start: phrase.start, end: Math.min(end, total), reason };
        phrase = null;
        frames = [];
        emitted++;
        return closed;
    }

    // Splits an over-long phrase at the quietest 120 ms frame of its last three seconds.
    function quietestCut() {
        const earliest = Math.max(phrase.start, total - SPLIT_LOOKBACK_MS * sampleRate / 1000);
        let best = null;
        for (const frame of frames) {
            if (frame.end < earliest || frame.end <= phrase.start) continue;
            if (!best || frame.energy < best.energy) best = frame;
        }
        return best ? best.end : total;
    }

    function addEnergyFrames(block, start) {
        for (let frameStart = 0; frameStart < block.length; frameStart += frameSamples) {
            const frameEnd = Math.min(frameStart + frameSamples, block.length);
            frames.push({ end: start + frameEnd, energy: meanSquare(block.subarray(frameStart, frameEnd)) });
        }
    }

    /**
     * Adds one block of PCM together with the mic volume measured alongside it.
     * @param {Float32Array} block
     * @param {number} level Smoothed mic volume on the renderer meter scale (0 to 255).
     * @returns {Array<{start: number, end: number, reason: string}>} Phrases closed by this block.
     */
    function push(block, level) {
        if (!block || !block.length || capped) return [];
        if (total + block.length > maxSamples) {
            capped = true;
            return [];
        }
        const closed = [];
        const start = total;
        blocks.push(block);
        blockStarts.push(start);
        total += block.length;
        const safeLevel = Number.isFinite(level) ? level : 0;
        const speaking = safeLevel > thresholdFor(safeLevel);

        if (speaking) {
            if (speakingStreak === 0) streakStart = start;
            speakingStreak++;
        } else {
            speakingStreak = 0;
        }
        if (!phrase && speakingStreak >= ARM_BLOCKS) openPhrase(streakStart - preRollSamples);
        if (!phrase) return closed;

        if (speaking) {
            phrase.speechEnd = total;
            phrase.speechSamples += block.length;
            phrase.silenceSamples = 0;
        } else {
            phrase.silenceSamples += block.length;
        }
        addEnergyFrames(block, start);

        const longEnough = phrase.speechSamples >= minSpeechSamples;
        if (phrase.silenceSamples >= pauseSamples && longEnough) {
            closed.push(closePhrase(phrase.speechEnd + trailSamples, 'pause'));
        } else if (phrase.silenceSamples >= giveUpSamples) {
            closed.push(closePhrase(phrase.speechEnd + trailSamples, 'short'));
        } else if (total - phrase.start >= maxSegmentSamples) {
            const lastSpokenEnd = phrase.speechEnd;
            const split = closePhrase(quietestCut(), 'max');
            closed.push(split);
            // Speech may continue right after the cut: carry over any spoken tail beyond split.end.
            openPhrase(split.end);
            if (lastSpokenEnd > split.end) {
                phrase.speechEnd = lastSpokenEnd;
                phrase.speechSamples = lastSpokenEnd - split.end;
            } else if (speaking) {
                phrase.speechEnd = total;
            }
        }
        return closed;
    }

    /**
     * Closes the open phrase. When nothing opened although the audio has energy, the whole
     * recording is returned as one phrase so quiet speech below the meter threshold is not lost.
     * @returns {Array<{start: number, end: number, reason: string}>}
     */
    // Stationary room noise has no loud frames and is left alone.
    function hasMissedSpeech() {
        const samples = audio();
        const powers = [];
        for (let start = 0; start + frameSamples <= samples.length; start += frameSamples) {
            powers.push(meanSquare(samples.subarray(start, start + frameSamples)));
        }
        if (powers.length < 3) return false;
        powers.sort((a, b) => a - b);
        const noise = Math.max(powers[Math.floor(powers.length / 4)], 1e-12);
        const thirdLoudest = powers[powers.length - 3];
        return thirdLoudest >= SWEEP_CONTRAST * noise && Math.sqrt(thirdLoudest) >= energyFloor * SWEEP_LEVEL;
    }

    function flush() {
        if (phrase) return [closePhrase(phrase.speechEnd + trailSamples, 'flush')];
        if (emitted > 0 || total < MIN_SWEEP_MS * sampleRate / 1000) return [];
        return hasMissedSpeech() ? [{ start: 0, end: total, reason: 'sweep' }] : [];
    }

    /** @returns {Float32Array} The whole session audio. */
    function audio() {
        return slice(0, total);
    }

    /**
     * Copies a sample range out of the session audio.
     * @param {number} start
     * @param {number} end
     * @returns {Float32Array}
     */
    function slice(start, end) {
        const from = Math.max(0, Math.min(start, total));
        const to = Math.max(from, Math.min(end, total));
        const out = new Float32Array(to - from);
        let filled = 0;
        for (let i = 0; i < blocks.length && from + filled < to; i++) {
            const blockStart = blockStarts[i];
            const copyFrom = Math.max(from + filled, blockStart);
            const copyTo = Math.min(to, blockStart + blocks[i].length);
            if (copyTo <= copyFrom) continue;
            out.set(blocks[i].subarray(copyFrom - blockStart, copyTo - blockStart), copyFrom - from);
            filled = copyTo - from;
        }
        return out;
    }

    return {
        push,
        flush,
        slice,
        audio,
        get totalSamples() { return total; },
        get durationMs() { return total * 1000 / sampleRate; },
        get capped() { return capped; },
        get hasOpenPhrase() { return !!phrase; },
        get openPhraseStart() { return phrase ? phrase.start : null; }
    };
}

module.exports = { createLiveSegmenter };
