const test = require('node:test');
const assert = require('node:assert/strict');
const { widget, tick } = require('./recording-widget');

test('choose the persisted mode even before boot or the settings broadcast completes', async () => {
    const w = widget(false);
    w.window.VTC.settings.currentSttConfig = null;
    await w.recording.startRecording();
    assert.equal(w.calls.begins.length, 0);
    assert.equal(w.calls.recorders.length, 1);
    w.recording.cancelRecording();
    w.config.liveDictation = true;
    await w.recording.startRecording();
    assert.equal(w.calls.begins.length, 1);
});

for (const live of [false, true]) {
    test('only one owner during microphone startup and active capture, live=' + live, async () => {
        const w = widget(live);
        const mic = Promise.withResolvers();
        w.audio.getMicStream = () => mic.promise;
        const start = w.recording.startRecording();
        await tick();
        assert.equal(w.recording.isStartingRecording, true);
        await w.toggle(!live);
        const duplicate = w.recording.startRecording();
        mic.resolve(w.stream());
        await Promise.all([start, duplicate]);
        await w.recording.startRecording();
        assert.equal(w.calls.contexts.length, 1);
        assert.equal(w.calls.begins.length, Number(live));
        assert.equal(w.calls.recorders.length, Number(!live));
        await w.recording.stopRecording();
        if (!live) await w.calls.recorders[0].emit();
        await tick();
        assert.deepEqual(w.calls.ends, live ? [[1, false]] : []);
        assert.equal(w.calls.submissions.length, Number(!live));
        await w.recording.startRecording();
        assert.equal(w.calls.contexts.length, 2);
        assert.equal(w.calls.begins.length, 1);
        assert.equal(w.calls.recorders.length, 1);
    });

    test('hotkey during startup stops late microphone acquisition, live=' + live, async () => {
        const w = widget(live);
        const mic = Promise.withResolvers();
        w.audio.getMicStream = () => mic.promise;
        await w.emit('toggle-recording');
        await tick();
        await w.toggle(!live);
        await w.emit('toggle-recording');
        mic.resolve(w.stream());
        await tick();
        assert.equal(w.recording.isRecording, false);
        assert.equal(w.calls.streams[0].stops, 1);
        assert.equal(w.calls.recorders.length, 0);
        assert.equal(w.calls.ends.length, w.calls.begins.length);
        assert.ok(w.calls.ends.every(([, cancel]) => cancel));
    });
}

test('late classic callbacks cannot release the next recorder or consume its data', async () => {
    const w = widget();
    await w.recording.startRecording();
    const previous = w.calls.recorders[0];
    const lateStop = previous.onstop;
    w.recording.cancelRecording();
    await w.recording.startRecording();
    const current = w.calls.recorders[1];
    current.ondataavailable({ data: new Blob(['audio']) });
    await lateStop();
    assert.equal(w.calls.contexts[1].state, 'running');
    assert.equal(w.recording.analyser, w.calls.contexts[1].analyser);
    w.recording.stopRecording();
    await current.onstop();
    await tick();
    assert.deepEqual(w.calls.submissions, ['local']);
    assert.equal(w.recording.lastAudio.blob.size, 5);
});

test('classic retry and old badge timers cannot interfere with Live or a later classic take', async () => {
    const w = widget();
    await w.recording.startRecording();
    w.recording.stopRecording();
    await w.calls.recorders[0].emit();
    await tick();
    assert.ok(w.recording.lastAudio);
    await w.toggle(true);
    await w.recording.startRecording();
    assert.equal(w.recording.analyser, w.calls.contexts[1].analyser);
    await w.recording.retranscribeLast();
    assert.equal(w.calls.submissions.length, 1);
    assert.equal(w.byId('retranscribe-btn').style.display, 'none');
    w.fire(1600);
    assert.ok(w.byId('status-badge').classList.contains('visible'));
    await w.recording.stopRecording();
    await tick();
    await w.toggle(false);
    await w.recording.startRecording();
    w.fire(1600);
    assert.ok(w.byId('status-badge').classList.contains('visible'));
    assert.equal(w.byId('status-text').textContent, 'REC');
    assert.equal(w.recording.analyser, w.calls.contexts[2].analyser);
});

test('Live setup failure releases partially constructed audio and its main session', async () => {
    const w = widget(true);
    w.window.AudioContext.prototype.createScriptProcessor = () => { throw new Error('test'); };
    await w.recording.startRecording();
    await tick();
    assert.equal(w.calls.streams[0].stops, 1);
    assert.equal(w.calls.contexts[0].state, 'closed');
    assert.deepEqual(w.calls.ends, [[1, true]]);
    assert.equal(w.recording.isRecording, false);
    await w.toggle(false);
    await w.recording.startRecording();
    assert.equal(w.calls.recorders.length, 1);
});

test('caret cannot start or cancel a parallel classic recording', async () => {
    const w = widget();
    await w.recording.startRecording();
    await w.emit('caret-dictation', { action: 'start' });
    await tick();
    await w.emit('caret-dictation', { action: 'cancel' });
    assert.equal(w.calls.failed, 1);
    assert.equal(w.calls.begins.length, 0);
    assert.equal(w.recording.isRecording, true);
});

test('settings broadcast during the initial read wins, and a stopped read cannot restart capture', async () => {
    const w = widget(true);
    const initial = Promise.withResolvers();
    const stale = { ...w.config };
    w.api.getSttConfig = () => initial.promise;
    const first = w.recording.startRecording();
    await w.recording.cancelRecording();
    const second = w.recording.startRecording();
    await w.toggle(false);
    initial.resolve(stale);
    await Promise.all([first, second]);
    assert.equal(w.calls.begins.length, 0);
    assert.equal(w.calls.recorders.length, 1);
    assert.equal(w.window.VTC.settings.currentSttConfig.liveDictation, false);
});

test('repeated switches, stops and cancellations leave exactly one active microphone', async () => {
    const w = widget();
    for (let i = 0; i < 12; ++i) {
        const live = i % 2 === 0;
        const cancel = i % 3 === 0;
        await w.toggle(live);
        await w.recording.startRecording();
        await w.toggle(!live);
        assert.equal(w.window.VTC.live.isActive, live);
        assert.equal(w.calls.streams.filter(track => !track.stops).length, 1);
        if (cancel) await w.recording.cancelRecording();
        else await w.recording.stopRecording();
        if (!live) await w.calls.recorders.at(-1).emit();
        assert.equal(w.recording.isBusy, false);
        assert.ok(w.calls.streams.every(track => track.stops === 1));
        assert.ok(w.calls.contexts.every(ctx => ctx.state === 'closed'));
        assert.equal(w.recording.analyser, null);
    }
    assert.equal(w.calls.ends.length, 6);
    assert.equal(w.calls.ends.filter(([, cancel]) => cancel).length, 2);
    assert.equal(w.calls.submissions.length, 4);
});

test('classic submission and retry block Live starts until settled, then release the owner', async () => {
    const w = widget();
    const submission = Promise.withResolvers();
    w.api.transcribeAudio = () => submission.promise;
    await w.recording.startRecording();
    w.recording.stopRecording();
    const finish = w.calls.recorders[0].emit();
    await w.toggle(true);
    await w.recording.startRecording();
    assert.equal(w.calls.begins.length, 0);
    submission.resolve({ success: false, code: 'TRANSCRIPTION_ERROR' });
    await finish;
    const retry = Promise.withResolvers();
    w.api.transcribeAudio = () => retry.promise;
    const resubmit = w.recording.retranscribeLast();
    await w.recording.startRecording();
    assert.equal(w.calls.begins.length, 0);
    retry.resolve({ success: true });
    await resubmit;
    await w.recording.startRecording();
    assert.equal(w.calls.begins.length, 1);
    assert.equal(w.recording.lastAudio, null);
});
