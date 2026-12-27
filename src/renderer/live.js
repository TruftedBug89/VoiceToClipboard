// src/renderer/live.js
// Live dictation in the widget: microphone audio is captured off the main thread via AudioWorklet
// (with ScriptProcessorNode fallback) and streamed to the main process, which runs rolling
// LocalAgreement previews and types stabilized words into the focused text field.

window.VTC = window.VTC || {};

(function () {
    const WORKLET_CHUNK_FRAMES = 1280; // ~27 ms at 48 kHz
    const FALLBACK_BLOCK_FRAMES = 2048; // ~43 ms at 48 kHz
    const TARGET_RATE = 16000;
    const VAD_INTERVAL_MS = 40;
    const MAX_CAPTION_CHARS = 78;
    const FLUSH_WAIT_MS = 35;

    const micBtn = document.getElementById('mic-button');
    const micContainer = document.getElementById('mic-container');
    const statusBadge = document.getElementById('status-badge');
    const statusText = document.getElementById('status-text');
    const statusNew = document.getElementById('status-new');
    const statusDraft = document.getElementById('status-draft');
    let lastRenderedCommitted = '';

    // The active capture, a session that is starting, and a session waiting for its final pass.
    let session = null;
    let starting = false;
    let draining = false;
    let hideTimer = null;

    const log = (message) => window.VTC?.recording?.log?.(message);
    const label = (key, fallback) => window.VTC?.i18n?.t(key, null, fallback) || fallback;
    // Fixed status phrases are translated; dictated words never pass through here.
    const statusLabel = (text) => (window.VTC?.i18n?.tr ? window.VTC.i18n.tr(text) : text);

    // Dictated words must reach the badge verbatim, so this bypasses the status translator.
    function showBadge(mode, text) {
        lastRenderedCommitted = '';
        if (statusNew) { statusNew.textContent = ''; statusNew.classList.remove('pop'); }
        if (statusDraft) statusDraft.textContent = '';
        if (statusText && statusText.textContent !== text) statusText.textContent = text;
        if (!statusBadge) return;
        statusBadge.style.setProperty('--mic-level', '0');
        statusBadge.classList.remove('busy', 'done', 'dim', 'err', 'caption');
        if (mode) statusBadge.classList.add(mode);
        statusBadge.classList.add('visible');
    }

    function splitFreshTail(prev, next) {
        if (!prev || !next.startsWith(prev) || next.length <= prev.length) {
            return { stable: next, fresh: '' };
        }
        return { stable: prev.trimEnd(), fresh: next.slice(prev.length).trimStart() };
    }

    function showCaption(mode, committed, draft) {
        const parts = formatCaptionParts(committed, draft, MAX_CAPTION_CHARS);
        if (!parts.committed && !parts.draft) return;
        const { stable, fresh } = splitFreshTail(lastRenderedCommitted, parts.committed);
        lastRenderedCommitted = parts.committed;
        if (statusText && statusText.textContent !== stable) statusText.textContent = stable;
        if (statusNew) {
            if (fresh) {
                statusNew.textContent = fresh;
                statusNew.classList.remove('pop');
                void statusNew.offsetWidth;
                statusNew.classList.add('pop');
            } else if (statusNew.textContent) {
                statusNew.textContent = '';
                statusNew.classList.remove('pop');
            }
        }
        if (statusDraft && statusDraft.textContent !== parts.draft) statusDraft.textContent = parts.draft;
        if (!statusBadge) return;
        statusBadge.classList.remove('busy', 'done', 'dim', 'err');
        if (mode) statusBadge.classList.add(mode);
        statusBadge.classList.add('caption', 'visible');
    }

    function scheduleHide(delay) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (!session) window.VTC?.recording?.hideStatus();
        }, delay);
    }

    // Trims from the left on a word boundary so the newest words always fit cleanly inside the pill.
    function wordTail(text, maxChars) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (clean.length <= maxChars) return clean;
        const raw = clean.slice(-maxChars);
        // Only drop a partial leading word if plenty of readable words remain after the space.
        const firstSpace = raw.indexOf(' ');
        const trimmed = (firstSpace !== -1 && raw.length - firstSpace - 1 >= Math.min(12, maxChars * 0.45))
            ? raw.slice(firstSpace + 1)
            : raw;
        return '…' + trimmed;
    }

    function formatCaptionParts(committed, draft, maxChars = MAX_CAPTION_CHARS) {
        const c = String(committed || '').replace(/\s+/g, ' ').trim();
        const d = String(draft || '').replace(/\s+/g, ' ').trim();
        if (!c && !d) return { committed: '', draft: '' };
        const total = c.length + (c && d ? 1 : 0) + d.length;
        if (total <= maxChars) return { committed: c, draft: d };
        if (d.length >= maxChars) return { committed: '', draft: wordTail(d, maxChars) };
        const budget = maxChars - d.length - (d ? 1 : 0);
        if (budget < 8) return { committed: '', draft: d };
        return { committed: wordTail(c, budget), draft: d };
    }

    function waitingLabel() {
        return session?.target === 'field' ? label('status.LIVE_CLICK_FIELD', 'CLICK YOUR TEXT FIELD')
            : label('status.LIVE_NO_FIELD', 'NO TEXT FIELD');
    }

    function setRecordingUi(active) {
        document.body.classList.toggle('is-recording', active);
        micBtn?.classList.toggle('recording', active);
        micContainer?.classList.toggle('recording', active);
        window.VTC?.interaction?.refreshMouseIgnore();
        if (active) window.VTC?.visualizer?.startVisualizer();
        else window.VTC?.visualizer?.stopVisualizer();
    }

    function pushRawBlock(capture, input) {
        if (session !== capture || !input || !input.length) return;
        const downsampled = capture.downsample.push(input);
        if (!downsampled.length) return;
        capture.pending.push(downsampled);
        sendPending(capture);
    }

    async function openCapture(stream) {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);
        const silence = ctx.createGain();
        silence.gain.value = 0;

        const capture = {
            stream, ctx, source, analyser, silence, node: null, workletNode: null, flushResolve: null,
            downsample: window.VTC.liveDownsampler.createDownsampler(ctx.sampleRate, TARGET_RATE),
            watchdog: window.VTC.silenceWatchdog.createSilenceWatchdog({
                onAutoStop: () => stopRecording(),
                onDeadMic: (volume) => log(`[render] live watchdog: no speech armed after 8s (level=${volume.toFixed(1)})`)
            }),
            pending: [], meter: null, level: 0, sessionId: 0, target: 'none', startedAt: Date.now()
        };

        let usingWorklet = false;
        if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
            try {
                await ctx.audioWorklet.addModule('src/renderer/live-worklet.js');
                const worklet = new AudioWorkletNode(ctx, 'live-capture-processor', {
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
                usingWorklet = true;
            } catch (error) {
                log(`[render] live AudioWorklet unavailable, using fallback: ${String(error?.message || error).slice(0, 120)}`);
            }
        }

        if (!usingWorklet) {
            const processor = ctx.createScriptProcessor(FALLBACK_BLOCK_FRAMES, 1, 1);
            processor.onaudioprocess = (event) => {
                event.outputBuffer.getChannelData(0).fill(0);
                pushRawBlock(capture, event.inputBuffer.getChannelData(0));
            };
            source.connect(processor);
            processor.connect(silence);
            silence.connect(ctx.destination);
            capture.node = processor;
        }

        capture.vadTimer = setInterval(() => sampleVolume(capture), VAD_INTERVAL_MS);
        return capture;
    }

    function releaseCapture(capture) {
        clearInterval(capture.vadTimer);
        if (capture.workletNode) {
            capture.workletNode.port.onmessage = null;
        }
        if (capture.node && 'onaudioprocess' in capture.node) {
            capture.node.onaudioprocess = null;
        }
        try { capture.node?.disconnect(); capture.silence.disconnect(); capture.source.disconnect(); } catch (e) {}
        try { capture.ctx.close(); } catch (e) {}
        capture.stream.getTracks().forEach((track) => track.stop());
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

    // Blocks stay queued until the main process has created the session for them.
    function sendPending(capture) {
        if (!capture.sessionId || session !== capture) return;
        for (const block of capture.pending) window.api?.pushLiveAudio(capture.sessionId, block.buffer, capture.level);
        capture.pending = [];
    }

    // Same meter math as the classic recorder. The main process segments phrases on this volume.
    function sampleVolume(capture) {
        if (!capture.analyser || session !== capture) return;
        const vad = window.VTC?.vad;
        if (!vad) return;
        capture.meter = capture.meter || new Uint8Array(capture.analyser.frequencyBinCount);
        capture.analyser.getByteFrequencyData(capture.meter);
        const smoothed = (vad.smoothedSpeechVolume || 0) * 0.65 + vad.calculateSpeechVolume(capture.meter) * 0.35;
        vad.smoothedSpeechVolume = smoothed;
        capture.level = smoothed;
        if (statusBadge && statusBadge.classList.contains('caption')) {
            const norm = Math.min(1, Math.max(0, (smoothed - 6) / 56));
            statusBadge.style.setProperty('--mic-level', norm.toFixed(2));
        }
        const config = window.VTC?.settings?.currentSttConfig || {};
        capture.watchdog.feed({
            volume: smoothed,
            threshold: typeof config.silenceThreshold === 'number' ? config.silenceThreshold : 12,
            autoStop: config.autoStopEnabled === true,
            autoStopSeconds: config.autoStopSeconds || 3.5,
            elapsedMs: Date.now() - capture.startedAt
        });
        sendPending(capture);
    }

    // Returns a status label when dictation cannot start, or an empty string when it can.
    async function preflight(config) {
        if (!config) return 'ERROR';
        if (config.sttEngine === 'gemini') {
            return (await window.api?.getApiKeyStatus())?.hasKey ? '' : 'NO API KEY';
        }
        if (!config.modelAvailable) return 'MODEL UNAVAILABLE';
        return config.isDownloaded ? '' : 'MODEL NOT DOWNLOADED';
    }

    async function startRecording(options = {}) {
        if (session || starting || draining || micBtn?.classList.contains('transcribing')) return;
        starting = true;
        try {
            const config = await window.api?.getSttConfig();
            if (config && window.VTC?.settings) window.VTC.settings.currentSttConfig = config;
            const problem = await preflight(config);
            if (problem) {
                if (options.caretTarget === true) window.api?.caretMicStartFailed?.();
                showBadge('err', statusLabel(problem));
                scheduleHide(2500);
                window.VTC?.settings?.openSettings();
                return;
            }
            await beginSession(config, options);
        } catch (error) {
            if (options.caretTarget === true) window.api?.caretMicStartFailed?.();
            if (session) {
                releaseCapture(session);
                session = null;
            }
            console.warn('[render] Live dictation could not start:', error?.message || error);
            showBadge('err', statusLabel(error?.code || 'MIC UNAVAILABLE'));
            scheduleHide(3000);
        } finally {
            starting = false;
        }
    }

    async function beginSession(config, options = {}) {
        window.VTC?.vad?.stopSettingsMicPreview?.();
        window.api?.widgetRaise();
        if (config.playFinishSound !== false) window.VTC?.audio?.playBeep(880, 0.08);
        window.VTC.audio.micDeviceId = config.micDeviceId || '';
        // Ask main to start (and begin loading the model) while the microphone and worklet warm up.
        const beginPromise = Promise.resolve(window.api?.beginLiveDictation({
            engine: config.sttEngine,
            uiLanguage: window.VTC?.i18n?.uiLang || 'en',
            caretTarget: options.caretTarget === true
        })).catch(() => ({ ok: false, code: 'ERROR' }));
        let capture;
        try {
            capture = await openCapture(await window.VTC.audio.getMicStream());
        } catch (error) {
            const orphan = await beginPromise;
            if (orphan?.ok) window.api?.endLiveDictation?.(orphan.sessionId, true)?.catch?.(() => {});
            throw error;
        }
        session = capture;
        if (capture.ctx.state === 'suspended') {
            try { await capture.ctx.resume(); } catch (error) {}
        }
        // A device that is unplugged ends the stream by itself: keep what was captured so far.
        for (const track of capture.stream.getTracks()) track.addEventListener('ended', () => {
            if (session === capture) stopRecording();
        });
        const begun = await beginPromise;
        if (session !== capture) {
            // Stopped or cancelled before main finished creating the session: discard the orphan.
            if (begun?.ok) window.api?.endLiveDictation?.(begun.sessionId, true)?.catch?.(() => {});
            return;
        }
        if (!begun?.ok) {
            throw Object.assign(new Error(begun?.code || 'Live dictation unavailable'), { code: begun?.code });
        }
        capture.sessionId = begun.sessionId;
        capture.target = begun.target;
        setRecordingUi(true);
        micBtn?.classList.add('pop');
        setTimeout(() => micBtn?.classList.remove('pop'), 520);
        showBadge('', capture.target === 'field' ? label('status.LIVE', 'LIVE') : waitingLabel());
        log(`[render] live start | engine: ${config.sttEngine} | target: ${capture.target} | rate: ${capture.ctx.sampleRate} | worklet: ${!!capture.workletNode}`);
        sendPending(capture);
    }

    function stopRecording() {
        if (!session || draining) return;
        stopWithFlush(false);
    }

    function cancelRecording() {
        if (!session || draining) return;
        stopWithFlush(true);
    }

    async function stopWithFlush(cancel) {
        const capture = session;
        draining = true;
        if (!cancel) await flushWorkletTail(capture);
        // An idle-timeout 'ended' event may have finalized the session while flushing.
        if (session !== capture) return;
        finish(endCapture(capture), cancel);
    }

    // Flush queued blocks and stop capture first, so the end request is ordered behind every block.
    function endCapture(capture = session) {
        if (capture && session === capture) sendPending(capture);
        session = null;
        draining = true;
        if (capture) releaseCapture(capture);
        if (window.VTC?.vad) window.VTC.vad.smoothedSpeechVolume = 0;
        clearTimeout(hideTimer);
        setRecordingUi(false);
        micBtn?.classList.add('transcribing');
        micContainer?.classList.add('transcribing');
        return capture;
    }

    async function finish(capture, cancel) {
        if (!capture?.sessionId) {
            draining = false;
            showResult({ cancelled: true });
            return;
        }
        let result;
        try {
            result = await window.api.endLiveDictation(capture.sessionId, cancel);
        } catch (error) {
            result = { success: false, code: 'TRANSCRIPTION_ERROR' };
        }
        draining = false;
        showResult(result);
    }

    function showResult(result) {
        micBtn?.classList.remove('transcribing');
        micContainer?.classList.remove('transcribing');
        window.VTC?.interaction?.refreshMouseIgnore();
        if (result?.cancelled) {
            showBadge('dim', statusLabel('CANCELLED'));
        } else if (result?.success) {
            micBtn?.classList.add('show-check');
            setTimeout(() => micBtn?.classList.remove('show-check'), 1400);
            if (window.VTC?.settings?.currentSttConfig?.playFinishSound !== false) window.VTC?.audio?.playFinishChime();
            showBadge('done', result.typed ? '✓ TYPED' : '✓ COPIED');
        } else {
            const key = `status.${result?.code || 'ERROR'}`;
            const translated = window.VTC?.i18n?.t(key);
            showBadge('err', translated === key ? statusLabel('ERROR') : translated);
            window.VTC?.audio?.triggerErrorState();
        }
        scheduleHide(result?.success || result?.cancelled ? 1600 : 4500);
    }

    window.api?.on('live-update', (payload) => {
        if (!session || payload?.sessionId !== session.sessionId) return;
        const mode = payload.focused === false ? 'busy' : 'done';
        if (payload.kind === 'preview') {
            if (payload.text || payload.draft) showCaption(mode, payload.text || '', payload.draft || '');
        } else if (payload.kind === 'typed') {
            if (payload.text || payload.draft) showCaption('done', payload.text || '', payload.draft || '');
            else showBadge('done', '✓');
        } else if (payload.kind === 'held') {
            if (payload.text || payload.draft) showCaption('busy', payload.text || '', payload.draft || '');
            else showBadge('busy', waitingLabel());
        } else if (payload.kind === 'refining') {
            showBadge('busy', label('status.REFINING', 'REFINING…'));
        } else if (payload.kind === 'degraded') {
            showBadge('err', label('status.LIVE_PAUSED', 'WILL WRITE AT THE END'));
        } else if (payload.kind === 'ended') {
            // Audio stopped arriving without an end request and the main process finished alone.
            endCapture();
            draining = false;
            showResult(payload.result);
        }
    });

    // The input mic icon asks the widget to run the session in the field it is attached to.
    window.api?.on('caret-dictation', (payload) => {
        const action = payload?.action;
        if (action === 'start') startRecording({ caretTarget: true });
        else if (action === 'stop') stopRecording();
        else if (action === 'cancel') cancelRecording();
    });

    window.VTC.live = {
        startRecording,
        stopRecording,
        cancelRecording,
        formatCaptionParts,
        handlesStart: () => window.VTC?.settings?.currentSttConfig?.liveDictation !== false,
        get isActive() { return !!session; },
        get isDraining() { return draining; },
        get analyser() { return session ? session.analyser : null; }
    };
})();
