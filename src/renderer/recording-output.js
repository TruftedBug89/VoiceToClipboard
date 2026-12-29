// Classic audio submission and retry state. Both recorders use the same result UI.
(function () {
    const { setStatus, scheduleHide } = window.VTC.recordingStatus;
    const micBtn = document.getElementById('mic-button');
    const retryBtn = document.getElementById('retry-btn');
    const retranscribeBtn = document.getElementById('retranscribe-btn');
    let lastAudio = null;

    function reset() {
        lastAudio = null;
        document.body.classList.remove('has-retry');
        if (retranscribeBtn) retranscribeBtn.style.display = 'none';
        micBtn?.classList.remove('show-check', 'show-error', 'burst');
        window.VTC.interaction?.refreshMouseIgnore();
    }

    function showResult(result, config) {
        if (result?.cancelled) {
            setStatus('dim', 'CANCELLED');
        } else if (result?.success) {
            micBtn?.classList.add('show-check');
            setTimeout(() => micBtn?.classList.remove('show-check'), 1400);
            if (config?.playFinishSound !== false) window.VTC.audio.playFinishChime();
            setStatus('done', result.typed ? '✓ TYPED' : '✓ COPIED');
        } else {
            const code = result?.code || 'ERROR';
            const key = 'status.' + (code === 'RATE_LIMITED' ? 'RATE_LIMIT' : code);
            const translated = window.VTC.i18n?.t(key);
            setStatus('err', !translated || translated === key ? 'ERROR' : translated);
            window.VTC.audio.triggerErrorState();
            if (code === 'NO_SPEECH' || code === 'MIC_TOO_QUIET') lastAudio = null;
            if (lastAudio) document.body.classList.add('has-retry');
        }
        if (retranscribeBtn) retranscribeBtn.style.display = lastAudio ? 'flex' : 'none';
        window.VTC.interaction?.refreshMouseIgnore();
        scheduleHide(result?.success || result?.cancelled ? 1600 : 4500);
    }

    async function submit(config, audio) {
        const uiLanguage = window.VTC.i18n?.uiLang || 'en';
        if (config.sttEngine === 'local') {
            audio.pcm ??= await window.VTC.audio.audioBlobTo16kHzFloat32(audio.blob);
            let sumSq = 0;
            for (const sample of audio.pcm) sumSq += sample * sample;
            if (!audio.pcm.length || Math.sqrt(sumSq / audio.pcm.length) < 0.0004) {
                window.api.prepareLocalRecording?.(false);
                return { success: false, code: 'MIC_TOO_QUIET' };
            }
            return window.api.transcribeAudio({
                engine: 'local', modelKey: config.localModelKey, pcm: audio.pcm.buffer,
                sampleRate: audio.sampleRate, uiLanguage
            });
        }
        return window.api.transcribeAudio({
            engine: 'gemini', arrayBuffer: await audio.blob.arrayBuffer(), mimeType: audio.mimeType, uiLanguage
        });
    }

    // Only the coordinator can start a submission. Retain the original Blob for a changed engine.
    async function transcribe(config, chunks, mimeType = 'audio/webm') {
        if (chunks) {
            lastAudio = {
                blob: new Blob(chunks, { type: mimeType }), pcm: null, mimeType,
                engine: config.sttEngine, sampleRate: 16000
            };
        } else {
            document.body.classList.remove('has-retry');
            if (retranscribeBtn) retranscribeBtn.style.display = 'none';
        }
        try {
            return await submit(config, lastAudio);
        } catch {
            if (config?.sttEngine === 'local') window.api.prepareLocalRecording?.(false);
            return { success: false, code: 'TRANSCRIPTION_ERROR' };
        }
    }

    const retry = () => window.VTC.recording.retranscribeLast();
    retryBtn?.addEventListener('click', retry);
    retranscribeBtn?.addEventListener('click', (event) => {
        event.stopPropagation();
        retry();
    });

    window.VTC.recordingOutput = { reset, showResult, transcribe, get lastAudio() { return lastAudio; } };
})();
