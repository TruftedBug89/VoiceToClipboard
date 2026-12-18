// tests/live-downsampler.test.js
// Streaming mic-rate to 16 kHz conversion used by live dictation.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createDownsampler } = require('../src/renderer/live-downsampler');

function sine(rate, frequency, seconds, amplitude = 0.8) {
    const out = new Float32Array(Math.round(rate * seconds));
    for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin(2 * Math.PI * frequency * i / rate);
    return out;
}

function rms(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

function run(input, chunk, fromRate) {
    const downsampler = createDownsampler(fromRate, 16000);
    const parts = [];
    for (let i = 0; i < input.length; i += chunk) parts.push(downsampler.push(input.subarray(i, i + chunk)));
    return concat(parts);
}

function concat(parts) {
    const out = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
}

test('rejects invalid rates and copies when rates already match', () => {
    assert.throws(() => createDownsampler(0), /Invalid sample rate/);
    assert.throws(() => createDownsampler(48000, -1), /Invalid sample rate/);
    const same = createDownsampler(16000, 16000);
    const block = Float32Array.of(0.1, 0.2, 0.3);
    const copy = same.push(block);
    assert.deepEqual([...copy], [...block]);
    assert.notEqual(copy.buffer, block.buffer);
    assert.equal(same.push(new Float32Array(0)).length, 0);
});

test('produces the expected length for 48 kHz and 44.1 kHz input', () => {
    const at48k = run(sine(48000, 440, 10), 4096, 48000);
    assert.ok(Math.abs(at48k.length - 160000) <= 1, `48 kHz gave ${at48k.length}`);
    const at44k = run(sine(44100, 440, 10), 4096, 44100);
    assert.ok(Math.abs(at44k.length - 160000) <= 1, `44.1 kHz gave ${at44k.length}`);
});

test('keeps a constant signal and a speech-band tone accurate', () => {
    const flat = run(new Float32Array(48000 * 2).fill(0.5), 4096, 48000);
    for (const value of flat) assert.ok(Math.abs(value - 0.5) < 1e-6);

    const tone = run(sine(48000, 1000, 3), 4096, 48000);
    const expectedRms = 0.8 / Math.sqrt(2);
    assert.ok(rms(tone) > expectedRms * 0.93 && rms(tone) < expectedRms * 1.01, `1 kHz RMS ${rms(tone)}`);
    // 1000 Hz at 16 kHz crosses zero about 2000 times per second once per half cycle.
    let crossings = 0;
    for (let i = 1; i < tone.length; i++) if (tone[i - 1] < 0 !== tone[i] < 0) crossings++;
    assert.ok(Math.abs(crossings - 6000) < 60, `zero crossings ${crossings}`);
});

test('attenuates content above the output band', () => {
    const low = rms(run(sine(48000, 1000, 2), 4096, 48000));
    const high = rms(run(sine(48000, 12000, 2), 4096, 48000));
    assert.ok(high < low * 0.45, `12 kHz leaked at ${high.toFixed(3)} vs ${low.toFixed(3)}`);
});

test('result does not depend on how the input is split into blocks', () => {
    const input = sine(48000, 700, 2) ;
    const whole = run(input, input.length, 48000);
    const pieces = run(input, 1365, 48000);
    assert.ok(Math.abs(whole.length - pieces.length) <= 1);
    const shared = Math.min(whole.length, pieces.length);
    let worst = 0;
    for (let i = 0; i < shared; i++) worst = Math.max(worst, Math.abs(whole[i] - pieces[i]));
    assert.ok(worst < 0.02, `max block split difference ${worst}`);
});
