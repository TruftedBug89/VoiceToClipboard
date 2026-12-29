const test = require('node:test');
const assert = require('node:assert/strict');
const { widget, tick } = require('./recording-widget');

function feed(processor) {
    const buffer = { getChannelData: () => new Float32Array(480) };
    processor.onaudioprocess({ inputBuffer: buffer, outputBuffer: buffer });
}

function installWorklet(w, addModule = async () => {}) {
    const port = { requests: [], postMessage(value) { this.requests.push(value); } };
    w.window.AudioContext.prototype.audioWorklet = { addModule };
    w.context.AudioWorkletNode = class {
        port = port;
        connect() {}
        disconnect() {}
    };
    return port;
}

for (const cancel of [false, true]) {
    test('late Live begin after audio started, cancel=' + cancel, async () => {
        const w = widget(true);
        const begin = Promise.withResolvers();
        w.api.beginLiveDictation = () => begin.promise;
        const start = w.recording.startRecording();
        await tick();
        const processor = w.calls.contexts[0].processor;
        feed(processor);
        assert.equal(w.calls.chunks.length, 0);
        const stop = cancel ? w.recording.cancelRecording() : w.recording.stopRecording();
        await tick();
        assert.equal(w.calls.streams[0].stops, 1);
        assert.equal(processor.onaudioprocess, null);
        await w.toggle(false);
        await w.recording.startRecording();
        assert.equal(w.calls.recorders.length, 0);
        begin.resolve({ ok: true, sessionId: 7 });
        await Promise.all([start, stop]);
        assert.deepEqual(w.calls.ends, [[7, cancel]]);
        assert.equal(w.calls.chunks.length, Number(!cancel));
        await w.recording.startRecording();
        assert.equal(w.calls.recorders.length, 1);
    });
}

test('rejected Live begin releases a late mic without disturbing the new classic recorder', async () => {
    const w = widget(true);
    const mic = Promise.withResolvers();
    w.audio.getMicStream = () => mic.promise;
    w.api.beginLiveDictation = async () => ({ ok: false, code: 'BUSY' });
    const first = w.recording.startRecording();
    await tick();
    assert.equal(w.recording.isBusy, false);
    await w.toggle(false);
    w.audio.getMicStream = async () => w.stream();
    await w.recording.startRecording();
    mic.resolve(w.stream());
    await first;
    await tick();
    assert.deepEqual(w.calls.streams.map(track => track.stops), [0, 1]);
    assert.equal(w.calls.contexts.length, 1);
    assert.equal(w.recording.isRecording, true);
    assert.equal(w.byId('status-text').textContent, 'REC');
});

test('stop flushes worklet tail before end and holds the owner through finalization', async () => {
    const w = widget(true);
    const port = installWorklet(w);
    const end = Promise.withResolvers();
    w.api.endLiveDictation = (id, cancel) => {
        w.calls.ends.push([id, cancel, w.calls.chunks.length]);
        return end.promise;
    };
    await w.recording.startRecording();
    const message = port.onmessage;
    const stop = w.recording.stopRecording();
    await w.recording.stopRecording();
    assert.deepEqual(port.requests, ['flush']);
    message({ data: { type: 'chunk', samples: new Float32Array(480) } });
    message({ data: { type: 'flushed' } });
    await tick();
    assert.deepEqual(w.calls.ends, [[1, false, 1]]);
    assert.equal(port.onmessage, null);
    await w.toggle(false);
    await w.recording.startRecording();
    assert.equal(w.calls.recorders.length, 0);
    end.reject(new Error('disconnected'));
    await stop;
    await w.recording.startRecording();
    message({ data: { type: 'chunk', samples: new Float32Array(480) } });
    assert.equal(w.calls.chunks.length, 1);
    assert.equal(w.calls.recorders.length, 1);
});

test('idle end during worklet flush settles once, stale captions and late stop have no effect', async () => {
    const w = widget(true);
    installWorklet(w);
    await w.recording.startRecording();
    const stop = w.recording.stopRecording();
    await w.emit('live-update', { sessionId: 1, kind: 'ended', result: { success: true } });
    await stop;
    assert.equal(w.calls.ends.length, 0);
    assert.equal(w.calls.streams[0].stops, 1);
    await w.toggle(false);
    await w.recording.startRecording();
    await w.emit('live-update', { sessionId: 1, kind: 'preview', draft: 'stale' });
    assert.equal(w.byId('status-text').textContent, 'REC');
});

test('cancellation while loading a worklet releases the stream and ignores late setup', async () => {
    const w = widget(true);
    const load = Promise.withResolvers();
    const port = installWorklet(w, () => load.promise);
    const start = w.recording.startRecording();
    await tick();
    await w.recording.cancelRecording();
    assert.equal(w.calls.streams[0].stops, 1);
    assert.equal(w.calls.contexts[0].state, 'closed');
    await w.toggle(false);
    await w.recording.startRecording();
    load.resolve();
    await start;
    assert.equal(port.onmessage, undefined);
    assert.equal(w.calls.contexts[1].state, 'running');
    assert.deepEqual(w.calls.ends, [[1, true]]);
});

test('unplugging a live mic finalizes once and allows immediate reuse', async () => {
    const w = widget(true);
    await w.recording.startRecording();
    w.calls.streams[0].ended();
    await tick();
    await w.recording.startRecording();
    w.calls.streams[0].ended();
    await tick();
    assert.deepEqual(w.calls.ends, [[1, false]]);
    assert.equal(w.recording.isRecording, true);
});
