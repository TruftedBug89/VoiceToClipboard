// tests/live-dictation.test.js
// Live session orchestration with fake recognizers: ordered typing, held text, final pass, cancel.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createLiveDictation, joinPhrase } = require('../src/main/live-dictation');
const { createLiveTarget } = require('../src/main/live-target');

const RATE = 16000;
const BLOCK = 1360;
const SPEECH = 45;
const QUIET = 3;

function makeRig(overrides = {}) {
    const calls = { typed: [], fallback: [], clipboard: [], updates: [], history: [], local: [], gemini: [], enter: 0, unloaded: 0, idle: 0 };
    const state = { focused: true };
    const deps = {
        sttService: {
            prepareRecording: async () => {},
            unloadAll: async () => { calls.unloaded++; },
            transcribe: async (request) => {
                calls.local.push({ samples: request.pcm.length, deliver: request.deliver, ecoMode: request.ecoMode });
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
        deliverFallback: (text) => { calls.fallback.push(text); return {}; },
        copyToClipboard: (text) => calls.clipboard.push(text),
        loadConfig: () => ({ silenceThreshold: 12, alwaysCopyToClipboard: true, outputMode: 'clipboard', pressEnter: overrides.pressEnter === true, saveRecordings: false, ecoMode: true, localModelKey: 'mini-multilingual' }),
        onUpdate: (payload) => calls.updates.push(payload),
        onIdle: () => { calls.idle++; },
        appendHistory: async (...args) => { calls.history.push(args); },
        pressEnter: () => { calls.enter++; },
        maxGeminiChunks: overrides.maxGeminiChunks,
        idleTimeoutMs: overrides.idleTimeoutMs
    };
    const live = createLiveDictation(deps);
    return { live, calls, state };
}

// Pushes `seconds` of speech followed by enough silence to close the phrase.
function say(live, sessionId, seconds = 1, pauseBlocks = 9) {
    for (let i = 0; i < Math.ceil(seconds * RATE / BLOCK); i++) live.push(sessionId, new Float32Array(BLOCK).fill(0.3), SPEECH);
    for (let i = 0; i < pauseBlocks; i++) live.push(sessionId, new Float32Array(BLOCK).fill(0.001), QUIET);
}

async function settle() {
    // Each queued phrase resolves over several microtask ticks.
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
    const id = live.begin({ engine: 'local', modelKey: 'mini-multilingual', target });
    assert.equal(live.has(id), true);
    say(live, id);
    say(live, id, 2);
    await settle();
    assert.deepEqual(calls.typed, ['Hello world', ' Hello world']);
    assert.equal(calls.fallback.length, 0, 'focused text is never sent through the fallback');
    const result = await live.end(id);
    assert.equal(result.success, true);
    assert.equal(result.text, 'Hello world Hello world');
    assert.equal(result.typed, true);
    assert.equal(result.typedChars, 23);
    assert.equal(result.heldChars, 0);
    assert.equal(result.phrases, 2);
    assert.deepEqual(calls.clipboard, ['Hello world Hello world']);
    assert.equal(calls.history.length, 1);
    assert.equal(calls.history[0][0].text, 'Hello world Hello world');
    assert.equal(calls.history[0][1].engine, 'local');
    assert.equal(calls.unloaded, 1, 'eco mode releases the model when the session ends');
    assert.ok(calls.local.every((call) => call.deliver === false && call.ecoMode === false), 'phrases keep the model warm and skip default routing');
    assert.deepEqual(calls.updates.map((update) => update.kind), ['typed', 'typed']);
    assert.equal(live.has(id), false);
    assert.equal(live.push(id, new Float32Array(BLOCK), SPEECH), false, 'audio after the end is refused');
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
    assert.deepEqual(calls.typed, ['Hello world', ' Hello world'], 'waiting text is typed at the end');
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
    assert.equal(result.text, 'Hello world Recovered tail');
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
    // Gemini waits 900 ms of silence (11 blocks at 85 ms each) to close a phrase.
    for (let i = 0; i < 4; i++) say(live, id, 1, 11);
    await settle();
    assert.equal(calls.gemini.length, 2, 'incremental requests stop at the budget');
    assert.ok(calls.gemini.every((call) => call.mime === 'audio/wav' && call.bytes > 44));
    const result = await live.end(id);
    assert.equal(calls.gemini.length, 3, 'the remaining audio is sent in one final request');
    assert.ok(calls.gemini[2].bytes > calls.gemini[0].bytes * 1.5, 'the final request carries both remaining phrases together');
    assert.equal(result.text, 'Hola Hola Hola', 'two incremental results plus one combined final pass');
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
