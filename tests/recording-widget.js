// Load the real renderer scripts in HTML order. All capture, timing and IPC stay in memory.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
    const classes = new Set();
    return {
        style: { setProperty() {} }, textContent: '', checked: true,
        classList: {
            contains: name => classes.has(name),
            add: (...names) => names.forEach(name => classes.add(name)),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            toggle(name, on) { if (on) classes.add(name); else classes.delete(name); }
        },
        addEventListener(name, fn) { this[name] = fn; }
    };
}

function widget(liveDictation = false) {
    const elements = new Map();
    function byId(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
    }
    const listeners = {};
    const timers = new Map();
    const calls = { streams: [], contexts: [], recorders: [], begins: [], ends: [], chunks: [], submissions: [], failed: 0 };
    const config = { liveDictation, sttEngine: 'local', modelAvailable: true, isDownloaded: true, playFinishSound: false };
    const api = {
        on(name, fn) { (listeners[name] ??= []).push(fn); },
        getSttConfig: async () => ({ ...config }),
        beginLiveDictation: async options => ({ ok: true, target: 'field', sessionId: calls.begins.push(options) }),
        endLiveDictation: async (id, cancel) => {
            calls.ends.push([id, cancel]);
            return { success: true, cancelled: cancel };
        },
        pushLiveAudio: (id, buffer) => calls.chunks.push([id, buffer.byteLength]),
        transcribeAudio: async req => { calls.submissions.push(req.engine); return { success: true }; },
        caretMicStartFailed() { calls.failed++; },
        prepareLocalRecording() {}, rendererLog() {}, widgetRaise() {}
    };
    const node = () => ({ connect() {}, disconnect() {} });
    class AudioContext {
        constructor() { calls.contexts.push(this); }
        state = 'running';
        sampleRate = 48000;
        createAnalyser() { return this.analyser = { ...node(), frequencyBinCount: 32 }; }
        createMediaStreamSource() { return node(); }
        createGain() { return { ...node(), gain: {} }; }
        createScriptProcessor() { return this.processor = { ...node(), onaudioprocess: null }; }
        async close() { this.state = 'closed'; }
    }
    class MediaRecorder {
        constructor() { calls.recorders.push(this); }
        start() { this.state = 'recording'; }
        stop() { this.state = 'inactive'; }
        emit() {
            this.ondataavailable?.({ data: new Blob(['sample']) });
            return this.onstop?.();
        }
    }
    function stream() {
        const track = { stops: 0, stop() { this.stops++; }, addEventListener(name, fn) { this[name] = fn; } };
        calls.streams.push(track);
        return { getTracks: () => [track] };
    }
    const audio = {
        getMicStream: async () => stream(), getRecorderMimeType: () => 'audio/webm',
        audioBlobTo16kHzFloat32: async blob => Float32Array.of(blob.size), triggerErrorState() {}
    };
    const VTC = {
        audio, settings: { currentSttConfig: { ...config }, openSettings() {}, applyAppearanceSnapshot() {}, checkApiKeyStatus() {} },
        vad: { stopSettingsMicPreview() {} }, i18n: { tr: s => s, t: k => k }
    };
    const window = { VTC, api, AudioContext };
    const context = vm.createContext({
        window, Blob, MediaRecorder, performance, document: {
            body: element(), getElementById: byId, readyState: 'loading', addEventListener() {}
        },
        setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout: fn => timers.delete(fn),
        setInterval: fn => fn, clearInterval() {}
    });
    function load(file) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    }
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    for (const [, file] of html.matchAll(/<script src="(src\/renderer\/(?:recording[^"]*|live[^"]*|silence-watchdog)\.js|renderer\.js)"/g)) load(file);
    function emit(name, data) { return Promise.all(listeners[name].map(fn => fn(data))); }
    return {
        api, audio, config, calls, context, window, stream, byId, emit, recording: VTC.recording,
        toggle(enabled) { config.liveDictation = enabled; return emit('settings-changed', { ...config }); },
        fire(delay) { for (const [fn, ms] of [...timers]) if (ms === delay) { timers.delete(fn); fn(); } }
    };
}

module.exports = { widget, tick: () => new Promise(resolve => setImmediate(resolve)) };
