// tests/live-dictation.test.js
// Live session orchestration with fake recognizers: ordered typing, held text, final pass,
// rolling LocalAgreement previews, mid-session period deferral, and cancel safety.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createLiveDictation, joinPhrase } = require('../src/main/live-dictation');
const { createLiveTarget } = require('../src/main/live-target');

const RATE = 16000;
const BLOCK = 1360; // 85 ms
const SPEECH = 45;
const QUIET = 3;

function makeRig(overrides = {}) {
    const calls = { typed: [], fallback: [], clipboard: [], updates: [], history: [], local: [], gemini: [], enter: 0, unloaded: 0, idle: 0, idleUnloads: [], focusRestores: 0 };
    const state = { focused: true };
    const deps = {
        sttService: {
            prepareRecording: async () => {},
            unloadAll: async () => { calls.unloaded++; },
            scheduleIdleUnload: (ms) => { calls.idleUnloads.push(ms); },
            transcribe: async (request) => {
                calls.local.push({
                    samples: request.pcm.length,
                    deliver: request.deliver,
                    ecoMode: request.ecoMode,
                    skipVerify: request.skipVerify,
                    uiLanguage: request.uiLanguage
                });
                return overrides.local ? overrides.local(calls.local.length, request) : { success: true, text: 'Hello world' };
            }
        },
        geminiTranscriber: async (request) => {
            calls.gemini.push({ bytes: request.arrayBuffer.byteLength, mime: request.mimeType });
            return overrides.gemini ? overrides.gemini(calls.gemini.length) : { success: true, text: 'Hola', model: 'gemini-transcribe-1' };
        },
        typeInto: (target, text) => {
            if (!state.focused || overrides.typeFails) return false;
            calls.typed.push(text);
            return true;
        },
        isTargetFocused: () => state.focused,
        focusTarget: () => {
            calls.focusRestores++;
            if (overrides.focusTargetFixes) state.focused = true;
            return !!overrides.focusTargetFixes;
        },
        focusRetryDelayMs: 0,
        deliverFallback: (text) => { calls.fallback.push(text); return {}; },
        copyToClipboard: (text) => calls.clipboard.push(text),
        loadConfig: () => ({ silenceThreshold: 12, alwaysCopyToClipboard: overrides.alwaysCopyToClipboard !== false, outputMode: 'clipboard', pressEnter: overrides.pressEnter === true, saveRecordings: false, ecoMode: true, localModelKey: overrides.modelKey || 'omni-multilingual' }),
        onUpdate: (payload) => calls.updates.push(payload),
        onIdle: () => { calls.idle++; },
        isFastModel: overrides.isFastModel ?? (() => false),
        appendHistory: async (...args) => { calls.history.push(args); },
        pressEnter: () => { calls.enter++; },
        maxGeminiChunks: overrides.maxGeminiChunks,
        idleTimeoutMs: overrides.idleTimeoutMs
    };
    const live = createLiveDictation(deps);
    return { live, calls, state };
}

// Pushes `seconds` of speech followed by enough silence to close a 1500 ms phrase pause (18 blocks = 1530 ms).
function say(live, sessionId, seconds = 1, pauseBlocks = 18) {
    for (let i = 0; i < Math.ceil(seconds * RATE / BLOCK); i++) live.push(sessionId, new Float32Array(BLOCK).fill(0.3), SPEECH);
    for (let i = 0; i < pauseBlocks; i++) live.push(sessionId, new Float32Array(BLOCK).fill(0.001), QUIET);
}

async function settle() {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

const target = createLiveTarget({
    getForegroundWindow: () => ({}),
    windowAddress: () => 1n,
    getFocusInfo: () => ({ focusHwnd: {}, password: false }),
    isWindow: () => true,
    typeUnicodeText: () => true
}).capture();

test('phrases are typed in order while recording continues, then the session summarizes', async () => {
    const { live, calls } = makeRig();
    const id = live.begin({ engine: 'local', modelKey: 'omni-multilingual', target });
    assert.equal(live.has(id), true);
    say(live, id);
    say(live, id, 2);
    await settle();
    assert.deepEqual(calls.typed, ['Hello world', ' hello world']);
    assert.equal(calls.fallback.length, 0, 'focused text is never sent through the fallback');
    const result = await live.end(id);
    assert.equal(result.success, true);
    assert.equal(result.text, 'Hello world hello world');
    assert.equal(result.typed, true);
    assert.equal(result.typedChars, 23);
    assert.equal(result.heldChars, 0);
    assert.equal(result.phrases, 2);
    assert.deepEqual(calls.clipboard, ['Hello world hello world']);
    assert.equal(calls.history.length, 1);
    assert.equal(calls.history[0][0].text, 'Hello world hello world');
    assert.equal(calls.history[0][1].engine, 'local');
    assert.equal(calls.unloaded, 0, 'the model is not unloaded immediately after live dictation');
    assert.deepEqual(calls.idleUnloads, [300000], 'the model stays warm for 5 minutes until the idle timer frees it');
    assert.ok(calls.local.every((call) => call.deliver === false && call.ecoMode === false && call.skipVerify === false), 'phrases keep the model warm, verify files, and skip default routing');
    assert.deepEqual(calls.updates.map((update) => update.kind), ['typed', 'typed']);
    assert.equal(live.has(id), false);
    assert.equal(live.push(id, new Float32Array(BLOCK), SPEECH), false, 'audio after the end is refused');
});

test('short mid-sentence pause stays in one phrase and trailing periods wait until session end', async () => {
    let idx = 0;
    const phrases = ['First part.', 'Second part.'];
    const { live, calls } = makeRig({
        local: () => ({ success: true, text: phrases[idx++] || 'Extra.' })
    });
    const id = live.begin({ engine: 'local', target });
    // 765 ms pause (< 1500 ms) must not split the phrase.
    say(live, id, 1, 9);
    await settle();
    assert.equal(calls.local.length, 0, 'short pause keeps accumulating context');
    // Now finish the first phrase pause (> 1500 ms).
    for (let i = 0; i < 10; i++) live.push(id, new Float32Array(BLOCK).fill(0.001), QUIET);
    await settle();
    assert.deepEqual(calls.typed, ['First part'], 'mid-session trailing period is held back');
    // Stop immediately without speaking again: the closing period is restored.
    const result = await live.end(id);
    assert.equal(result.text, 'First part.');
    assert.deepEqual(calls.typed, ['First part', '.']);

    // Continuing after a held dot flows cleanly in lowercase without a premature period.
    idx = 0;
    const { live: live2, calls: calls2 } = makeRig({
        local: () => ({ success: true, text: phrases[idx++] || 'Extra.' })
    });
    const id2 = live2.begin({ engine: 'local', target });
    say(live2, id2, 1, 18);
    await settle();
    // Second phrase ends via flush at session stop.
    for (let i = 0; i < 12; i++) live2.push(id2, new Float32Array(BLOCK).fill(0.3), SPEECH);
    const result2 = await live2.end(id2);
    assert.equal(result2.text, 'First part second part.');
    assert.deepEqual(calls2.typed, ['First part', ' second part.']);
});

test('fast local models emit live preview drafts and type stabilized words mid-speech', async () => {
    const seq = [
        'one two three four',
        'one two three four five',
        'one two three four five six',
        'one two three four five six seven',
        'one two three four five six seven'
    ];
    let step = 0;
    const { live, calls } = makeRig({
        modelKey: 'mini-multilingual',
        isFastModel: () => true,
        local: (_n, req) => {
            if (req.skipVerify) return { success: true, text: seq[Math.min(step++, seq.length - 1)] };
            return { success: true, text: 'One two three four five six seven.' };
        }
    });
    const id = live.begin({ engine: 'local', modelKey: 'mini-multilingual', target });
    for (let i = 0; i < 36; i++) {
        live.push(id, new Float32Array(BLOCK).fill(0.3), SPEECH);
        await settle();
    }
    assert.ok(calls.local.some((c) => c.skipVerify === true), 'rolling previews skip redundant disk verify');
    assert.ok(calls.updates.some((u) => u.kind === 'preview' && u.draft.length > 0), 'live draft previews are emitted while speaking');
    assert.ok(calls.typed.length > 0, 'stabilized words are typed before the speaker pauses');
    const result = await live.end(id);
    assert.equal(result.success, true);
    assert.equal(result.text, 'one two three four five six seven.');
    assert.ok(result.rollCalls >= 3);
});

test('rolling preview error never degrades the session or drops audio', async () => {
    const { live, calls } = makeRig({
        modelKey: 'mini-multilingual',
        isFastModel: () => true,
        local: (_n, req) => {
            if (req.skipVerify) return { success: false, code: 'TRANSCRIPTION_ERROR', error: 'transient' };
            return { success: true, text: 'Still intact.' };
        }
    });
    const id = live.begin({ engine: 'local', modelKey: 'mini-multilingual', target });
    for (let i = 0; i < 20; i++) {
        live.push(id, new Float32Array(BLOCK).fill(0.3), SPEECH);
        await settle();
    }
    const result = await live.end(id);
    assert.equal(result.success, true);
    assert.equal(result.degraded, null);
    assert.equal(result.text, 'Still intact.');
    assert.equal(calls.updates.some((u) => u.kind === 'degraded'), false);
});

test('text waits while the field lost focus and is typed once the field is back', async () => {
    const { live, calls, state } = makeRig();
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    await settle();
    state.focused = false;
    say(live, id);
    await settle();
    assert.deepEqual(calls.typed, ['Hello world']);
    assert.deepEqual(calls.updates.map((update) => update.kind), ['typed', 'held']);
    state.focused = true;
    const result = await live.end(id);
    assert.deepEqual(calls.typed, ['Hello world', ' hello world'], 'waiting text is typed at the end');
    assert.equal(result.heldChars, 0);
    assert.equal(calls.fallback.length, 0);
});

test('text that cannot be typed is delivered through the configured output action', async () => {
    const { live, calls, state } = makeRig();
    const id = live.begin({ engine: 'local', target });
    state.focused = false;
    say(live, id);
    const result = await live.end(id);
    assert.deepEqual(calls.typed, []);
    assert.deepEqual(calls.fallback, ['Hello world']);
    assert.equal(result.typed, false);
    assert.equal(result.heldChars, 11);
    assert.equal(result.success, true, 'recognized text still counts as a successful session');
});

test('focus returning mid-session types waiting text without waiting for the session to end', async () => {
    const { live, calls, state } = makeRig();
    const id = live.begin({ engine: 'local', target });
    state.focused = false;
    say(live, id);
    await settle();
    assert.deepEqual(calls.typed, []);
    assert.equal(calls.updates.at(-1).kind, 'held');
    state.focused = true;
    live.push(id, new Float32Array(BLOCK).fill(0.001), QUIET);
    assert.deepEqual(calls.typed, ['Hello world'], 'held text is typed as soon as focus is back');
    assert.equal(calls.updates.at(-1).kind, 'typed');
    const result = await live.end(id);
    assert.equal(result.typed, true);
    assert.equal(result.heldChars, 0);
    assert.equal(calls.fallback.length, 0);
});

test('stopping restores the locked field once and types the waiting text there', async () => {
    const { live, calls, state } = makeRig({ focusTargetFixes: true });
    const id = live.begin({ engine: 'local', target });
    state.focused = false;
    say(live, id);
    await settle();
    // Simulate the stop click briefly taking focus away from the field.
    const result = await live.end(id);
    assert.equal(calls.focusRestores, 1, 'the locked field is restored before finishing');
    assert.deepEqual(calls.typed, ['Hello world'], 'waiting text lands in the captured field');
    assert.deepEqual(calls.fallback, [], 'no separate autotype of a fragment is started');
    assert.deepEqual(calls.clipboard, ['Hello world']);
    assert.equal(result.typed, true);
    assert.equal(result.heldChars, 0);
});

test('a partially typed session never injects the missing fragment into another field', async () => {
    const { live, calls, state } = makeRig();
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    await settle();
    state.focused = false;
    say(live, id);
    await settle();
    assert.deepEqual(calls.typed, ['Hello world']);
    const result = await live.end(id);
    assert.deepEqual(calls.fallback, [], 'only the missing fragment would duplicate or misplace text');
    assert.deepEqual(calls.clipboard, ['Hello world hello world'], 'the whole transcript stays on the clipboard');
    assert.equal(result.success, true);
    assert.equal(result.typed, false, 'widget reports COPIED rather than claiming it was typed');
    assert.equal(result.heldChars, 12);
});

test('a partially typed session still copies full text when alwaysCopyToClipboard is off', async () => {
    const { live, calls, state } = makeRig({ alwaysCopyToClipboard: false });
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    await settle();
    state.focused = false;
    say(live, id);
    await settle();
    const result = await live.end(id);
    assert.deepEqual(calls.typed, ['Hello world']);
    assert.deepEqual(calls.fallback, []);
    assert.deepEqual(calls.clipboard, ['Hello world hello world'], 'held text is preserved on the clipboard even when alwaysCopyToClipboard is false');
    assert.equal(result.typed, false);
    assert.equal(result.heldChars, 12);
});

test('a failed phrase keeps its audio and one final pass recovers it', async () => {
    const { live, calls } = makeRig({
        local: (index) => (index === 2
            ? { success: false, code: 'NETWORK_ERROR', error: 'boom' }
            : { success: true, text: index === 3 ? 'Recovered tail' : 'Hello world' })
    });
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    say(live, id);
    say(live, id);
    await settle();
    const result = await live.end(id);
    assert.equal(calls.local.length, 3, 'no incremental attempt is made after a failure');
    assert.equal(result.success, true);
    assert.equal(result.text, 'Hello world recovered tail');
    assert.equal(result.degraded, 'NETWORK_ERROR');
    assert.ok(calls.updates.some((update) => update.kind === 'degraded' && update.code === 'NETWORK_ERROR'));
    assert.ok(calls.local[2].samples >= calls.local[1].samples, 'the final pass covers the failed phrase and everything after it');
});

test('cancel discards the session without typing, saving or delivering anything', async () => {
    let releaseDecode;
    const gate = new Promise((resolve) => { releaseDecode = resolve; });
    const { live, calls } = makeRig({
        local: async () => {
            await gate;
            return { success: true, text: 'Should not appear' };
        }
    });
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    await settle();
    const result = await live.end(id, { cancel: true });
    releaseDecode();
    await settle();
    assert.equal(result.cancelled, true);
    assert.deepEqual(calls.typed, [], 'nothing typed after cancel takes effect');
    assert.deepEqual(calls.clipboard, []);
    assert.equal(calls.history.length, 0);
    assert.equal(calls.unloaded, 1);
    assert.equal((await live.end(id)).code, 'NO_SESSION');
});

test('silent sessions report no speech and idle sessions end on their own', async () => {
    const { live, calls } = makeRig({ idleTimeoutMs: 30 });
    const id = live.begin({ engine: 'local', target });
    for (let i = 0; i < 20; i++) live.push(id, new Float32Array(BLOCK).fill(0.001), QUIET);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(calls.idle, 1, 'the watchdog fires when audio stops arriving');
    const result = await live.end(id);
    assert.deepEqual(result, { success: false, code: 'NO_SPEECH', error: 'No speech detected.' });
    assert.equal(calls.local.length, 0, 'silence is never sent to a recognizer');
});

test('cloud phrases are sent as WAV and quota use is bounded per session', async () => {
    const { live, calls } = makeRig({ maxGeminiChunks: 2 });
    const id = live.begin({ engine: 'gemini', target });
    for (let i = 0; i < 4; i++) say(live, id, 1, 18);
    await settle();
    assert.equal(calls.gemini.length, 2, 'incremental requests stop at the budget');
    assert.ok(calls.gemini.every((call) => call.mime === 'audio/wav' && call.bytes > 44));
    const result = await live.end(id);
    assert.equal(calls.gemini.length, 3, 'the remaining audio is sent in one final request');
    assert.ok(calls.gemini[2].bytes > calls.gemini[0].bytes * 1.5, 'the final request carries both remaining phrases together');
    assert.equal(result.text, 'Hola hola hola', 'two incremental results plus one combined final pass');
    assert.equal(result.phrases, 3);
    assert.equal(result.degraded, null);
    assert.equal(result.model, 'gemini-transcribe-1');
    assert.equal(calls.unloaded, 0, 'the offline model is untouched by cloud sessions');
});

test('a missing or password field never receives typed text', async () => {
    const { live, calls } = makeRig();
    const locked = { ...target, password: true };
    const id = live.begin({ engine: 'local', target: locked });
    say(live, id);
    await live.end(id);
    const none = live.begin({ engine: 'local', target: null });
    say(live, none);
    await live.end(none);
    assert.deepEqual(calls.typed, []);
    assert.equal(calls.fallback.length, 2);
});

test('Enter is pressed once after typed text when the setting asks for it', async () => {
    const { live, calls } = makeRig({ pressEnter: true });
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    say(live, id);
    await live.end(id);
    assert.equal(calls.enter, 1);
    assert.equal(joinPhrase('one', 'two'), 'one two');
    assert.equal(joinPhrase('one ', 'two'), 'one two');
    assert.equal(joinPhrase('', 'two'), 'two');
});

test('fallback live target still blocks password controls and tolerates null focus info', () => {
    const hwnd = {};
    const passwordTarget = createLiveTarget({
        getForegroundWindow: () => hwnd,
        windowAddress: () => 42n,
        getFocusInfo: () => ({ focusHwnd: {}, password: true }),
        isWindow: () => true,
        typeUnicodeText: () => { throw new Error('must never type into password field'); }
    });
    const fallback = passwordTarget.capture({ useForeground: false, fallbackHwnd: hwnd });
    assert.ok(fallback);
    assert.equal(passwordTarget.isFocused(fallback), false);
    assert.equal(passwordTarget.type(fallback, 'secret'), false);

    const nullFocusTarget = createLiveTarget({
        getForegroundWindow: () => hwnd,
        windowAddress: () => 42n,
        getFocusInfo: () => null,
        isWindow: () => true,
        typeUnicodeText: () => true
    });
    const captured = nullFocusTarget.capture({ useForeground: true, fallbackHwnd: hwnd });
    assert.ok(captured);
    assert.equal(captured.focusAddress, null);
});

test('concurrent end() calls share one finalization and never double-save or double-type', async () => {
    const { live, calls } = makeRig();
    const id = live.begin({ engine: 'local', target });
    say(live, id);
    const [a, b] = await Promise.all([live.end(id), live.end(id)]);
    assert.equal(a.success, true);
    assert.equal(b.success, true);
    assert.equal(a.text, b.text);
    assert.equal(calls.history.length, 1);
    assert.equal(calls.clipboard.length, 1);
    assert.equal(calls.fallback.length, 0);
});

test('local live dictation forwards the spoken language hint instead of uiLanguage', async () => {
    const { live, calls } = makeRig();
    const id = live.begin({ engine: 'local', modelKey: 'omni-multilingual', uiLanguage: 'en', hint: 'es', target });
    say(live, id);
    await live.end(id);
    assert.ok(calls.local.length >= 1);
    assert.ok(calls.local.every((call) => call.uiLanguage === 'es'));
});

test('getRollPolicy assigns commit to fast models (incl. Zipformer) and adaptive draft to bigger models', () => {
    const { getRollPolicy } = require('../stt/live-tuning');
    const { getModel } = require('../stt/model-registry');
    assert.equal(getModel('tiny-multilingual').fast, true);
    assert.equal(getRollPolicy(getModel('tiny-multilingual')).mode, 'commit');
    assert.equal(getRollPolicy(getModel('mini-multilingual')).mode, 'commit');
    const small = getRollPolicy(getModel('omni-multilingual'));
    assert.equal(small.mode, 'draft');
    assert.equal(small.rollIntervalMs, 900);
    const turbo = getRollPolicy(getModel('big-multilingual'));
    assert.equal(turbo.mode, 'draft');
    assert.equal(turbo.rollIntervalMs, 1400);
    assert.equal(turbo.rollThrottle, 3.0);
});

test('larger models emit caption-only draft previews without typing mid-phrase', async () => {
    const typed = [];
    const updates = [];
    let callCount = 0;
    const live = createLiveDictation({
        sttService: {
            prepareRecording: async () => {},
            scheduleIdleUnload: () => {},
            transcribe: async () => {
                callCount++;
                return { success: true, text: callCount === 1 ? 'Draft preview one' : 'Final clean sentence.' };
            }
        },
        geminiTranscriber: async () => ({ success: false }),
        typeInto: (_t, text) => { typed.push(text); return true; },
        isTargetFocused: () => true,
        deliverFallback: () => ({}),
        copyToClipboard: () => {},
        loadConfig: () => ({ silenceThreshold: 12, alwaysCopyToClipboard: true, outputMode: 'clipboard', ecoMode: true, localModelKey: 'omni-multilingual' }),
        onUpdate: (p) => updates.push(p),
        getRollPolicy: () => ({ mode: 'draft', rollIntervalMs: 100, minRollMs: 100, rollThrottle: 1.0 })
    });
    const id = live.begin({ engine: 'local', modelKey: 'omni-multilingual', uiLanguage: 'en', hint: 'en', target });
    // Push ~1 s of speech (enough for a draft preview, no pause yet).
    for (let i = 0; i < 12; i++) {
        live.push(id, new Float32Array(BLOCK).fill(0.3), SPEECH);
        await new Promise((r) => setImmediate(r));
    }
    await settle();
    assert.deepEqual(typed, [], 'draft preview must not type mid-phrase');
    assert.ok(updates.some((u) => u.kind === 'preview' && u.draft === 'Draft preview one'));

    // Now close the phrase and confirm final text is typed cleanly once.
    for (let i = 0; i < 18; i++) live.push(id, new Float32Array(BLOCK).fill(0.001), QUIET);
    const result = await live.end(id);
    assert.equal(result.success, true);
    assert.ok(result.rollCalls >= 1);
    assert.equal(result.text, 'Final clean sentence.');
    assert.equal(typed.join(''), 'Final clean sentence.');
});
