// Live audio transport. Each begin owns one worklet, a pending PCM queue and one main session.
// The shared recorder owns the microphone, analyser, context, watchdog and lifecycle.
window.VTC = window.VTC || {};

(function () {
    const WORKLET_CHUNK_FRAMES = 1280; // ~27 ms at 48 kHz
    const FALLBACK_BLOCK_FRAMES = 2048; // ~43 ms at 48 kHz
    const TARGET_RATE = 16000;
    const FLUSH_WAIT_MS = 35;
    let active = null;

    // Begin in parallel with microphone acquisition so the main process can lock focus immediately.
    function begin(config, caretTarget, onIdle) {
        const capture = {
            pending: [], level: 0, target: 'none', sessionId: null, released: false, onIdle
        };
        capture.ready = window.api.beginLiveDictation({
            engine: config.sttEngine,
            uiLanguage: window.VTC.i18n?.uiLang || 'en',
            caretTarget
        }).then(result => {
            if (!result?.ok) throw Object.assign(new Error('Live start failed'), { code: result?.code || 'ERROR' });
            capture.sessionId = result.sessionId;
            capture.target = result.target;
            if (!capture.released) sendPending(capture);
            return result;
        });
        active = capture;
        return capture;
    }

    function pushRawBlock(capture, input) {
        if (capture.released || !input?.length) return;
        const samples = capture.downsample.push(input);
        if (!samples.length) return;
        if (capture.sessionId) window.api.pushLiveAudio(capture.sessionId, samples.buffer, capture.level);
        else capture.pending.push({ samples, level: capture.level });
    }

    function sendPending(capture) {
        for (const { samples, level } of capture.pending) {
            window.api.pushLiveAudio(capture.sessionId, samples.buffer, level);
        }
        capture.pending = [];
    }

    async function open(capture, ctx, source) {
        const silence = capture.silence = ctx.createGain();
        silence.gain.value = 0;
        capture.downsample = window.VTC.liveDownsampler.createDownsampler(ctx.sampleRate, TARGET_RATE);
        if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
            let worklet;
            try {
                await ctx.audioWorklet.addModule('src/renderer/live-worklet.js');
                if (capture.released) return;
                worklet = new AudioWorkletNode(ctx, 'live-capture-processor', {
                    numberOfInputs: 1,
                    numberOfOutputs: 1,
                    channelCount: 1,
                    processorOptions: { chunkFrames: WORKLET_CHUNK_FRAMES }
                });
                worklet.port.onmessage = (event) => {
                    const msg = event.data;
                    if (msg?.type === 'chunk' && msg.samples) pushRawBlock(capture, msg.samples);
                    else if (msg?.type === 'flushed' && capture.flushResolve) {
                        const done = capture.flushResolve;
                        capture.flushResolve = null;
                        done();
                    }
                };
                source.connect(worklet);
                worklet.connect(silence);
                silence.connect(ctx.destination);
                capture.workletNode = worklet;
                capture.node = worklet;
                return;
            } catch {
                if (worklet) {
                    worklet.port.onmessage = null;
                    try { source.disconnect(worklet); worklet.disconnect(); } catch {}
                }
                if (capture.released) return;
                window.VTC.recording.log('[render] live AudioWorklet unavailable, using fallback');
            }
        }

        const processor = capture.node = ctx.createScriptProcessor(FALLBACK_BLOCK_FRAMES, 1, 1);
        processor.onaudioprocess = (event) => {
            event.outputBuffer.getChannelData(0).fill(0);
            pushRawBlock(capture, event.inputBuffer.getChannelData(0));
        };
        source.connect(processor);
        processor.connect(silence);
        silence.connect(ctx.destination);
    }

    function release(capture) {
        if (capture.released) return;
        capture.released = true;
        capture.flushResolve?.();
        if (capture.workletNode) capture.workletNode.port.onmessage = null;
        if (capture.node && 'onaudioprocess' in capture.node) capture.node.onaudioprocess = null;
        try { capture.node?.disconnect(); capture.silence?.disconnect(); } catch {}
    }

    async function flushWorkletTail(capture) {
        if (!capture.workletNode) return;
        await new Promise((resolve) => {
            const timer = setTimeout(() => {
                if (capture.flushResolve) { capture.flushResolve = null; resolve(); }
            }, FLUSH_WAIT_MS);
            capture.flushResolve = () => { clearTimeout(timer); resolve(); };
            try { capture.workletNode.port.postMessage('flush'); }
            catch { clearTimeout(timer); capture.flushResolve = null; resolve(); }
        });
    }

    // An early cancel still owns the eventual main session. Never send queued audio on cancel.
    async function end(capture, cancel) {
        try {
            await capture.ready;
            if (active !== capture) return;
            if (!cancel) sendPending(capture);
            return await window.api.endLiveDictation(capture.sessionId, cancel);
        } catch {
            return { success: false, code: 'TRANSCRIPTION_ERROR' };
        } finally {
            if (active === capture) active = null;
        }
    }

    window.api?.on('live-update', payload => {
        if (!active?.sessionId || payload?.sessionId !== active.sessionId) return;
        if (payload.kind === 'ended') {
            const capture = active;
            active = null;
            capture.onIdle(payload.result);
        } else if (!active.released || payload.kind === 'refining') {
            window.VTC.recordingStatus.updateLive(payload, active.target);
        }
    });

    window.VTC.live = {
        begin, open, release, flushWorkletTail, end,
        handlesStart: (config = window.VTC.settings?.currentSttConfig) => config?.liveDictation !== false,
        startRecording: options => window.VTC.recording.startRecording(options),
        stopRecording: () => active && window.VTC.recording.stopRecording(),
        cancelRecording: () => active && window.VTC.recording.cancelRecording(),
        formatCaptionParts: window.VTC.recordingStatus.formatCaptionParts,
        get isActive() { return !!active && !active.released; },
        get isDraining() { return !!active?.released; },
        get analyser() { return active ? window.VTC.recording.analyser : null; }
    };
})();
