// tests/silence-watchdog.test.js
// Speech arming and silence auto-stop shared by the classic recorder and live dictation.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSilenceWatchdog } = require('../src/renderer/silence-watchdog');

const QUIET = 3;
const SPEECH = 40;

// Feeds `count` frames of one volume at 40 ms intervals, starting at `elapsedMs`.
function feed(watchdog, volume, count, { startMs = 0, autoStop = true, seconds = 3.5, threshold = 12 } = {}) {
    const events = [];
    for (let i = 0; i < count; i++) {
        const elapsedMs = startMs + i * 40;
        const stopped = watchdog.feed({
            volume, threshold, autoStop, autoStopSeconds: seconds, elapsedMs, now: 1000 + elapsedMs
        });
        if (stopped) events.push('autoStop');
    }
    return events;
}

test('two quiet frames do not arm and nothing stops while no speech was heard', () => {
    const stops = [];
    const watchdog = createSilenceWatchdog({ onAutoStop: () => stops.push('stop') });
    assert.equal(feed(watchdog, SPEECH, 2).length, 0);
    assert.equal(watchdog.hasSpoken, false);
    assert.deepEqual(feed(watchdog, QUIET, 200, { startMs: 1000 }), []);
    assert.deepEqual(stops, []);
});

test('three speech frames arm, then silence for the configured window auto-stops once', () => {
    const stops = [];
    const pauses = [];
    const watchdog = createSilenceWatchdog({ onAutoStop: () => stops.push('stop'), onPause: (s) => pauses.push(s) });
    feed(watchdog, SPEECH, 3);
    assert.equal(watchdog.hasSpoken, true);
    const events = feed(watchdog, QUIET, 120, { startMs: 5000 });
    // 3.5 s of silence is 88 frames at 40 ms; the stop fires on that frame and not again.
    assert.deepEqual(events, ['autoStop']);
    assert.ok(pauses.length >= 75 && pauses.every((s) => s > 0 && s < 3.5), 'pause hints count down');
    assert.equal(watchdog.hasSpoken, false, 'arming resets after an auto-stop');
});

test('silence never auto-stops before the session is two seconds old', () => {
    const stops = [];
    const watchdog = createSilenceWatchdog({ onAutoStop: () => stops.push('stop') });
    feed(watchdog, SPEECH, 3);
    feed(watchdog, QUIET, 60, { startMs: 100 });
    assert.deepEqual(stops, []);
    assert.equal(watchdog.hasSpoken, true, 'still armed while the pause is not counted');
});

test('speech during a counted pause cancels the auto-stop', () => {
    const stops = [];
    const resumed = [];
    const watchdog = createSilenceWatchdog({ onAutoStop: () => stops.push('stop'), onSpeechResumed: () => resumed.push(true) });
    feed(watchdog, SPEECH, 5);
    feed(watchdog, QUIET, 50, { startMs: 3000 });
    feed(watchdog, SPEECH, 3, { startMs: 5100 });
    feed(watchdog, QUIET, 50, { startMs: 5300 });
    assert.deepEqual(stops, []);
    assert.equal(resumed.length, 1);
});

test('auto-stop is inert when disabled and the noise floor keeps the threshold sane', () => {
    const stops = [];
    const watchdog = createSilenceWatchdog({ onAutoStop: () => stops.push('stop') });
    feed(watchdog, SPEECH, 10, { autoStop: false });
    feed(watchdog, QUIET, 200, { autoStop: false });
    assert.deepEqual(stops, []);
    assert.equal(watchdog.noiseFloor, null, 'nothing is measured while disabled');

    const loudRoom = createSilenceWatchdog();
    feed(loudRoom, 30, 20, { threshold: 12 });
    assert.ok(loudRoom.noiseFloor >= 30, 'a steady loud floor is not adapted downward');
    assert.equal(loudRoom.hasSpoken, true, 'a level above min(threshold, floor + 8) counts as speech');
});
