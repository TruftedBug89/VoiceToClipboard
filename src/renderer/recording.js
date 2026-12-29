// Single owner for widget, hotkey and caret dictation. A mode change affects the next start.
// Each async callback closes over its own take and must still own the expected phase to act.
window.VTC = window.VTC || {};

(function () {
    const { recordingStatus: status, recordingOutput: output } = window.VTC;
    const { setStatus, hideStatus, scheduleHide } = status;
    const micBtn = document.getElementById('mic-button');
    const micContainer = document.getElementById('mic-container');
    /** @typedef {{phase: 'starting'|'recording'|'draining'|'idle', caretTarget?: boolean,
     * config?: object, live?: object, ctx?: AudioContext, stream?: MediaStream,
     * analyser?: AnalyserNode, source?: MediaStreamAudioSourceNode, recorder?: MediaRecorder,
     * chunks?: Blob[], timer?: number, watchdog?: object, startedAt?: number,
     * released?: boolean, submitted?: boolean}} Take */
    /** @type {Take|null} */
    let current = null;

    function log(message) {
        try { window.api?.rendererLog(String(message)); } catch {}
    }

    function phase(take, next) {
        take.phase = next;
        const recording = next === 'recording';
        document.body.classList.toggle('is-recording', recording);
        for (const element of [micBtn, micContainer]) {
            element?.classList.toggle('recording', recording);
            element?.classList.toggle('transcribing', next === 'draining');
        }
        window.VTC.interaction?.refreshMouseIgnore();
        if (recording) {
            window.VTC.visualizer?.startVisualizer();
            micBtn?.classList.add('pop');
            setTimeout(() => micBtn?.classList.remove('pop'), 520);
        }
    }

    function processVadFrame(vadBuffer) {
        const take = current;
        const vad = window.VTC.vad;
        if (!take?.watchdog || !vad?.calculateSpeechVolume) return;
        const volume = (vad.smoothedSpeechVolume || 0) * 0.65 + vad.calculateSpeechVolume(vadBuffer) * 0.35;
        vad.smoothedSpeechVolume = volume;
        if (take.live) {
            take.live.level = volume;
            status.updateLevel(volume);
        }
        const config = window.VTC.settings?.currentSttConfig || take.config;
        const threshold = config.silenceThreshold ?? 12;
        if (document.getElementById('settings-modal')?.classList.contains('active')) {
            vad.updateMeterUI(volume, threshold);
        }
        take.watchdog.feed({
            volume, threshold, autoStop: config.autoStopEnabled === true,
            autoStopSeconds: config.autoStopSeconds || 3.5,
            elapsedMs: Date.now() - take.startedAt, now: performance.now()
        });
    }

    function startVad(take) {
        take.startedAt = Date.now();
        take.watchdog = window.VTC.silenceWatchdog.createSilenceWatchdog({
            onAutoStop: () => stopRecording(),
            onPause: remaining => { if (!take.live) setStatus('busy', 'PAUSE (' + remaining.toFixed(1) + 's)'); },
            onSpeechResumed: () => { if (!take.live) setStatus('', 'REC'); },
            onDeadMic: volume => log('[render] VAD watchdog: no speech armed after 8s (level=' + volume.toFixed(1) + ')')
        });
        const vadBuffer = new Uint8Array(take.analyser.frequencyBinCount);
        take.timer = setInterval(() => {
            if (current !== take || take.phase !== 'recording') return;
            take.analyser.getByteFrequencyData(vadBuffer);
            processVadFrame(vadBuffer);
        }, 40);
    }

    function release(take) {
        if (take.released) return;
        take.released = true;
        clearInterval(take.timer);
        if (take.live) window.VTC.live.release(take.live);
        try { take.source?.disconnect(); } catch {}
        take.stream?.getTracks().forEach(track => track.stop());
        try { take.ctx?.close()?.catch(() => {}); } catch {}
        take.analyser = null;
        if (window.VTC.vad) window.VTC.vad.smoothedSpeechVolume = 0;
        window.VTC.visualizer?.stopVisualizer();
        window.VTC.visualizer?.resetVisualizer();
    }

    function finish(take, result) {
        if (current !== take) return;
        release(take);
        current = null;
        phase(take, 'idle');
        output.showResult(result, take.config);
    }

    async function preflight(config) {
        if (!config) return 'ERROR';
        if (config.sttEngine === 'gemini') {
            return (await window.api.getApiKeyStatus())?.hasKey ? '' : 'NO API KEY';
        }
        if (!config.modelAvailable) return 'MODEL UNAVAILABLE';
        return config.isDownloaded ? '' : 'MODEL NOT DOWNLOADED';
    }

    const starting = take => current === take && take.phase === 'starting';

    async function openMic(take) {
        const stream = await window.VTC.audio.getMicStream();
        if (!starting(take)) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        take.stream = stream;
        for (const track of stream.getTracks()) {
            track.addEventListener('ended', () => { if (current === take) stopRecording(); });
            if (track.readyState === 'ended') throw new Error('Microphone disconnected');
        }
        const ctx = take.ctx = new (window.AudioContext || window.webkitAudioContext)();
        take.analyser = ctx.createAnalyser();
        take.analyser.fftSize = 64;
        take.source = ctx.createMediaStreamSource(stream);
        take.source.connect(take.analyser);
        if (take.live) await window.VTC.live.open(take.live, ctx, take.source);
        if (starting(take) && ctx.state === 'suspended') await ctx.resume();
    }

    function startClassic(take) {
        const mimeType = window.VTC.audio.getRecorderMimeType();
        const recorder = take.recorder = mimeType ? new MediaRecorder(take.stream, { mimeType }) : new MediaRecorder(take.stream);
        take.chunks = [];
        recorder.ondataavailable = event => {
            if (current === take && event.data.size > 0) take.chunks.push(event.data);
        };
        recorder.onerror = () => {
            if (current !== take) return;
            window.api.prepareLocalRecording?.(false);
            finish(take, { success: false, code: 'RECORDING_FAILED' });
        };
        recorder.onstop = async () => {
            if (current !== take || take.submitted) return;
            take.submitted = true;
            if (take.phase === 'recording') drainClassic(take);
            if (take.config.playFinishSound !== false) window.VTC.audio.playBeep(523, 0.1);
            const result = await output.transcribe(take.config, take.chunks, mimeType || 'audio/webm');
            finish(take, result);
        };
        recorder.start();
        if (take.config.sttEngine === 'local') window.api.prepareLocalRecording?.(true);
    }

    // Audio can be flowing while main still resolves the model. A normal stop in this window
    // must deliver the buffered blocks, while a stop before mic acquisition cancels the start.
    async function activateMic(take) {
        await openMic(take);
        if (!starting(take)) return;
        if (!take.live) startClassic(take);
        setStatus('', 'REC');
        phase(take, 'recording');
        startVad(take);
    }

    async function startRecording({ caretTarget = false } = {}) {
        if (current) {
            if (caretTarget) window.api.caretMicStartFailed?.();
            return;
        }
        const take = current = { phase: 'starting', caretTarget };
        output.reset();
        setStatus('busy', 'STARTING');
        try {
            const previous = window.VTC.settings.currentSttConfig;
            const fetched = await window.api.getSttConfig().catch(() => null);
            if (!starting(take)) return;
            const latest = window.VTC.settings.currentSttConfig;
            const config = take.config = previous === latest ? fetched : latest;
            if (config && previous === latest) window.VTC.settings.currentSttConfig = config;
            const problem = await preflight(config);
            if (!starting(take)) return;
            if (problem) {
                if (caretTarget) window.api.caretMicStartFailed?.();
                current = null;
                setStatus('err', problem);
                scheduleHide(2500);
                window.VTC.settings.openSettings();
                return;
            }
            window.VTC.vad?.stopSettingsMicPreview();
            window.api.widgetRaise();
            if (config.playFinishSound !== false) window.VTC.audio.playBeep(880, 0.08);
            window.VTC.audio.micDeviceId = config.micDeviceId || '';
            if (caretTarget || window.VTC.live.handlesStart(config)) {
                take.live = window.VTC.live.begin(config, caretTarget, result => finish(take, result));
            }
            await Promise.all([activateMic(take), take.live?.ready]);
            if (take.live && current === take && take.phase === 'recording') status.showLive(take.live.target);
        } catch (error) {
            if (current !== take || take.phase === 'draining') return;
            if (caretTarget) window.api.caretMicStartFailed?.();
            phase(take, 'draining');
            release(take);
            if (take.live) await window.VTC.live.end(take.live, true);
            const code = typeof error?.code === 'string' ? error.code : 'MIC_UNAVAILABLE';
            finish(take, { success: false, code });
        }
    }

    function drainClassic(take) {
        phase(take, 'draining');
        release(take);
        setStatus('busy', 'TRANSCRIBING');
        micBtn?.classList.add('burst');
        setTimeout(() => micBtn?.classList.remove('burst'), 560);
        micContainer?.classList.remove('finish');
        void micContainer?.offsetWidth;
        micContainer?.classList.add('finish');
    }

    async function stopRecordingCore(cancel) {
        const take = current;
        if (!take || take.phase === 'draining') return;
        if (starting(take)) {
            cancel = true;
            if (take.caretTarget) window.api.caretMicStartFailed?.();
        }
        if (take.live) {
            phase(take, 'draining');
            if (!cancel) await window.VTC.live.flushWorkletTail(take.live);
            if (current !== take) return;
            release(take);
            const result = await window.VTC.live.end(take.live, cancel);
            finish(take, result);
            return;
        }
        const recorder = take.recorder;
        if (recorder && recorder.state !== 'inactive') {
            try { recorder.stop(); } catch { recorder.onerror(); return; }
        }
        if (cancel) {
            if (recorder) window.api.prepareLocalRecording?.(false);
            finish(take, { cancelled: true });
        } else drainClassic(take);
    }

    async function retranscribeLast() {
        if (current || !output.lastAudio) return;
        const take = current = { phase: 'draining' };
        phase(take, 'draining');
        setStatus('busy', 'TRANSCRIBING');
        try {
            take.config = await window.api.getSttConfig();
            finish(take, await output.transcribe(take.config));
        } catch {
            finish(take, { success: false, code: 'TRANSCRIPTION_ERROR' });
        }
    }

    const stopRecording = () => stopRecordingCore(false);
    const cancelRecording = () => stopRecordingCore(true);
    function toggleRecording() {
        if (current) stopRecording();
        else startRecording();
    }

    document.getElementById('cancel-btn')?.addEventListener('click', cancelRecording);
    window.api?.on('caret-dictation', ({ action }) => {
        if (action === 'start') startRecording({ caretTarget: true });
        else if (current?.caretTarget && action === 'stop') stopRecording();
        else if (current?.caretTarget && action === 'cancel') cancelRecording();
    });

    window.VTC.recording = {
        startRecording, stopRecording, cancelRecording, toggleRecording, retranscribeLast,
        setStatus, hideStatus, log, processVadFrame,
        setFallbackStatus(message) { setStatus('busy', message); scheduleHide(8000); },
        clearFallbackStatus: status.clearTimer,
        get isRecording() { return current?.phase === 'recording'; },
        get isStartingRecording() { return current?.phase === 'starting'; },
        get isBusy() { return !!current; },
        get analyser() { return current?.analyser || null; },
        get lastAudio() { return output.lastAudio; }
    };
})();
