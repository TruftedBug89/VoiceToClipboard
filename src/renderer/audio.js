// src/renderer/audio.js
// Web Audio synthesis, microphone stream capture, PCM Float32 resampling, and device enumeration.

window.VTC = window.VTC || {};

(function () {
    let micDeviceId = '';
    let micDeviceLabel = '';

    const micBtn = document.getElementById('mic-button');
    const micSelect = document.getElementById('mic-select');
    const micTestBtn = document.getElementById('mic-test-btn');
    const micTestMeterWrap = document.getElementById('mic-test-meter-wrap');
    const micTestMeterBar = document.getElementById('mic-test-meter-bar');
    const micTestMeterStatus = document.getElementById('mic-test-meter-status');

    let isTestingMic = false;
    let isMicTestStarting = false;
    let testMicStream = null;
    let testMicAudioCtx = null;
    let testMicAnalyser = null;
    let testMicFrameId = null;

    let sharedAudioCtx = null;
    function getSoundContext() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
            sharedAudioCtx = new AudioCtx();
        }
        if (sharedAudioCtx.state === 'suspended') {
            try { sharedAudioCtx.resume(); } catch (e) {}
        }
        return sharedAudioCtx;
    }

    function playBeep(freq = 880, duration = 0.08) {
        try {
            const ctx = getSoundContext();
            if (!ctx) return;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.1, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + duration);
        } catch (e) {}
    }

    function playFinishChime() {
        try {
            const ctx = getSoundContext();
            if (!ctx) return;
            const now = ctx.currentTime;
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.09, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
            gain.connect(ctx.destination);
            const tones = [659.25, 880.0];
            tones.forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                osc.type = 'sine';
                osc.frequency.value = freq;
                osc.connect(gain);
                osc.start(now + idx * 0.12);
                osc.stop(now + 0.6 + idx * 0.12);
            });
        } catch (e) {}
    }

    function playErrorTone() {
        try {
            const ctx = getSoundContext();
            if (!ctx) return;
            const now = ctx.currentTime;
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
            gain.connect(ctx.destination);
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(293.66, now);
            osc.frequency.exponentialRampToValueAtTime(220.0, now + 0.35);
            osc.connect(gain);
            osc.start(now);
            osc.stop(now + 0.45);
        } catch (e) {}
    }

    function triggerErrorState() {
        if (micBtn) {
            micBtn.classList.remove('show-check', 'pop', 'burst', 'recording', 'transcribing');
            micBtn.classList.add('show-error');
            setTimeout(() => {
                if (micBtn) micBtn.classList.remove('show-error');
            }, 2200);
        }
        const cfg = window.VTC?.settings?.currentSttConfig;
        if (!cfg || cfg.playFinishSound !== false) {
            playErrorTone();
        }
    }

    async function getMicStream() {
        let timedOut = false;
        const releaseIfLate = (stream) => {
            // The 5s timeout may have already lost the race while permission
            // was pending; stop the late stream so the mic is not left live.
            try { stream.getTracks().forEach(track => track.stop()); } catch (e) {}
        };
        const fetchStream = async () => {
            let stream;
            if (micDeviceId) {
                try {
                    stream = await navigator.mediaDevices.getUserMedia({
                        audio: { deviceId: { exact: micDeviceId } }
                    });
                } catch (err) {
                    if (err.name === 'OverconstrainedError' || err.name === 'NotFoundError') {
                        console.warn('[render] Selected mic unavailable, falling back to default:', err);
                        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    } else {
                        throw err;
                    }
                }
            } else {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            }
            if (timedOut) {
                releaseIfLate(stream);
                throw new Error('Microphone acquisition timed out.');
            }
            return stream;
        };

        const timeout = new Promise((_, reject) => {
            setTimeout(() => {
                timedOut = true;
                reject(new Error('Microphone acquisition timed out.'));
            }, 5000);
        });

        return Promise.race([fetchStream(), timeout]);
    }

    async function audioBlobTo16kHzFloat32(audioBlob) {
        const arrayBuffer = await audioBlob.arrayBuffer();
        const tempCtx = new (window.AudioContext || window.webkitAudioContext)();
        try {
            const audioBuffer = await tempCtx.decodeAudioData(arrayBuffer);
            const targetSampleRate = 16000;
            const offlineCtx = new OfflineAudioContext(1, Math.max(1, Math.ceil(audioBuffer.duration * targetSampleRate)), targetSampleRate);
            const sourceNode = offlineCtx.createBufferSource();
            sourceNode.buffer = audioBuffer;
            sourceNode.connect(offlineCtx.destination);
            sourceNode.start(0);

            const resampledBuffer = await offlineCtx.startRendering();
            return resampledBuffer.getChannelData(0);
        } finally {
            try { await tempCtx.close(); } catch (e) {}
        }
    }

    function getRecorderMimeType() {
        const candidates = ['audio/webm;codecs=opus', 'audio/webm'];
        return candidates.find(type => MediaRecorder.isTypeSupported(type)) || '';
    }

    async function populateMicDevices() {
        if (!micSelect) return;
        const t = window.VTC?.i18n?.t || ((k) => k);
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const audioInputs = devices.filter(d => d.kind === 'audioinput');

            const currentVal = micDeviceId || micSelect.value || '';
            micSelect.replaceChildren();

            const defaultOpt = document.createElement('option');
            defaultOpt.value = '';
            defaultOpt.textContent = t('mic.default');
            micSelect.appendChild(defaultOpt);

            let foundCurrent = false;
            audioInputs.forEach((dev, idx) => {
                const opt = document.createElement('option');
                opt.value = dev.deviceId;
                opt.textContent = dev.label || t('mic.unnamed', { n: idx + 1 });
                if (dev.deviceId === currentVal) foundCurrent = true;
                micSelect.appendChild(opt);
            });

            if (foundCurrent) {
                micSelect.value = currentVal;
            } else if (currentVal && micDeviceLabel) {
                const unpluggedOpt = document.createElement('option');
                unpluggedOpt.value = currentVal;
                unpluggedOpt.dataset.rawLabel = micDeviceLabel;
                unpluggedOpt.textContent = t('mic.disconnected', { label: micDeviceLabel });
                micSelect.appendChild(unpluggedOpt);
                micSelect.value = currentVal;
            } else {
                micSelect.value = '';
            }
        } catch (e) {
            console.warn('[render] Failed to enumerate audio devices:', e);
        }
    }

    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', () => {
            populateMicDevices();
        });
    }

    if (micSelect) {
        micSelect.addEventListener('change', () => {
            micDeviceId = micSelect.value;
            const selectedOpt = micSelect.options[micSelect.selectedIndex];
            micDeviceLabel = micDeviceId ? (selectedOpt ? (selectedOpt.dataset.rawLabel || selectedOpt.textContent) : '') : '';
            window.VTC?.settings?.autoSaveSettings?.();
            if (isTestingMic) {
                stopMicTest();
                startMicTest();
            }
        });
    }

    async function startMicTest() {
        if (isTestingMic || isMicTestStarting || window.VTC?.recording?.isRecording) return;
        const t = window.VTC?.i18n?.t || ((k) => k);
        isMicTestStarting = true;
        try {
            testMicStream = await getMicStream();
            testMicAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
            if (testMicAudioCtx.state === 'suspended') {
                try { await testMicAudioCtx.resume(); } catch (e) {}
            }
            testMicAnalyser = testMicAudioCtx.createAnalyser();
            testMicAnalyser.fftSize = 64;
            const src = testMicAudioCtx.createMediaStreamSource(testMicStream);
            src.connect(testMicAnalyser);
            isTestingMic = true;

            if (micTestBtn) micTestBtn.textContent = t('mic.stopTest');
            if (micTestMeterWrap) micTestMeterWrap.style.display = 'block';

            let lastNonZeroAt = performance.now();
            const data = new Uint8Array(testMicAnalyser.frequencyBinCount);
            function renderTestMeter() {
                const isSettingsOpen = document.getElementById('settings-modal')?.classList.contains('active');
                if (!isTestingMic || !testMicAnalyser || !isSettingsOpen || document.getElementById('panel-record')?.hidden) {
                    stopMicTest();
                    return;
                }

                testMicAnalyser.getByteFrequencyData(data);
                const vol = window.VTC?.vad?.calculateSpeechVolume?.(data) || 0;
                const meterMax = window.VTC?.vad?.METER_MAX || 120;
                const pct = Math.min(100, Math.max(0, Math.round((vol / meterMax) * 100)));
                if (micTestMeterBar) micTestMeterBar.style.transform = 'scaleX(' + pct / 100 + ')';
                if (micTestMeterStatus) {
                    if (vol > 0) lastNonZeroAt = performance.now();
                    if (vol > 15) {
                        micTestMeterStatus.textContent = `${t('meter.speech')} ${Math.round(vol)}`;
                        micTestMeterStatus.style.color = '#10b981';
                    } else if (vol === 0 && performance.now() - lastNonZeroAt > 2000) {
                        micTestMeterStatus.textContent = t('mic.noSignal');
                        micTestMeterStatus.style.color = '#ef4444';
                    } else {
                        micTestMeterStatus.textContent = `${t('meter.silent')} ${Math.round(vol)}`;
                        micTestMeterStatus.style.color = 'var(--text-dim)';
                    }
                }
                testMicFrameId = requestAnimationFrame(renderTestMeter);
            }
            renderTestMeter();
        } catch (err) {
            console.warn('[render] Mic test failed:', err);
            stopMicTest();
        } finally {
            isMicTestStarting = false;
        }
    }

    function stopMicTest() {
        const t = window.VTC?.i18n?.t || ((k) => k);
        if (testMicFrameId) {
            cancelAnimationFrame(testMicFrameId);
            testMicFrameId = null;
        }
        if (testMicStream) {
            testMicStream.getTracks().forEach(tr => tr.stop());
            testMicStream = null;
        }
        if (testMicAudioCtx) {
            try { testMicAudioCtx.close(); } catch (e) {}
            testMicAudioCtx = null;
        }
        testMicAnalyser = null;
        isTestingMic = false;
        if (micTestBtn) micTestBtn.textContent = t('mic.test');
        if (micTestMeterWrap) micTestMeterWrap.style.display = 'none';
    }

    if (micTestBtn) {
        micTestBtn.addEventListener('click', () => {
            if (isTestingMic) stopMicTest();
            else startMicTest();
        });
    }

    window.VTC.audio = {
        playBeep,
        playFinishChime,
        playErrorTone,
        triggerErrorState,
        getMicStream,
        audioBlobTo16kHzFloat32,
        getRecorderMimeType,
        populateMicDevices,
        startMicTest,
        stopMicTest,
        get micDeviceId() { return micDeviceId; },
        set micDeviceId(v) { micDeviceId = v; },
        get micDeviceLabel() { return micDeviceLabel; },
        set micDeviceLabel(v) { micDeviceLabel = v; },
        get isTestingMic() { return isTestingMic; }
    };
})();
