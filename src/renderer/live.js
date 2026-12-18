// src/renderer/live.js
// Live dictation in the widget: the microphone is captured without pauses and streamed to the
// main process, which transcribes each phrase and types it into the focused text field.
// Audio is never cut: every block is queued until the main process has a session to receive it.

window.VTC = window.VTC || {};

(function () {
    const BLOCK_FRAMES = 4096;
    const TARGET_RATE = 16000;
    const VAD_INTERVAL_MS = 40;
    const TAIL_CHARS = 26;

    const micBtn = document.getElementById('mic-button');
    const micContainer = document.getElementById('mic-container');
    const statusBadge = document.getElementById('status-badge');
    const statusText = document.getElementById('status-text');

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
        if (statusText && statusText.textContent !== text) statusText.textContent = text;
        if (!statusBadge) return;
        statusBadge.classList.remove('busy', 'done', 'dim', 'err');
        if (mode) statusBadge.classList.add(mode);
        statusBadge.classList.add('visible');
    }

    function scheduleHide(delay) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (!session) window.VTC?.recording?.hideStatus();
        }, delay);
    }

    function tail(text) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (clean.length <= TAIL_CHARS) return clean;
        const cut = clean.slice(-TAIL_CHARS);
        const space = cut.indexOf(' ');
        return '…' + cut.slice(space === -1 ? 0 : space + 1);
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

    function openCapture(stream) {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);
        // The processor only runs while connected to the output. It writes zeros through a
        // silent gain node, so the microphone can never be played back.
        const processor = ctx.createScriptProcessor(BLOCK_FRAMES, 1, 1);
        const silence = ctx.createGain();
        silence.gain.value = 0;
        source.connect(processor);
        processor.connect(silence);
        silence.connect(ctx.destination);
        const capture = {
            stream, ctx, source, processor, analyser, silence,
            downsample: window.VTC.liveDownsampler.createDownsampler(ctx.sampleRate, TARGET_RATE),
            watchdog: window.VTC.silenceWatchdog.createSilenceWatchdog({
                onAutoStop: () => stopRecording(),
                onDeadMic: (volume) => log(`[render] live watchdog: no speech armed after 8s (level=${volume.toFixed(1)})`)
            }),
            pending: [], meter: null, level: 0, sessionId: 0, target: 'none', startedAt: Date.now()
        };
        processor.onaudioprocess = (event) => {
            event.outputBuffer.getChannelData(0).fill(0);
            if (session !== capture) return;
            capture.pending.push(capture.downsample.push(event.inputBuffer.getChannelData(0)));
        };
        capture.vadTimer = setInterval(() => sampleVolume(capture), VAD_INTERVAL_MS);
        return capture;
    }

    function releaseCapture(capture) {
        clearInterval(capture.vadTimer);
        capture.processor.onaudioprocess = null;
        try { capture.processor.disconnect(); capture.silence.disconnect(); capture.source.disconnect(); } catch (e) {}
        try { capture.ctx.close(); } catch (e) {}
        capture.stream.getTracks().forEach((track) => track.stop());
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

    async function startRecording() {
        if (session || starting || draining || micBtn?.classList.contains('transcribing')) return;
        starting = true;
        try {
            const config = await window.api?.getSttConfig();
            if (config && window.VTC?.settings) window.VTC.settings.currentSttConfig = config;
            const problem = await preflight(config);
            if (problem) {
                showBadge('err', statusLabel(problem));
                scheduleHide(2500);
                window.VTC?.settings?.openSettings();
                return;
            }
            await beginSession(config);
        } catch (error) {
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

    async function beginSession(config) {
        window.VTC?.vad?.stopSettingsMicPreview?.();
        window.api?.widgetRaise();
        if (config.playFinishSound !== false) window.VTC?.audio?.playBeep(880, 0.08);
        window.VTC.audio.micDeviceId = config.micDeviceId || '';
        const capture = openCapture(await window.VTC.audio.getMicStream());
        session = capture;
        if (capture.ctx.state === 'suspended') {
            try { await capture.ctx.resume(); } catch (error) {}
        }
        // A device that is unplugged ends the stream by itself: keep what was captured so far.
        for (const track of capture.stream.getTracks()) track.addEventListener('ended', () => stopRecording());
        let begun;
        try {
            begun = await window.api.beginLiveDictation({ engine: config.sttEngine, uiLanguage: window.VTC?.i18n?.uiLang || 'en' });
        } catch (error) {
            begun = { ok: false, code: 'ERROR' };
        }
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
        log(`[render] live start | engine: ${config.sttEngine} | target: ${capture.target} | rate: ${capture.ctx.sampleRate}`);
        sendPending(capture);
    }

    function stopRecording() {
        if (!session || draining) return;
        finish(endCapture(), false);
    }

    function cancelRecording() {
        if (!session || draining) return;
        finish(endCapture(), true);
    }

    // Flush queued blocks and stop capture first, so the end request is ordered behind every block.
    function endCapture() {
        const capture = session;
        sendPending(capture);
        session = null;
        draining = true;
        releaseCapture(capture);
        if (window.VTC?.vad) window.VTC.vad.smoothedSpeechVolume = 0;
        clearTimeout(hideTimer);
        setRecordingUi(false);
        micBtn?.classList.add('transcribing');
        micContainer?.classList.add('transcribing');
        return capture;
    }

    async function finish(capture, cancel) {
        if (!capture.sessionId) {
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
        if (payload.kind === 'typed') showBadge('done', tail(payload.text) || '✓');
        else if (payload.kind === 'held') showBadge('busy', waitingLabel());
        else if (payload.kind === 'degraded') showBadge('err', label('status.LIVE_PAUSED', 'WILL WRITE AT THE END'));
        else if (payload.kind === 'ended') {
            // Audio stopped arriving without an end request and the main process finished alone.
            endCapture();
            draining = false;
            showResult(payload.result);
        }
    });

    window.VTC.live = {
        startRecording,
        stopRecording,
        cancelRecording,
        handlesStart: () => window.VTC?.settings?.currentSttConfig?.liveDictation !== false,
        get isActive() { return !!session; },
        get isDraining() { return draining; },
        get analyser() { return session ? session.analyser : null; }
    };
})();
