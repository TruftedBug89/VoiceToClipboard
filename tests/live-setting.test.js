const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setting() {
    const initial = Promise.withResolvers();
    const writes = [];
    const checkbox = { checked: true, addEventListener(name, fn) { this[name] = fn; } };
    let broadcast;
    const api = {
        on(name, fn) { if (name === 'settings-changed') broadcast = fn; },
        getSttConfig: () => initial.promise,
        setLiveDictation(enabled) {
            const deferred = Promise.withResolvers();
            writes.push({ enabled, ...deferred });
            return deferred.promise;
        }
    };
    const source = fs.readFileSync(path.join(__dirname, '../src/renderer/live-setting.js'), 'utf8');
    vm.runInNewContext(source, { window: { api }, document: { getElementById: () => checkbox } });
    return {
        checkbox, initial, writes, broadcast, api,
        change(value) { checkbox.checked = value; return checkbox.change(); }
    };
}

test('a late initial read cannot replace a newer tray update', async () => {
    const w = setting();
    w.broadcast({ liveDictation: false });
    w.initial.resolve({ liveDictation: true });
    await w.initial.promise;
    assert.equal(w.checkbox.checked, false);
});

test('older writes and broadcasts cannot undo rapid changes while the latest save is pending', async () => {
    const w = setting();
    const first = w.change(false);
    const second = w.change(true);
    w.broadcast({ liveDictation: false });
    assert.equal(w.checkbox.checked, true);
    const third = w.change(false);
    w.writes[2].resolve({ success: true, liveDictation: false });
    await third;
    w.writes[1].resolve({ success: true });
    w.writes[0].reject(new Error('late'));
    await Promise.all([first, second]);
    assert.deepEqual(w.writes.map(write => write.enabled), [false, true, false]);
    assert.equal(w.checkbox.checked, false);
});

test('a failed save restores the authoritative state, including simultaneous tray changes', async () => {
    const w = setting();
    w.api.getSttConfig = async () => ({ liveDictation: false });
    const first = w.change(false);
    w.broadcast({ liveDictation: false });
    w.writes[0].resolve({ success: false });
    await first;
    assert.equal(w.checkbox.checked, false);
    const second = w.change(true);
    w.writes[1].reject(new Error('unavailable'));
    await second;
    assert.equal(w.checkbox.checked, false);
    w.broadcast({ liveDictation: true });
    assert.equal(w.checkbox.checked, true);
});

// Exercise the actual handler with no Electron, native modules, credentials or file access.
function ipc() {
    const handlers = {};
    let saved = true;
    const calls = [];
    const sender = {};
    const widget = {};
    const updates = [];
    const session = {
        has: id => id === 1,
        end: async () => ({ success: true })
    };
    const stubs = {
        electron: { ipcMain: { handle(name, fn) { handlers[name] = fn; }, on() {} } },
        './windows': { mainWindow: { webContents: widget, isDestroyed: () => false },
            settingsWindow: { webContents: sender, isDestroyed: () => false },
            broadcastSettingsChanged: () => calls.push('broadcast') },
        './config-store': { saveConfig(data) { calls.push(data.liveDictation); return saved; },
            loadConfig: () => ({ liveDictation: calls[0] }) },
        './live-target': { createLiveTarget: () => ({}) },
        './live-dictation': { createLiveDictation: options => Object.assign(session, { idle: options.onIdle }) },
        '../../logger': { logger: { info() {}, error() {} } },
        '../../stt/error-sanitizer': { sanitizeErrorMessage: () => 'failed' },
        './refinement': { createRefiner: () => ({}) }
    };
    const source = fs.readFileSync(path.join(__dirname, '../src/main/live-ipc.js'), 'utf8');
    const module = { exports: {} };
    vm.runInNewContext(source, { module, require: name => stubs[name] || {} });
    widget.send = (name, payload) => updates.push(payload);
    module.exports.startLiveDictation({ hooks: { onSessionEnd() { calls.push('ended'); } } });
    return {
        calls, session, updates, fail() { saved = false; },
        stop: id => handlers['live-end']({ sender: widget }, id, false),
        invoke: (value, from = sender) => handlers['set-live-dictation']({ sender: from }, value)
    };
}

test('Live IPC rejects malformed and unauthorized writes and reports persistence failures', async () => {
    const w = ipc();
    assert.equal((await w.invoke(true, {})).success, false);
    assert.equal((await w.invoke('false')).success, false);
    assert.deepEqual(w.calls, []);
    assert.equal((await w.invoke(false)).success, true);
    w.fail();
    assert.equal((await w.invoke(true)).success, false);
    assert.deepEqual(w.calls, [false, 'broadcast', true]);
});

test('idle finalization failure releases the pill and notifies the waiting widget once', async () => {
    const w = ipc();
    const end = Promise.withResolvers();
    let attempts = 0;
    w.session.end = () => { ++attempts; return end.promise; };
    const idle = w.session.idle(1);
    const stop = w.stop(1);
    end.reject(new Error('fixture'));
    await idle;
    assert.equal((await stop).code, 'TRANSCRIPTION_ERROR');
    assert.equal(attempts, 1);
    assert.deepEqual(w.calls, ['ended']);
    assert.equal(w.updates.length, 1);
    assert.equal(w.updates[0].kind, 'ended');
    assert.equal(w.updates[0].result.code, 'TRANSCRIPTION_ERROR');
    assert.equal((await w.stop(9)).code, 'NO_SESSION');
    assert.deepEqual(w.calls, ['ended']);
});
