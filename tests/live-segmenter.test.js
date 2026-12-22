// tests/live-segmenter.test.js
// Phrase segmentation for live dictation: pauses close phrases and no speech range is lost.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createLiveSegmenter } = require('../stt/live-segmenter');

const RATE = 16000;
const BLOCK = 1360; // 85 ms
const QUIET = 3;
const SPEECH = 45;

function block(amplitude) {
    return new Float32Array(BLOCK).fill(amplitude);
}

// Pushes `count` blocks at one level. Speech blocks carry signal, silence carries a faint floor.
function push(segmenter, level, count, amplitude = level > 10 ? 0.3 : 0.001) {
    const closed = [];
    for (let i = 0; i < count; i++) closed.push(...segmenter.push(block(amplitude), level));
    return closed;
}

test('silence alone yields nothing, and a quiet mic is not swept', () => {
    const segmenter = createLiveSegmenter();
    assert.deepEqual(push(segmenter, QUIET, 100), []);
    assert.deepEqual(segmenter.flush(), []);
    assert.equal(segmenter.totalSamples, 100 * BLOCK);
    // Steady room noise above the quiet-mic floor is still not speech.
    const noisy = createLiveSegmenter();
    push(noisy, QUIET, 100, 0.01);
    assert.deepEqual(noisy.flush(), []);
});

test('a phrase opens on speech and closes one trail after a pause', () => {
    const segmenter = createLiveSegmenter({ pauseMs: 680, trailMs: 250 });
    push(segmenter, QUIET, 5);
    assert.deepEqual(push(segmenter, SPEECH, 10), []);
    assert.equal(segmenter.hasOpenPhrase, true);
    const closed = push(segmenter, QUIET, 8);
    assert.equal(closed.length, 1);
    assert.equal(closed[0].reason, 'pause');
    // The phrase starts 320 ms before the first spoken block and ends 250 ms after the last.
    assert.equal(closed[0].start, 5 * BLOCK - 0.32 * RATE);
    assert.equal(closed[0].end, 15 * BLOCK + 0.25 * RATE);
    assert.equal(segmenter.slice(closed[0].start, closed[0].end).length, closed[0].end - closed[0].start);
});

test('a one-block blip never opens a phrase', () => {
    const segmenter = createLiveSegmenter();
    push(segmenter, SPEECH, 1);
    push(segmenter, QUIET, 5);
    push(segmenter, SPEECH, 1);
    push(segmenter, QUIET, 40);
    assert.equal(segmenter.hasOpenPhrase, false);
    assert.deepEqual(segmenter.flush(), []);
});

test('separated phrases come out in order without overlapping audio', () => {
    const segmenter = createLiveSegmenter();
    const phrases = [];
    push(segmenter, SPEECH, 12);
    phrases.push(...push(segmenter, QUIET, 8));
    push(segmenter, QUIET, 10);
    push(segmenter, SPEECH, 12);
    phrases.push(...push(segmenter, QUIET, 8));
    assert.equal(phrases.length, 2);
    assert.ok(phrases[0].end <= phrases[1].start, `${phrases[0].end} overlaps ${phrases[1].start}`);
    assert.equal(phrases[1].start, 30 * BLOCK - 0.32 * RATE, 'the second phrase starts near its own speech');
    assert.deepEqual(segmenter.flush(), []);
});

test('a short utterance waits, then closes on the give-up silence', () => {
    const segmenter = createLiveSegmenter({ minSpeechMs: 900, giveUpMs: 4000 });
    push(segmenter, SPEECH, 4);
    assert.deepEqual(push(segmenter, QUIET, 40), [], 'not closed at the ordinary pause');
    const closed = push(segmenter, QUIET, 8);
    assert.equal(closed.length, 1);
    assert.equal(closed[0].reason, 'short');
});

test('an over-long phrase is split at the quietest frame and the rest continues', () => {
    const segmenter = createLiveSegmenter({ maxSegmentMs: 12000 });
    const closed = [];
    const totalBlocks = Math.ceil(20 * RATE / BLOCK);
    for (let i = 0; i < totalBlocks; i++) {
        // A soft spot around 10.4 s is the natural place to cut.
        const amplitude = (i === 122 || i === 123) ? 0.01 : 0.3;
        closed.push(...segmenter.push(block(amplitude), SPEECH));
    }
    const maxSplit = closed.find((range) => range.reason === 'max');
    assert.ok(maxSplit, 'continuous speech is force split');
    assert.ok(maxSplit.end >= 122 * BLOCK && maxSplit.end <= 124 * BLOCK, `cut at ${maxSplit.end}`);
    assert.ok(segmenter.hasOpenPhrase, 'speech after the cut is still being captured');
    const tail = segmenter.flush();
    assert.equal(tail[0].start, maxSplit.end, 'the tail starts exactly where the split ended');
    assert.equal(tail[0].end, totalBlocks * BLOCK, 'the tail reaches the end of the recording');
});

test('audio is capped at the session limit and never reported beyond it', () => {
    const segmenter = createLiveSegmenter({ maxSeconds: 1 });
    push(segmenter, SPEECH, 20);
    assert.equal(segmenter.capped, true);
    assert.ok(segmenter.totalSamples <= RATE, `kept ${segmenter.totalSamples} samples`);
    assert.equal(segmenter.audio().length, segmenter.totalSamples);
});

test('speech far louder than the room noise is swept when the meter never armed', () => {
    const segmenter = createLiveSegmenter();
    push(segmenter, QUIET, 10, 0.002);
    push(segmenter, QUIET, 18, 0.05);
    push(segmenter, QUIET, 10, 0.002);
    assert.deepEqual(segmenter.flush(), [{ start: 0, end: 38 * BLOCK, reason: 'sweep' }]);

    const heard = createLiveSegmenter();
    push(heard, SPEECH, 6, 0.3);
    push(heard, QUIET, 3, 0.3);
    const ranges = heard.flush();
    assert.equal(ranges.length, 1, 'an open phrase closes on flush instead of sweeping twice');
});

test('slice reproduces the pushed samples across block boundaries', () => {
    const segmenter = createLiveSegmenter();
    const source = Float32Array.from({ length: 40 * BLOCK }, (_, i) => Math.sin(i / 50));
    for (let i = 0; i < 40; i++) segmenter.push(source.subarray(i * BLOCK, (i + 1) * BLOCK), SPEECH);
    const middle = segmenter.slice(1000, 1000 + 5000);
    assert.equal(middle.length, 5000);
    for (let i = 0; i < middle.length; i += 97) assert.equal(middle[i], source[1000 + i]);
    assert.deepEqual([...segmenter.slice(-50, 10)], [...source.subarray(0, 10)]);
});

test('non-finite mic levels never poison noiseFloor with NaN', () => {
    const segmenter = createLiveSegmenter();
    segmenter.push(new Float32Array(BLOCK), NaN);
    const closed = [...push(segmenter, SPEECH, 5, 0.3), ...push(segmenter, QUIET, 10, 0), ...segmenter.flush()];
    assert.ok(closed.length >= 1, 'speech after NaN level must still be segmented');
});
